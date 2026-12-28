// Equipment, places, people and documents: the records that work refers to.
import type { ComponentInstance, ComponentLink, DocumentLink, LinkOwnerKind } from '../domain/types.js'
import type { Row } from '../storage/database.js'
import { asObject, insertRecord, requireNew, requireReference, requiredText, unknownField } from './catalog-collection.js'
import {
  COMPONENT_ORDER,
  COMPONENT_SELECT,
  type CatalogHooks,
  DESCRIPTION_FIELDS,
  branch,
  components,
  documents,
  linksField,
  locations,
  models,
  parties,
  systems,
  toComponent
} from './catalog-records.js'
import { type Core, RESOURCES } from './core.js'
import { conflict, invalid, notFound } from './errors.js'
import { type Excerpt, finder } from './search.js'

export type { CatalogHooks } from './catalog-records.js'
export type { Collection } from './catalog-collection.js'

export type CatalogType =
  | 'shipkeeperSystems'
  | 'shipkeeperLocations'
  | 'shipkeeperParties'
  | 'shipkeeperModels'
  | 'shipkeeperComponents'
  | 'shipkeeperDocuments'

export interface ExploreQuery {
  systemId?: string
  locationId?: string
  assemblyId?: string
  /** Every word has to occur in the name, manufacturer, model number, variant, serial number, notes or links (D100, D110, D111). */
  search?: string
  /** Defaults to installed. */
  status?: 'installed' | 'retired' | 'all'
  /** Counted from 1. */
  page?: number
  pageSize?: number
}
/** A unit that a search found. Words that are only in its notes or links are quoted. */
export type FoundUnit = ComponentInstance & { foundIn?: Excerpt[] }
export interface ExplorePage {
  items: FoundUnit[]
  /** Matches across all pages. */
  total: number
  /** Matches that the status filter left out. A search that finds nothing installed may be about a unit that was retired. */
  hiddenByStatus: Record<ComponentInstance['status'], number>
  page: number
  pageSize: number
}
type UnitQuery = Pick<ExploreQuery, 'systemId' | 'locationId' | 'assemblyId' | 'search'>
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 500

/** What can refer to each record: a key, its wording for one and for several, and a count. */
const REFERENCES: Record<CatalogType, Array<[key: string, one: string, many: string, count: string]>> = {
  shipkeeperSystems: [
    ['systems', 'subordinate system', 'subordinate systems', 'systems WHERE parent_id = ?1'],
    ['components', 'component', 'components', 'memberships WHERE system_id = ?1'],
    ['schedules', 'schedule', 'schedules', 'definitions WHERE target_system_id = ?1'],
    ['tasks', 'task', 'tasks', 'tasks WHERE target_system_id = ?1'],
    ['incidents', 'incident', 'incidents', 'incident_targets WHERE system_id = ?1']
  ],
  shipkeeperLocations: [
    ['locations', 'location beneath it', 'locations beneath it', 'locations WHERE parent_id = ?1'],
    ['components', 'component', 'components', 'components WHERE location_id = ?1'],
    ['schedules', 'schedule', 'schedules', 'definitions WHERE target_location_id = ?1'],
    ['tasks', 'task', 'tasks', 'tasks WHERE target_location_id = ?1'],
    ['incidents', 'incident', 'incidents', 'incident_targets WHERE location_id = ?1']
  ],
  shipkeeperParties: [
    ['assignedTasks', 'assigned task', 'assigned tasks', 'tasks WHERE assignee_id = ?1'],
    ['performedServices', 'performed service', 'performed services', 'completions WHERE performer_id = ?1'],
    [
      'servicesUnderReview',
      'service waiting for review',
      'services waiting for review',
      "definitions WHERE instr(coalesce(conflict, ''), ?1) > 0"
    ],
    ['documents', 'document', 'documents', 'documents WHERE party_id = ?1']
  ],
  shipkeeperModels: [
    ['components', 'component', 'components', 'components WHERE model_id = ?1'],
    ['recommendations', 'recommendation', 'recommendations', 'templates WHERE model_id = ?1 AND removed = 0'],
    [
      'retiredSchedules',
      'retired schedule',
      'retired schedules',
      'definitions WHERE template_id IN (SELECT id FROM templates WHERE model_id = ?1 AND removed = 1)'
    ]
  ],
  shipkeeperComponents: [
    ['subcomponents', 'subcomponent', 'subcomponents', 'components WHERE parent_id = ?1'],
    [
      'tasks',
      'task',
      'tasks',
      `tasks WHERE target_component_id = ?1
        OR definition_id IN (SELECT id FROM definitions WHERE target_component_id = ?1)`
    ],
    ['predecessors', 'unit it replaced', 'units it replaced', 'components WHERE id = ?1 AND replaces_id IS NOT NULL'],
    ['successors', 'replacement', 'replacements', 'components WHERE replaces_id = ?1'],
    ['meters', 'meter', 'meters', 'meters WHERE component_id = ?1'],
    ['incidents', 'incident', 'incidents', 'incident_targets WHERE component_id = ?1'],
    // The link says which unit a note or photo is about, and nothing else may (D128).
    ['documents', 'document of its own', 'documents of its own', 'document_links WHERE component_id = ?1']
  ],
  shipkeeperDocuments: [
    ['models', 'model', 'models', 'document_links WHERE document_id = ?1 AND model_id IS NOT NULL'],
    ['components', 'component', 'components', 'document_links WHERE document_id = ?1 AND component_id IS NOT NULL'],
    [
      'recommendations',
      'recommendation',
      'recommendations',
      'templates WHERE id IN (SELECT template_id FROM document_links WHERE document_id = ?1)'
    ],
    ['tasks', 'task', 'tasks', 'document_links WHERE document_id = ?1 AND task_id IS NOT NULL'],
    ['incidents', 'incident', 'incidents', 'document_links WHERE document_id = ?1 AND incident_id IS NOT NULL'],
    [
      'servicesUnderReview',
      'service waiting for review',
      'services waiting for review',
      "definitions WHERE instr(coalesce(conflict, ''), ?1) > 0"
    ]
  ]
}

