// Wires the services together. Both the plugin and the tests build them here.
import type { CurrentReading, Document, SignalKSample } from '../domain/types.js'
import { ImageReader } from '../files/images.js'
import { PdfReader } from '../files/pdf.js'
import { type FileStore, fileMissing } from '../files/store.js'
import { isMarkdown } from '../files/text.js'
import { Turns } from '../files/turns.js'
import type { Database } from '../storage/database.js'
import { Catalog, type CatalogType } from './catalog.js'
import { type Caller, type Clock, Core, INTERNAL, RESOURCES, type ResourceType, type ResourceVersion, systemClock } from './core.js'
import { NOT_EDITABLE } from './catalog-records.js'
import { ServiceError, invalid, notFound } from './errors.js'
import { narrow } from './filters.js'
import { Generation, type GenerationWarning, type ReadOutcome, type Timers } from './generation.js'
import { Incidents } from './incidents.js'
import { Lifecycle } from './lifecycle.js'
import { Memos } from './memos.js'
import { Meters } from './meters.js'
import { DocumentPictures } from './pictures.js'
import { Queries } from './queries.js'
import { DocumentTexts } from './reading.js'
import { Schedules } from './schedules.js'
import { Tasks } from './tasks.js'

export interface ServiceOptions {
  version?: string
  clock?: Clock
  timers?: Timers
  onWarning?(warning: GenerationWarning | null): void
  onGenerationChange?(): void
  unitsOf?(path: string): string | undefined
  /** Reads every meter connected to Signal K. Each night, a retry, Run Now and turning generation on start with it (D22, D70). */
  readMeters?(): Promise<ReadOutcome>
  /** What Signal K shows for a connected meter now, or null. Answers within a few seconds (D88). */
  latestSample?(meterId: string): Promise<SignalKSample | null>
  /** Where uploads are kept. Without it, only external documents work. */
  files?: FileStore
  /** Reads the text of PDFs. Tests give one with other limits. */
  pdf?: PdfReader
  /** Unpacks pictures. Tests give one with other limits. */
  images?: ImageReader
  vesselName?(): string | null
}
/** Requests for the text of a PDF or for a picture that may wait for their turn. */
const WAITING = 4

interface Store {
  list(query: Record<string, any>): Array<{ id: string }>
  put(id: string, input: any): unknown
}

export class Services {
  readonly version: string
  readonly core: Core
  readonly catalog: Catalog
  readonly meters: Meters
  readonly schedules: Schedules
  readonly tasks: Tasks
  readonly lifecycle: Lifecycle
  readonly queries: Queries
  readonly generation: Generation
  readonly #stores: Record<ResourceType, Store>
  readonly files: FileStore | null
  readonly memos: Memos
  readonly incidents: Incidents
  readonly texts: DocumentTexts
  readonly pictures: DocumentPictures
  readonly vesselName: () => string | null
  readonly #latestSample: NonNullable<ServiceOptions['latestSample']>

