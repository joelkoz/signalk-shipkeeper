// What every service shares: the database, the clock, optimistic revisions,
// retry receipts and change events. Rules live in the services themselves.
import { createHash, randomUUID } from 'node:crypto'
import { dateAt } from '../domain/dates.js'
import type { Instant, LocalDate } from '../domain/types.js'
import type { Database, Row } from '../storage/database.js'
import { ServiceError, conflict, invalid, notFound } from './errors.js'

export interface Clock {
  now(): Date
  /** IANA name of the server's time zone (D68). */
  timeZone(): string
}
export const systemClock: Clock = {
  now: () => new Date(),
  timeZone: () => new Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** Who is asking. `principal` is null when the server has not identified anyone. */
export interface Caller {
  principal: string | null
  /** The request came over MCP. The account does not say that, because an agent may use the owner's. */
  agent?: boolean
}
/** The plugin itself, for scheduled work. Never recorded as a person. */
export const INTERNAL: Caller = { principal: null }

/** Each collection, with its table and the name used in messages. */
export const RESOURCES = {
  shipkeeperSystems: { table: 'systems', label: 'system' },
  shipkeeperLocations: { table: 'locations', label: 'location' },
  shipkeeperParties: { table: 'parties', label: 'party' },
  shipkeeperModels: { table: 'models', label: 'model' },
  shipkeeperComponents: { table: 'components', label: 'component' },
  shipkeeperTemplates: { table: 'templates', label: 'recommendation' },
  shipkeeperDocuments: { table: 'documents', label: 'document' },
  shipkeeperMeters: { table: 'meters', label: 'meter' },
  shipkeeperDefinitions: { table: 'definitions', label: 'schedule' },
  shipkeeperTasks: { table: 'tasks', label: 'task' },
  shipkeeperIncidents: { table: 'incidents', label: 'incident' }
} as const
export type ResourceType = keyof typeof RESOURCES
export const RESOURCE_TYPES = Object.keys(RESOURCES) as ResourceType[]

export interface ResourceVersion {
  type: ResourceType | 'settings'
  id?: string
  revision: number
}
export interface Change {
  type: ResourceType
  id: string
  /** The public record, or null once it is deleted. */
  value: unknown
  /** The Signal K server publishes this one itself. */
  publishedByServer: boolean
}
/** Reads one public record, or null if it doesn't exist. */
export type Reader = (id: string) => unknown

export interface Envelope {
  requestId: string
  expectedRevision?: number
  dependencies?: ResourceVersion[]
}

/** JSON with sorted keys and no undefined members, so equal intent hashes equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export class Core {
  readonly #readers = new Map<ResourceType, Reader>()
  readonly #listeners = new Set<(changes: Change[]) => void>()
  #touched = new Map<string, { type: ResourceType; id: string }>()
  /** Whether the current write already has its announcement scheduled. */
  #announcing = false
  readonly #settlers: (() => void)[] = []
  /** The record a generic resource write will announce itself. */
  #announcedElsewhere: string | null = null

  constructor(
    readonly db: Database,
    readonly clock: Clock = systemClock
  ) {}

  instant = (): Instant => this.clock.now().toISOString()
  vesselDate = (): LocalDate => dateAt(this.clock.now(), this.clock.timeZone())
  newId = (): string => randomUUID()

  registerReader(type: ResourceType, reader: Reader) {
    this.#readers.set(type, reader)
  }
  read(type: ResourceType, id: string): unknown {
    const reader = this.#readers.get(type)
    if (!reader) throw new Error(`No reader for ${type}`)
    return reader(id)
  }
  onChanges(listener: (changes: Change[]) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * Adds work that runs at the end of every outermost write, inside its
   * transaction, to restore a rule that the write's changes may have opened up.
   * It does not run in a preview, where every write is nested.
   */
  beforeCommit(work: () => void) {
    this.#settlers.push(work)
  }

  /** Runs a write. Changes are announced together, and only after it commits. */
  write<T>(work: () => T): T {
    try {
      const outermost = !this.db.inTransaction
      return this.db.transaction(() => {
        // Registered first, so this write is announced before anything it sets off.
        if (!this.#announcing) {
          this.#announcing = true
          this.db.onCommit(() => {
            this.#announcing = false
            this.#announce()
          })
        }
        const result = work()
        if (outermost) for (const settle of this.#settlers) settle()
        return result
      })
    } catch (error) {
      // Rolled back, so nothing it touched may reach the next write's events.
      if (!this.db.inTransaction) {
        this.#touched.clear()
        this.#announcing = false
      }
      throw error
    }
  }

  /** A write to one record through the server's resource API, which announces that record. */
  writeFromResourceApi<T>(type: ResourceType, id: string, work: () => T): T {
    this.#announcedElsewhere = `${type}/${id}`
    try {
      return this.write(work)
    } finally {
      this.#announcedElsewhere = null
    }
  }

  /** Evaluates work against current data and keeps none of it. */
  preview<T>(work: () => T): T {
    try {
      return this.db.dryRun(work)
    } finally {
      this.#touched.clear()
      this.#announcing = false
    }
  }

  /** Marks a record whose public form changed, including derived fields. */
  touch(type: ResourceType, id: string) {
    this.#touched.set(`${type}/${id}`, { type, id })
  }

  #announce() {
    const touched = this.#touched
    this.#touched = new Map()
    if (!touched.size) return
    const changes: Change[] = []
    for (const [key, { type, id }] of touched) {
      changes.push({ type, id, value: this.read(type, id), publishedByServer: key === this.#announcedElsewhere })
    }
    for (const listener of this.#listeners) {
      try {
        listener(changes)
      } catch (error) {
        this.db.onCallbackError(error)
      }
    }
  }

  row(type: ResourceType, id: string): Row {
    const { table, label } = RESOURCES[type]
    const row = this.db.get(`SELECT * FROM ${table} WHERE id = ?`, id)
    if (!row) throw notFound(label, id)
    return row
  }
  exists(type: ResourceType, id: string): boolean {
    return this.db.get(`SELECT 1 AS found FROM ${RESOURCES[type].table} WHERE id = ?`, id) !== undefined
  }

  revision(type: ResourceType, id: string): number {
    return Number(this.row(type, id).revision)
  }
  /** Rejects a write planned against an older version of a record. */
  expect(type: ResourceType, id: string, expected: number | undefined) {
    const current = this.revision(type, id)
    if (expected !== current) {
      throw conflict(
        'staleRevision',
        `This ${RESOURCES[type].label} changed since it was read. Refresh it and try again.`,
        { type, id, expectedRevision: expected ?? null, currentRevision: current }
      )
    }
  }
  expectAll(dependencies: ResourceVersion[] = []) {
    for (const { type, id, revision } of dependencies) {
      if (type === 'settings') {
        if (this.db.get('SELECT revision FROM settings')!.revision !== revision) {
          throw conflict('staleRevision', 'The settings changed since they were read. Refresh them and try again.')
        }
      } else if (!id) throw invalid('dependencies', 'Each dependency needs an ID')
      else this.expect(type, id, revision)
    }
  }
  /** Records a committed edit and returns the new version. */
  bump(type: ResourceType, id: string): ResourceVersion {
    const { table } = RESOURCES[type]
    this.db.run(`UPDATE ${table} SET revision = revision + 1 WHERE id = ?`, id)
    this.touch(type, id)
    return { type, id, revision: this.revision(type, id) }
  }

  /**
   * Runs a specialized write at most once per request ID (D01, D44). An
   * identical retry gets the original identities back before any revision check,
   * and a different payload under the same ID is refused.
   */
  once<R extends object>(caller: Caller, operationId: string, requestId: string, input: unknown, work: () => R): R {
    const scope = caller.principal === null ? 'anonymous' : `user:${caller.principal}`
    const fingerprint = createHash('sha256').update(canonical(input)).digest('hex')
    return this.write(() => {
      const receipt = this.db.get<{ fingerprint: string; results: string }>(
        'SELECT fingerprint, results FROM receipts WHERE caller = ? AND operation_id = ? AND request_id = ?',
        scope,
        operationId,
        requestId
      )
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) {
          throw new ServiceError(409, 'requestIdReused', 'This request ID was already used for a different request')
        }
        return JSON.parse(receipt.results) as R
      }
      const result = work()
      this.db.run(
        'INSERT INTO receipts (caller, operation_id, request_id, fingerprint, results, committed_at) VALUES (?, ?, ?, ?, ?, ?)',
        scope,
        operationId,
        requestId,
        fingerprint,
        JSON.stringify(result),
        this.instant()
      )
      return result
    })
  }
}