const LINK_OWNERS = {
  model: { type: 'shipkeeperModels', column: 'model_id' },
  component: { type: 'shipkeeperComponents', column: 'component_id' },
  template: { type: 'shipkeeperTemplates', column: 'template_id' },
  task: { type: 'shipkeeperTasks', column: 'task_id' },
  incident: { type: 'shipkeeperIncidents', column: 'incident_id' }
} as const

const UPLOAD_FIELDS = {
  ...DESCRIPTION_FIELDS,
  originalFilename: { column: 'original_filename', parse: requiredText },
  mediaType: { column: 'media_type', parse: requiredText }
}

export class Catalog {
  readonly systems
  readonly locations
  readonly parties
  readonly models
  readonly components
  readonly documents

  constructor(
    private readonly core: Core,
    hooks: CatalogHooks
  ) {
    this.systems = systems(core)
    this.locations = locations(core)
    this.parties = parties(core)
    this.models = models(core)
    this.components = components(core, hooks)
    this.documents = documents(core, hooks)
    core.registerReader('shipkeeperSystems', (id) => this.systems.find(id))
    core.registerReader('shipkeeperLocations', (id) => this.locations.find(id))
    core.registerReader('shipkeeperParties', (id) => this.parties.find(id))
    core.registerReader('shipkeeperModels', (id) => this.models.find(id))
    core.registerReader('shipkeeperComponents', (id) => this.components.find(id))
    core.registerReader('shipkeeperDocuments', (id) => this.documents.find(id))
  }

  /**
   * Deletes a record nothing else refers to. `fileKey` names an uploaded file
   * that the caller must delete once this has committed, and `memoId` a memo
   * that it must delete in the same write.
   */
  remove(type: CatalogType, id: string, expectedRevision: number): { fileKey: string | null; memoId: string | null } {
    const { db } = this.core
    const { table, label } = RESOURCES[type]
    return this.core.write(() => {
      this.core.expect(type, id, expectedRevision)
      const references: Record<string, number> = {}
      const reasons: string[] = []
      for (const [key, one, many, source] of REFERENCES[type]) {
        const count = Number(db.get(`SELECT count(*) AS n FROM ${source}`, id)!.n)
        if (count === 0) continue
        references[key] = count
        reasons.push(`${count} ${count === 1 ? one : many}`)
      }
      if (reasons.length) {
        const list = new Intl.ListFormat('en').format(reasons)
        throw conflict('inUse', `This ${label} cannot be removed while it has ${list}.`, { type, id, references })
      }
      const { file_key: fileKey = null, memo_id: memoId = null } = (type === 'shipkeeperDocuments' ? this.core.row(type, id) : {}) as Record<string, string | null>
      if (type === 'shipkeeperModels') this.#removeModelParts(id)
      if (type === 'shipkeeperComponents') this.#removeDefinitions(id)
      db.run(`DELETE FROM ${table} WHERE id = ?`, id)
      this.core.touch(type, id)
      return { fileKey, memoId }
    })
  }

