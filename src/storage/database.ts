// The only module that opens SQLite. One synchronous connection, so writes are
// serialized by construction.
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { storedPath, storedText } from '../files/store.js'
import { isMarkdown } from '../files/text.js'
import { MIGRATIONS } from './migrations.js'

export const DATABASE_FILE = 'shipkeeper.sqlite'
export type Row = Record<string, string | number | null>

export class StorageError extends Error {}

/** The text of a stored Markdown file that can move into the database without a change, or else null (D112). */
export type MemoText = (fileKey: string, mediaType: string | null, filename: string | null, digest: string) => string | null

export class Database {
  readonly #db: DatabaseSync
  readonly #statements = new Map<string, StatementSync>()
  /** Tracked here because Node 22.13 lacks DatabaseSync.isOpen and isTransaction. */
  #open = true
  #depth = 0
  #afterCommit: Array<() => void> = []
  /** Reports a failed after-commit callback. The write itself has succeeded. */
  onCallbackError: (error: unknown) => void = (error) => console.error('signalk-shipkeeper:', error)

  constructor(file: string, migrations: readonly string[] = MIGRATIONS, memoText: MemoText = () => null) {
    this.#db = new DatabaseSync(file)
    try {
      this.#db.function('new_uuid', () => randomUUID())
      this.#db.function('memo_text', (key, mediaType, filename, digest) => memoText(String(key), mediaType as string | null, filename as string | null, String(digest)))
      // Reading the version first also proves the file is a database, before
      // anything is written to it.
      const version = this.#version()
      if (version > migrations.length) {
        throw new StorageError(
          `The database has schema version ${version}, but this ShipKeeper supports up to ${migrations.length}. Install a newer ShipKeeper.`
        )
      }
      // Foreign keys stay off while migrating. Otherwise rebuilding a table, the
      // only way to change a constraint, would cascade into service history.
      this.#db.exec(
        'PRAGMA foreign_keys = OFF; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000'
      )
      this.#migrate(version, migrations)
      this.#db.exec('PRAGMA foreign_keys = ON')
    } catch (error) {
      this.#db.close()
      throw error
    }
  }

  #version(): number {
    return Number((this.#db.prepare('PRAGMA user_version').get() as Row).user_version)
  }

  #migrate(from: number, migrations: readonly string[]) {
    for (let i = from; i < migrations.length; i++) {
      this.#db.exec('BEGIN IMMEDIATE')
      try {
        this.#db.exec(migrations[i]!)
        const broken = this.#db.prepare('PRAGMA foreign_key_check').all()
        if (broken.length) throw new Error(`${broken.length} dangling references`)
        this.#db.exec(`PRAGMA user_version = ${i + 1}`)
        this.#db.exec('COMMIT')
      } catch (error) {
        this.#rollback()
        throw new StorageError(`Migration to schema version ${i + 1} failed: ${(error as Error).message}`, {
          cause: error
        })
      }
    }
  }

  #rollback() {
    try {
      this.#db.exec('ROLLBACK')
    } catch {
      // SQLite already rolled back, as it does after a full disk.
    }
  }

  #prepare(sql: string): StatementSync {
    let statement = this.#statements.get(sql)
    if (!statement) this.#statements.set(sql, (statement = this.#db.prepare(sql)))
    return statement
  }

  all<T = Row>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.#prepare(sql).all(...values) as T[]
  }

  get<T = Row>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.#prepare(sql).get(...values) as T | undefined
  }

  /** Writes outside a transaction are a mistake: they can't roll back together. */
  run(sql: string, ...values: SQLInputValue[]): number {
    if (this.#depth === 0) throw new StorageError('Write attempted outside a transaction')
    return Number(this.#prepare(sql).run(...values).changes)
  }

  /**
   * Runs work atomically. Nested calls join the outer transaction, so an inner
   * failure must reach the outer caller for anything to roll back.
   */
  transaction<T>(work: () => T): T {
    if (this.#depth > 0) return work()
    this.#db.exec('BEGIN IMMEDIATE')
    this.#depth = 1
    let result: T
    try {
      result = work()
      if (result instanceof Promise) throw new StorageError('Transactions must be synchronous')
      this.#db.exec('COMMIT')
    } catch (error) {
      this.#afterCommit = []
      this.#rollback()
      throw error
    } finally {
      this.#depth = 0
    }
    const callbacks = this.#afterCommit
    this.#afterCommit = []
    for (const callback of callbacks) {
      try {
        callback()
      } catch (error) {
        this.onCallbackError(error)
      }
    }
    return result
  }

  get inTransaction(): boolean {
    return this.#depth > 0
  }

  /** Like transaction, then rolls everything back and returns the result. */
  dryRun<T>(work: () => T): T {
    if (this.#depth > 0) throw new StorageError('A dry run cannot join a transaction')
    this.#db.exec('BEGIN IMMEDIATE')
    this.#depth = 1
    try {
      return work()
    } finally {
      this.#afterCommit = []
      this.#depth = 0
      this.#rollback()
    }
  }

  /** Runs once the current transaction commits, and never if it rolls back. */
  onCommit(callback: () => void) {
    if (this.#depth === 0) throw new StorageError('onCommit needs a transaction')
    this.#afterCommit.push(callback)
  }

  /** Closing the last connection folds the write-ahead log into the main file. */
  close() {
    this.#statements.clear()
    if (this.#open) this.#db.close()
    this.#open = false
  }
}

export function openDatabase(dataDir: string, onError: (error: unknown) => void = () => {}): Database {
  mkdirSync(dataDir, { recursive: true })
  const moved: string[] = []
  const db = new Database(join(dataDir, DATABASE_FILE), MIGRATIONS, (key, mediaType, filename, digest) => {
    const text = isMarkdown(mediaType, filename) ? storedText(dataDir, key, digest) : null
    if (text !== null) moved.push(key)
    return text
  })
  // The migration has committed, so their text is safe. A file that stays behind does no harm.
  for (const key of moved) {
    try {
      rmSync(storedPath(dataDir, key), { force: true })
    } catch (error) {
      onError(error)
    }
  }
  return db
}
