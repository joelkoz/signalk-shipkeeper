// A boat run by the services exactly as the plugin wires them, so a reading or
// an edit creates work the way it does aboard. The test sets the clock.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileStore } from '../../src/files/store.js'
import type { MeterInput } from '../../src/service/meters.js'
import type { ProcedureInput } from '../../src/service/schedules.js'
import { Services } from '../../src/service/services.js'
import type { CompletionInput, TaskInput } from '../../src/service/tasks.js'
import { Database } from '../../src/storage/database.js'

export const HOUR = 3600
export const ann = { principal: 'ann' }
export const vessel = { kind: 'vessel' } as const
export const runtime = { kind: 'runtime' } as const

export class Boat {
  readonly dir = mkdtempSync(join(tmpdir(), 'shipkeeper-acceptance-'))
  #now: number
  #db!: Database
  /** Failures in work done after a commit, which a write does not report. */
  readonly errors: unknown[] = []
  services!: Services

  constructor(now: string, private readonly timeZone = 'UTC') {
    this.#now = Date.parse(now)
    this.#open()
  }
  #open() {
    const db = new Database(join(this.dir, 'shipkeeper.sqlite'))
    db.onCallbackError = (error) => this.errors.push(error)
    this.#db = db
    this.services = new Services(db, {
      clock: { now: () => new Date(this.#now), timeZone: () => this.timeZone },
      // No nightly run comes due by itself in these tests.
      timers: { set: () => 0, clear() {} },
      files: new FileStore(this.dir, (key) => db.get('SELECT 1 AS found FROM documents WHERE file_key = ?', key) !== undefined)
    })
    this.services.generation.start()
  }
  /** A clean shutdown and a start on the same files, with its catch-up run. */
  restart() {
    this.services.generation.stop()
    this.#db.close()
    this.#open()
  }
  dispose() {
    this.services.generation.stop()
    this.#db.close()
    rmSync(this.dir, { recursive: true, force: true })
  }

  get now() {
    return new Date(this.#now).toISOString()
  }
  at(instant: string) {
    this.#now = Date.parse(instant)
  }
  later(hours = 1) {
    this.#now += hours * HOUR * 1000
    return this.now
  }
  ago(days: number) {
    return new Date(this.#now - days * 86_400_000).toISOString()
  }

  // Records

  create(type: Parameters<Services['put']>[0], record: object, id: string = randomUUID()) {
    this.services.put(type, id, record)
    return id
  }
  component(displayName: string, more: object = {}) {
    this.#place ??= {
      locationId: this.create('shipkeeperLocations', { name: 'Engine Room' }),
      systemIds: [this.create('shipkeeperSystems', { name: 'Propulsion' })]
    }
    return this.create('shipkeeperComponents', { displayName, ...this.#place, ...more })
  }
  #place?: { locationId: string; systemIds: string[] }
  meter(more: Partial<MeterInput> = {}) {
    return this.create('shipkeeperMeters', { componentId: more.componentId ?? this.component(`${more.displayName ?? 'Hours'} unit`), displayName: 'Hours', quantity: runtime, sourceMode: 'manual', ...more })
  }
  schedule(ownProcedure: ProcedureInput, meterId: string | null = null) {
    return this.create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure })
  }
  /** Enters past work and returns its task ID. */
  past(completion: CompletionInput, more: Partial<TaskInput> & { definitionId?: string } = {}) {
    const input = { ...(more.definitionId ? {} : { title: 'Service', target: vessel }), ...more, completion }
    const result = this.services.tasks.backfill(ann, input)
    if (result.outcome !== 'recorded') throw new Error('Expected no review')
    return result.task.id!
  }
  /** No meter is connected here, so it is done before it returns. */
  async enable(enabled = true) {
    const { generation } = this.services
    return (await generation.updateSettings({ expectedRevision: generation.settings().revision, enabled })).run
  }

  // Queries

  tasks(definitionId?: string) {
    return this.services.tasks.list(definitionId ? { definitionId } : {})
  }
  pending(definitionId: string) {
    return this.services.tasks.list({ definitionId, state: 'pending' })
  }
  task(id: string) {
    return this.services.tasks.get(id)
  }
  forecast(definitionId: string) {
    return this.services.schedules.forecast(definitionId)
  }
  /** Every stored row as text, to look for something that should be gone. */
  stored() {
    const tables = this.#db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    return JSON.stringify(tables.map(({ name }) => [name, this.#db.all(`SELECT * FROM ${name}`)]))
  }
}