  /** Manual links, and recommendations removed earlier that no schedule refers to any more. */
  #removeModelParts(modelId: string) {
    const { db } = this.core
    db.run(
      'DELETE FROM document_links WHERE model_id = ?1 OR template_id IN (SELECT id FROM templates WHERE model_id = ?1)',
      modelId
    )
    db.run('DELETE FROM templates WHERE model_id = ?', modelId)
  }

  #removeDefinitions(componentId: string) {
    const { db } = this.core
    const owned = db.all<{ id: string }>('SELECT id FROM definitions WHERE target_component_id = ?', componentId)
    for (const { id } of owned) {
      db.run('DELETE FROM occurrences WHERE definition_id = ?', id)
      db.run('DELETE FROM definitions WHERE id = ?', id)
      this.core.touch('shipkeeperDefinitions', id)
    }
  }

  /** Records an upload whose bytes are already stored as a file, or as a memo (D112). */
  createUpload(id: string, metadata: unknown, stored: { fileKey: string; byteLength: number; digest: string } | { memoId: string; readOnly: boolean }) {
    const given = asObject(metadata)
    const columns: Row = {}
    for (const name of Object.keys(given)) {
      if (!Object.hasOwn(UPLOAD_FIELDS, name)) throw unknownField(name)
    }
    for (const [name, { column, parse }] of Object.entries(UPLOAD_FIELDS)) {
      columns[column] = parse(given[name] ?? null, name) as string | null
    }
    return this.core.write(() => {
      requireNew(this.core, 'shipkeeperDocuments', id)
      requireReference(this.core, 'shipkeeperParties', columns.party_id as string | null, 'partyId')
      insertRecord(this.core, 'shipkeeperDocuments', id, {
        ...columns,
        ...('memoId' in stored
          ? { source_kind: 'memo', memo_id: stored.memoId, read_only: stored.readOnly ? 1 : 0 }
          : { source_kind: 'upload', file_key: stored.fileKey, byte_length: stored.byteLength, content_digest: stored.digest })
      })
      return this.documents.get(id)
    })
  }

  /** Links a document to a record. `section` cites a page or section, for recommendations only. */
  link(ownerKind: LinkOwnerKind, ownerId: string, documentId: string, section: string | null = null) {
    this.core.write(() => {
      if (this.attach(ownerKind, ownerId, documentId, section)) this.#linksChanged(ownerKind, ownerId)
    })
  }

  /** A correction replaces the documents of a task, and an edit those of an incident, so the revision has to show that they changed. */
  #linksChanged(ownerKind: LinkOwnerKind, ownerId: string) {
    const { type } = LINK_OWNERS[ownerKind]
    if (ownerKind === 'task' || ownerKind === 'incident') this.core.bump(type, ownerId)
    else this.core.touch(type, ownerId)
  }

  /** Links a document as part of a larger change, which announces the record itself. Says whether it is new there. */
  attach(ownerKind: LinkOwnerKind, ownerId: string, documentId: string, section: string | null = null): boolean {
    const { type, column } = LINK_OWNERS[ownerKind]
    const cited = this.#section(ownerKind, section)
    return this.core.write(() => {
      const owner = this.core.row(type, ownerId)
      if (owner.removed === 1) throw notFound(RESOURCES[type].label, ownerId)
      this.core.row('shipkeeperDocuments', documentId)
      // What is linked to finished work supports it. A link made before that belongs to the task itself.
      const evidence = ownerKind === 'task' && owner.state === 'completed' ? 1 : 0
      const alreadyListed = this.#isLinked(ownerKind, ownerId, documentId)
      this.core.db.run(
        `INSERT INTO document_links (${column}, document_id, section, evidence) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        ownerId,
        documentId,
        cited,
        evidence
      )
      return !alreadyListed
    })
  }

  /** Removes one link. Without a section, that is the link that cites no section. */
  unlink(ownerKind: LinkOwnerKind, ownerId: string, documentId: string, section: string | null = null) {
    const { type, column } = LINK_OWNERS[ownerKind]
    const cited = this.#section(ownerKind, section)
    this.core.write(() => {
      this.core.row(type, ownerId)
      const removed = this.core.db.run(
        `DELETE FROM document_links WHERE ${column} = ? AND document_id = ? AND section IS ?`,
        ownerId,
        documentId,
        cited
      )
      if (removed === 0) throw notFound('link to the document', documentId)
      if (!this.#isLinked(ownerKind, ownerId, documentId)) this.#linksChanged(ownerKind, ownerId)
    })
  }

  linksFor(ownerKind: LinkOwnerKind, ownerId: string): DocumentLink[] {
    const { type, column } = LINK_OWNERS[ownerKind]
    this.core.row(type, ownerId)
    return this.core.db
      .all<{ document_id: string; section: string | null }>(
        `SELECT document_id, section FROM document_links WHERE ${column} = ? ORDER BY document_id, section`,
        ownerId
      )
      .map((row) => ({ ownerKind, ownerId, documentId: row.document_id, section: row.section }))
  }

  #section(ownerKind: LinkOwnerKind, section: string | null): string | null {
    const cited = section?.trim() || null
    if (cited && ownerKind !== 'template') throw invalid('section', 'Only a recommendation can cite a section')
    return cited
  }

  #isLinked(ownerKind: LinkOwnerKind, ownerId: string, documentId: string): boolean {
    const { column } = LINK_OWNERS[ownerKind]
    return (
      this.core.db.get(
        `SELECT 1 AS found FROM document_links WHERE ${column} = ? AND document_id = ?`,
        ownerId,
        documentId
      ) !== undefined
    )
  }

  /** The IDs of a component and everything inside it, at any depth. */
  descendants(componentId: string): string[] {
    this.core.row('shipkeeperComponents', componentId)
    return this.core.db.all<{ id: string }>(branch('shipkeeperComponents'), componentId).map((row) => row.id)
  }

  /** The IDs of a system or location and all those beneath it. */
  beneath(type: 'shipkeeperSystems' | 'shipkeeperLocations', id: string): string[] {
    this.core.row(type, id)
    return this.core.db.all<{ id: string }>(branch(type), id).map((row) => row.id)
  }

  /** Finds equipment by system, location, assembly and identity (D56). */
  explore(query: ExploreQuery = {}): ExplorePage {
    const { status = 'installed', page = 1, pageSize = DEFAULT_PAGE_SIZE } = query
    if (!Number.isInteger(page) || page < 1) throw invalid('page', 'page must be 1 or more')
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw invalid('pageSize', `pageSize must be from 1 to ${MAX_PAGE_SIZE}`)
    }
    if (!['installed', 'retired', 'all'].includes(status)) {
      throw invalid('status', 'status must be installed, retired or all')
    }
    const found = this.found(query)
    const wanted = (unit: ComponentInstance) => status === 'all' || unit.status === status
    const matches = found.filter(wanted)
    const hidden = (of: ComponentInstance['status']) => found.filter((unit) => unit.status === of && !wanted(unit)).length
    const start = (page - 1) * pageSize
    return {
      items: matches.slice(start, start + pageSize),
      total: matches.length,
      hiddenByStatus: { installed: hidden('installed'), retired: hidden('retired') },
      page,
      pageSize
    }
  }

  /**
   * The units with a link to each of these targets, those on board first. The whole
   * target has to match. Whether it exists is not known here, and never asked (D111).
   */
  linkedTo(targets: string[], kind?: ComponentLink['kind']): Array<{ target: string; units: Array<{ unit: ComponentInstance; label: string | null }> }> {
    const units = this.core.db
      .all(`${COMPONENT_SELECT} WHERE r.links <> '[]' ORDER BY r.status = 'retired', ${COMPONENT_ORDER}`)
      .map(toComponent)
    const byTarget = new Map<string, Array<{ unit: ComponentInstance; label: string | null }>>()
    for (const unit of units) {
      for (const link of unit.links) {
        if (kind !== undefined && link.kind !== kind) continue
        const found = byTarget.get(link.target)
        if (found) found.push({ unit, label: link.label })
        else byTarget.set(link.target, [{ unit, label: link.label }])
      }
    }
    return targets.map((target) => ({ target, units: byTarget.get(target.trim()) ?? [] }))
  }

  /** Every unit that matches, whatever its status, by what every list shows of it. */
  units(query: UnitQuery): ComponentInstance[] {
    return this.found(query).filter(({ foundIn }) => !foundIn)
  }
  /** Those, and the ones that match by their notes or links. */
  found({ systemId, locationId, assemblyId, search }: UnitQuery): FoundUnit[] {
    const conditions = ['1']
    const values: string[] = []
    const add = (condition: string, value: string) => {
      conditions.push(condition)
      values.push(value)
    }
    if (systemId !== undefined) {
      this.core.row('shipkeeperSystems', systemId)
      add(
        `r.id IN (SELECT component_id FROM memberships WHERE system_id IN (${branch('shipkeeperSystems')}))`,
        systemId
      )
    }
    if (locationId !== undefined) {
      this.core.row('shipkeeperLocations', locationId)
      add(`r.location_id IN (${branch('shipkeeperLocations')})`, locationId)
    }
    if (assemblyId !== undefined) {
      this.core.row('shipkeeperComponents', assemblyId)
      add(`r.id IN (${branch('shipkeeperComponents')})`, assemblyId)
    }
    const find = finder(search)
    return this.core.db
      .all(`${COMPONENT_SELECT} WHERE ${conditions.join(' AND ')} ORDER BY ${COMPONENT_ORDER}`, ...values)
      .map(toComponent)
      .flatMap((unit) => {
        const foundIn = find([unit.displayName, unit.manufacturer, unit.modelNumber, unit.variant, unit.serialNumber], { notes: unit.notes, links: linksField(unit.links) })
        return foundIn ? [foundIn.length ? { ...unit, foundIn } : unit] : []
      })
  }
}
