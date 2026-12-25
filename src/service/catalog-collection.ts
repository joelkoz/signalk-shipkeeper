// The generic write shared by every catalog record: create-only and matching
// revisions, omitted versus null fields, and protection of managed fields.
import { isDeepStrictEqual } from 'node:util'
import { isLocalDate } from '../domain/dates.js'
import type { Row } from '../storage/database.js'
import { type Core, RESOURCES, type ResourceType } from './core.js'
import { conflict, invalid, notFound } from './errors.js'

type Value = string | boolean | null | string[] | object[]
type Parse = (value: unknown, field: string) => Value
export interface Field {
  /** Null when `saved` stores the field somewhere other than the record's own table. */
  column: string | null
  parse: Parse
  /** For a value that the column cannot hold as it is. */
  store?: (value: unknown) => string | number
}

export interface Spec<T> {
  type: ResourceType
  /** Selects from the record's table under the alias r. */
  select: string
  order: string
  toRecord(row: Row): T
  fields: Record<string, Field>
  /** Fields a generic write cannot change, with their values on a new record. */
  managed: Record<string, unknown>
  /** Fields computed from other records. They change without an edit, so input is ignored. */
  derived?(before: T | null): readonly string[]
  /** Columns set once, on creation. */
  fixed?: Row
  /** Rejects an invalid result before anything is stored. */
  check?(next: T, before: T | null): void
  saved?(next: T, before: T | null): void
}

// Lowercase only, so one record can't have two spellings of its ID.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const requiredText: Parse = (value, field) => {
  if (typeof value !== 'string' || !value.trim()) throw invalid(field, `${field} needs some text`)
  return value.trim()
}
export const optionalText: Parse = (value, field) => {
  if (value === null) return null
  if (typeof value !== 'string') throw invalid(field, `${field} must be text or null`)
  return value.trim() || null
}
export const optionalFlag: Parse = (value, field) => {
  if (value !== null && typeof value !== 'boolean') throw invalid(field, `${field} must be true, false or null`)
  return value
}
export const optionalDate: Parse = (value, field) => {
  if (value !== null && !isLocalDate(value)) throw invalid(field, `${field} must be a date such as 2027-01-31, or null`)
  return value
}
/** An exact moment, stored as every other one so that they can be compared. */
export const optionalInstant: Parse = (value, field) => {
  if (value === null) return null
  const at = typeof value === 'string' && /T.*(Z|[+-]\d\d:?\d\d)$/i.test(value) ? new Date(value) : null
  if (!at || Number.isNaN(at.getTime())) throw invalid(field, `${field} must be a moment with its time zone, such as 2027-01-31T14:05:00Z, or null`)
  return at.toISOString()
}
export const oneOf =
  (...choices: string[]): Parse =>
  (value, field) => {
    if (typeof value !== 'string' || !choices.includes(value)) {
      throw invalid(field, `${field} must be ${choices.join(' or ')}`)
    }
    return value
  }
/** A distinct list of IDs. Whether it may be empty depends on the record. */
export const idList: Parse = (value, field) => {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string')) {
    throw invalid(field, `${field} must be a list of IDs`)
  }
  return [...new Set(value as string[])].sort()
}

export function asObject(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw invalid('input', 'Expected an object')
  }
  return input as Record<string, unknown>
}

export const unknownField = (field: string) => invalid(field, `Unknown field ${field}`, 'unknownField')

export function requireReference(core: Core, type: ResourceType, id: string | null, field: string) {
  if (id !== null && !core.exists(type, id)) {
    throw invalid(field, `No ${RESOURCES[type].label} with ID ${id}`, 'missingReference')
  }
}

export function requireUuid(id: string) {
  if (!UUID.test(id)) throw invalid('id', 'id must be a lowercase UUID')
}
export function requireNew(core: Core, type: ResourceType, id: string) {
  requireUuid(id)
  if (core.exists(type, id)) {
    const { label } = RESOURCES[type]
    throw conflict('alreadyExists', `A ${label} with this ID already exists. To edit it, send its current revision.`, {
      type,
      id,
      currentRevision: core.revision(type, id)
    })
  }
}

export function insertRecord(core: Core, type: ResourceType, id: string, columns: Row) {
  const names = ['id', ...Object.keys(columns)]
  core.db.run(
    `INSERT INTO ${RESOURCES[type].table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    id,
    ...Object.values(columns)
  )
  core.touch(type, id)
}

export class Collection<T extends { id: string; revision: number }> {
  constructor(
    private readonly core: Core,
    private readonly spec: Spec<T>
  ) {}

  list(): T[] {
    const { select, order, toRecord } = this.spec
    return this.core.db.all(`${select} ORDER BY ${order}`).map(toRecord)
  }

  find(id: string): T | null {
    const row = this.core.db.get(`${this.spec.select} WHERE r.id = ?`, id)
    return row ? this.spec.toRecord(row) : null
  }

  get(id: string): T {
    const record = this.find(id)
    if (!record) throw notFound(RESOURCES[this.spec.type].label, id)
    return record
  }

  /** Creates when `input.revision` is 0 or absent, and otherwise edits that revision. */
  put(id: string, input: unknown): T {
    const { type } = this.spec
    const { revision = 0, ...given } = asObject(input)
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
      throw invalid('revision', 'revision must be 0 to create, or the current revision to edit')
    }
    return this.core.write(() => {
      if (revision === 0) requireNew(this.core, type, id)
      else this.core.expect(type, id, revision)
      const before = revision === 0 ? null : this.get(id)
      const next = this.#merge(id, given, before)
      this.spec.check?.(next, before)
      this.#save(id, next, before === null)
      this.spec.saved?.(next, before)
      return this.get(id)
    })
  }

  #merge(id: string, given: Record<string, unknown>, before: T | null): T {
    const { fields, managed } = this.spec
    const current: Record<string, unknown> = before ? { ...before } : { ...managed, id }
    const next = { ...current }
    const derived = this.spec.derived?.(before) ?? []
    for (const [name, value] of Object.entries(given)) {
      if (value === undefined || Object.hasOwn(fields, name) || derived.includes(name)) continue
      if (!Object.hasOwn(current, name)) throw unknownField(name)
      if (!isDeepStrictEqual(value, current[name])) {
        throw invalid(name, `${name} cannot be changed here`, 'managedField')
      }
    }
    for (const [name, { parse }] of Object.entries(fields)) {
      if (given[name] !== undefined) next[name] = parse(given[name], name)
      else if (!before) next[name] = parse(null, name)
    }
    return next as T
  }

  #save(id: string, next: T, isNew: boolean) {
    const { type, fields, fixed } = this.spec
    const columns: Row = {}
    for (const [name, { column, store }] of Object.entries(fields)) {
      const value = next[name as keyof T]
      if (column) columns[column] = store ? store(value) : (value as string | null)
    }
    if (isNew) {
      insertRecord(this.core, type, id, { ...columns, ...fixed })
      return
    }
    const assignments = Object.keys(columns).map((column) => `${column} = ?`)
    this.core.db.run(
      `UPDATE ${RESOURCES[type].table} SET ${assignments.join(', ')} WHERE id = ?`,
      ...Object.values(columns),
      id
    )
    this.core.bump(type, id)
  }
}