  constructor(db: Database, options: ServiceOptions = {}) {
    const core = new Core(db, options.clock ?? systemClock)
    const scheduleChanged = (id: string) => void this.generation.evaluateDefinitions([id], 'change')
    this.core = core
    this.version = options.version ?? '0.0.0'
    this.meters = new Meters(core, {
      changed: (id, cause) => void this.generation.meterChanged(id, cause),
      settling: (ids, settle) => this.tasks.settleReadings(ids, settle),
      taken: (caller, reading) => this.tasks.readingTaken(caller, reading),
      unitsOf: options.unitsOf
    })
    this.schedules = new Schedules(core, this.meters, { scheduleChanged })
    this.catalog = new Catalog(core, {
      modelAssigned: (id) => this.lifecycle.inherit(id),
      isStored: (key) => options.files?.exists(key) ?? false
    })
    this.tasks = new Tasks(core, this.schedules, this.meters, this.catalog, { scheduleChanged })
    this.lifecycle = new Lifecycle(core, this.catalog, this.schedules, this.tasks, { scheduleChanged })
    this.queries = new Queries(core, this.catalog, this.meters, this.schedules, this.tasks)
    this.generation = new Generation(core, this.schedules, {
      timers: options.timers,
      onWarning: options.onWarning ?? (() => {}),
      onChange: options.onGenerationChange,
      readMeters: options.readMeters
    })
    this.files = options.files ?? null
    // Whichever it is, one file at a time.
    const turns = new Turns(WAITING)
    this.texts = new DocumentTexts(this, options.pdf ?? new PdfReader({}, turns))
    this.pictures = new DocumentPictures(this, options.images ?? new ImageReader({}, turns))
    this.vesselName = options.vesselName ?? (() => null)
    this.#latestSample = options.latestSample ?? (async () => null)
    this.memos = new Memos(core)
    this.incidents = new Incidents(core, this.memos)
    const { catalog, meters, schedules, tasks, lifecycle } = this
    this.#stores = {
      shipkeeperSystems: catalog.systems,
      shipkeeperLocations: catalog.locations,
      shipkeeperParties: catalog.parties,
      shipkeeperModels: catalog.models,
      shipkeeperComponents: catalog.components,
      shipkeeperDocuments: catalog.documents,
      shipkeeperMeters: meters,
      shipkeeperTemplates: { list: (q) => lifecycle.templates(q.modelId), put: (id, i) => lifecycle.putTemplate(id, i) },
      shipkeeperDefinitions: schedules,
      shipkeeperTasks: tasks,
      shipkeeperIncidents: this.incidents
    }
  }

  // The ordinary resource operations, alike for every collection

  list(type: ResourceType, query: Record<string, unknown> = {}): Array<{ id: string }> {
    return narrow(type, () => this.#stores[type].list(query), query, this)
  }
  get(type: ResourceType, id: string): unknown {
    const record = this.core.read(type, id)
    if (record === null) throw notFound(RESOURCES[type].label, id)
    return record
  }
  put(type: ResourceType, id: string, input: unknown): ResourceVersion {
    this.#stores[type].put(id, input)
    return { type, id, revision: this.core.revision(type, id) }
  }

  /** `input` throws if the record does not fit the contract. */
  validate(type: ResourceType, id: string, input: () => unknown) {
    try {
      const record = input()
      this.core.preview(() => this.put(type, id, record))
      return { valid: true, error: null }
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error
      return { valid: false, error: errorBody(error) }
    }
  }

  /** The reading to suggest for a meter now, by the same rules for every client (D88). */
  async currentReading(meterId: string): Promise<CurrentReading> {
    const { path } = this.meters.get(meterId)
    return this.meters.currentReading(meterId, path === null ? null : await this.#latestSample(meterId))
  }

  // Uploads

  fileKey(documentId: string): string | null {
    return this.core.row('shipkeeperDocuments', documentId).file_key as string | null
  }

  /**
   * Stores a file, then indexes it. The document ID is chosen by the client, so
   * sending the same file again returns the record that already exists.
   */
  async upload(id: string, { readOnly = true, ...metadata }: Record<string, unknown>, source: AsyncIterable<Uint8Array>, caller: Caller = INTERNAL): Promise<Document> {
    if (!this.files) throw new Error('No file store')
    const stored = await this.files.store(source)
    try {
      const existing = this.core.read('shipkeeperDocuments', id) as Document | null
      // The text of a memo may have been edited since it was sent the first time.
      if (existing && (existing.memoId === null ? existing.contentDigest === stored.digest : this.memos.startedAs(existing.memoId, stored.digest))) {
        this.files.delete(stored.fileKey)
        return existing
      }
      const { mediaType, originalFilename } = metadata as Record<string, string>
      const text = isMarkdown(mediaType ?? null, originalFilename ?? null) ? this.files.text(stored.fileKey, stored.digest) : null
      if (text !== null) {
        const document = this.core.write(() => this.catalog.createUpload(id, metadata, { memoId: this.memos.create(caller, text), readOnly: readOnly !== false }))
        this.files.delete(stored.fileKey)
        return document
      }
      if (readOnly === false) throw invalid('readOnly', NOT_EDITABLE, 'notEditable')
      const document = this.catalog.createUpload(id, metadata, stored)
      this.files.settle(stored.fileKey)
      return document
    } catch (error) {
      this.files.delete(stored.fileKey)
      throw error
    }
  }

  /** What a document of any kind holds, for whoever wants all of it. */
  contentOf(documentId: string): { document: Document; path: string } | { document: Document; text: string } {
    const document = this.catalog.documents.get(documentId)
    return document.memoId === null ? this.storedFile(documentId) : { document, text: this.memos.read(document.memoId).content }
  }

  /** The file of a document that has one. */
  storedFile(documentId: string): { document: Document; path: string } {
    const document = this.catalog.documents.get(documentId)
    if (document.sourceKind === 'memo') throw new Error('The text of this document is in a memo')
    const key = this.fileKey(documentId)
    if (key === null) throw new ServiceError(409, 'externalDocument', 'This document is kept outside ShipKeeper', undefined, { locator: document.locator })
    if (!this.files?.exists(key)) throw fileMissing()
    return { document, path: this.files.path(key) }
  }

  remove(type: ResourceType, id: string, expectedRevision: number): void {
    if (type === 'shipkeeperMeters') this.meters.remove(id, expectedRevision)
    else if (type === 'shipkeeperIncidents') this.incidents.remove(id, expectedRevision)
    else if (type === 'shipkeeperDefinitions') this.tasks.removeDefinition(id, expectedRevision)
    else if (type === 'shipkeeperTasks' || type === 'shipkeeperTemplates') {
      throw new ServiceError(
        400,
        'wrongOperation',
        type === 'shipkeeperTasks'
          ? 'Cancel a task, or delete a service entry. Tasks are not removed.'
          : 'Use removeRecommendation, which reviews the schedules it affects.'
      )
    } else {
      this.core.write(() => {
        const { fileKey, memoId } = this.catalog.remove(type as CatalogType, id, expectedRevision)
        if (memoId !== null) this.memos.remove(memoId)
        if (fileKey !== null) this.core.db.onCommit(() => this.files?.delete(fileKey))
      })
    }
  }
}

export const errorBody = ({ code, message, fields, details }: ServiceError) => ({
  code,
  message,
  ...(fields ? { fields } : {}),
  ...(details === undefined ? {} : { details })
})
