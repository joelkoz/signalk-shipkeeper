// The services wired together over an in-memory database and a clock the test sets.
import { randomUUID } from 'node:crypto'
import { Catalog } from '../../src/service/catalog.js'
import { type Change, Core } from '../../src/service/core.js'
import { Lifecycle } from '../../src/service/lifecycle.js'
import { Meters } from '../../src/service/meters.js'
import { Schedules } from '../../src/service/schedules.js'
import { Tasks } from '../../src/service/tasks.js'
import { Database } from '../../src/storage/database.js'

/** Hours in the unit a running-time meter stores. */
export const hours = (n: number) => n * 3600

/**
 * A unit of its own, for a meter whose equipment the test leaves open. Every
 * meter measures one (D17), and a fresh unit always has room for one of each kind.
 */
export function unitFor(db: Database, name = 'Metered unit'): string {
  const id = randomUUID()
  db.transaction(() => {
    db.run("INSERT OR IGNORE INTO systems (id, name) VALUES ('test-meters', 'Metered')")
    db.run("INSERT OR IGNORE INTO locations (id, name) VALUES ('test-meters', 'Metered')")
    db.run("INSERT INTO components (id, display_name, location_id) VALUES (?, ?, 'test-meters')", id, name)
    db.run("INSERT INTO memberships (component_id, system_id) VALUES (?, 'test-meters')", id)
  })
  return id
}

export function createServices({ file = ':memory:', timeZone = 'America/New_York' } = {}) {
  const db = new Database(file)
  const errors: unknown[] = []
  db.onCallbackError = (e) => errors.push(e)
  const state = { now: '2027-01-15T17:00:00Z', automatic: false }
  const core = new Core(db, { now: () => new Date(state.now), timeZone: () => timeZone })
  const changes: Change[] = []
  core.onChanges((c) => changes.push(...c))

  // Stands in for the scheduler: evaluates affected schedules when `automatic` is on.
  const evaluate = (id: string) => {
    if (state.automatic && core.exists('shipkeeperDefinitions', id)) schedules.evaluate(id)
  }
  const meters: Meters = new Meters(core, {
    settling: (ids, settle) => tasks.settleReadings(ids, settle),
    taken: (caller, reading) => tasks.readingTaken(caller, reading),
    changed: (meterId) => {
      for (const r of db.all<{ id: string }>('SELECT id FROM definitions WHERE meter_id = ?', meterId)) evaluate(r.id)
    }
  })
  const schedules: Schedules = new Schedules(core, meters, { scheduleChanged: evaluate })
  const catalog: Catalog = new Catalog(core, { modelAssigned: (id) => lifecycle.inherit(id) })
  const tasks: Tasks = new Tasks(core, schedules, meters, catalog, { scheduleChanged: evaluate })
  const lifecycle: Lifecycle = new Lifecycle(core, catalog, schedules, tasks, { scheduleChanged: evaluate })

  return {
    db,
    core,
    meters,
    schedules,
    catalog,
    tasks,
    lifecycle,
    /** Every change announced so far. */
    changes,
    /** Failures in after-commit work, which a write does not report. */
    errors,
    id: () => randomUUID(),
    at(instant: string) {
      state.now = instant
    },
    /** Turns on automatic generation, evaluating everything once as enabling does. */
    enable() {
      state.automatic = true
      for (const d of schedules.list()) schedules.evaluate(d.id)
    },
    close: () => db.close()
  }
}
export type Services = ReturnType<typeof createServices>
