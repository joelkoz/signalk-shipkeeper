// Acceptance scenarios from REQUIREMENTS.md for work, history and scheduling
// decisions. Every expected value is worked out from the requirements.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TaskTarget } from '../../src/domain/types.js'
import type { MeterInput } from '../../src/service/meters.js'
import type { DefinitionInput, ProcedureInput } from '../../src/service/schedules.js'
import type { BackfillInput, CompletionInput, Resolution } from '../../src/service/tasks.js'
import { type Services, createServices, hours, unitFor } from './harness.js'

const ann = { principal: 'ann' }
const bob = { principal: 'bob' }
const vessel = { kind: 'vessel' } as const
const refusal = (code: string) => expect.objectContaining({ code })

let s: Services
let clock: string
let system: string
let room: string
let dir: string | null

const on = (date: string, time = '17:00:00') => {
  clock = `${date}T${time}Z`
  s.at(clock)
}
const later = (minutes = 1) => {
  clock = new Date(Date.parse(clock) + minutes * 60_000).toISOString()
  s.at(clock)
}

function boat(options: { file?: string; timeZone?: string } = {}) {
  s = createServices(options)
  on('2027-01-15')
  system = s.id()
  room = s.id()
  s.catalog.systems.put(system, { name: 'Propulsion' })
  s.catalog.locations.put(room, { name: 'Engine Room' })
}
/** Replaces the in-memory boat with one that survives `restart`. */
function boatOnDisk() {
  s.close()
  dir = mkdtempSync(join(tmpdir(), 'shipkeeper-'))
  boat({ file: join(dir, 'boat.sqlite') })
}
function restart() {
  checkInvariants()
  s.close()
  s = createServices({ file: join(dir!, 'boat.sqlite') })
  s.at(clock)
}
function checkInvariants() {
  expect(s.errors).toEqual([])
  expect(
    s.db.all(
      `SELECT definition_id, count(*) AS n FROM tasks WHERE state IN ('pending','returned') AND definition_id IS NOT NULL
       GROUP BY definition_id HAVING n > 1`
    )
  ).toEqual([])
}
beforeEach(() => {
  dir = null
  boat()
})
afterEach(() => {
  try {
    checkInvariants()
  } finally {
    s.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

// Builders

const unit = (displayName: string, more: object = {}) => {
  const id = s.id()
  s.catalog.components.put(id, { displayName, locationId: room, systemIds: [system], ...more })
  return id
}
const component = (id: string): TaskTarget => ({ kind: 'component', id })
const party = (displayName: string, kind: 'person' | 'organization' = 'person') => {
  const id = s.id()
  s.catalog.parties.put(id, { displayName, kind })
  return id
}
const invoice = (title = 'Invoice 7') => {
  const id = s.id()
  s.catalog.documents.put(id, { title, type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
  return id
}
const meter = (displayName: string, more: Partial<MeterInput> = {}) => {
  const id = s.id()
  s.meters.put(id, { componentId: unitFor(s.db, displayName), displayName, quantity: { kind: 'runtime' }, sourceMode: 'manual', ...more })
  return id
}
const read = (meterId: string, h: number) => {
  later()
  return s.meters.observeManually(ann, meterId, { physicalReading: hours(h), observedAt: clock })
}

type Terms = Omit<DefinitionInput, 'ownProcedure'> & {
  title?: string
  every?: number
  calendar?: ProcedureInput['calendar']
}
const recurring = ({ title = 'Change oil', every, calendar, ...rest }: Terms) => {
  const id = s.id()
  const usage = every === undefined ? null : { quantity: { kind: 'runtime' as const }, interval: hours(every) }
  s.schedules.put(id, { target: vessel, ...rest, ownProcedure: { title, calendar, usage } })
  return id
}
const yearly = { kind: 'elapsed', interval: 12, unit: 'month' } as const

/** Enters past work and returns its task ID. */
const past = (
  definitionId: string,
  { date, h, ...more }: { date?: string; h?: number } & Partial<CompletionInput>,
  entry: Partial<BackfillInput> = {}
) => {
  const result = s.tasks.backfill(ann, { ...entry, definitionId, completion: service(definitionId, { date, h, ...more }) })
  if (result.outcome !== 'recorded') throw new Error('Expected no review')
  return result.task.id!
}
const service = (
  definitionId: string,
  { date, h, ...more }: { date?: string | undefined; h?: number | undefined } & Partial<CompletionInput>
): CompletionInput => ({
  serviceDate: date ?? null,
  dateQuality: date ? 'actual' : 'unknown',
  ...(h === undefined ? {} : { reading: reading(definitionId, h) }),
  ...more
})
const reading = (definitionId: string, h: number, quality: 'actual' | 'estimated' = 'actual') => ({
  meterId: s.schedules.get(definitionId).meterId!,
  quality,
  physicalReading: hours(h)
})

/** A 100 h oil change last done at 900 h, so the next is due at 1,000 h. */
const oil = (more: Terms = {}, last = 900) => {
  const engine = unit('Port Engine')
  const meterId = meter('Port hours')
  const id = recurring({ target: component(engine), every: 100, meterId, ...more })
  const first = past(id, { date: '2026-06-01', h: last })
  return { engine, meterId, id, first }
}

// Queries

const due = (definitionId: string) => {
  const { usage, date } = s.schedules.forecast(definitionId).due
  return { h: usage === null ? null : usage / 3600, date }
}
const task = (id: string) => s.tasks.get(id)
const revision = (id: string) => task(id).revision
const active = (definitionId: string) =>
  s.db
    .all<{ id: string }>("SELECT id FROM tasks WHERE state = 'pending' AND definition_id = ?", definitionId)
    .map((r) => task(r.id))
const onlyTask = (definitionId: string) => {
  const found = active(definitionId)
  expect(found).toHaveLength(1)
  return found[0]!
}
const completed = (definitionId?: string) =>
  s.db
    .all<{ id: string }>(
      "SELECT id FROM tasks WHERE state = 'completed' AND (?1 IS NULL OR definition_id = ?1) ORDER BY created_at, id",
      definitionId ?? null
    )
    .map((r) => r.id)
const observationCount = (meterId: string) => s.meters.observations(meterId).length
const edit = (id: string, change: object) => s.tasks.put(id, { revision: revision(id), ...change })
const today = () => s.core.vesselDate()
/** Completes with the meter's current reading, as the dialog's defaults do. */
const completeNow = (id: string, meterId?: string) =>
  s.tasks.complete(ann, id, revision(id), {
    serviceDate: today(),
    dateQuality: 'actual',
    observationId: meterId ? s.meters.get(meterId).currentObservationId : null
  })
/** Creates the next occurrence by hand and returns its task ID. */
const createNext = (definitionId: string, input: Parameters<Services['tasks']['createNext']>[1] = {}) =>
  s.tasks.createNext(definitionId, input).task.id!
const oneOff = (title: string, more: object = {}) => {
  const id = s.id()
  s.tasks.put(id, { title, target: vessel, ...more })
  return id
}
const cancel = (id: string, action: 'skip' | 'suspend', reason: string | null = 'Not this season') =>
  s.tasks.cancel(id, revision(id), { action, reason })

describe('shared access and attribution (D03, D41)', () => {
  it.each([ann, bob])('D03: $principal can complete a job assigned to someone else', (caller) => {
    const assignee = party('Cora')
    const id = oneOff('Polish stanchions', { assigneeId: assignee })
    s.tasks.complete(caller, id, 1, { serviceDate: today(), dateQuality: 'actual' })
    expect(task(id).state).toBe('completed')
  })

  it('D03: keeps the recorder, assignee and performer apart', () => {
    const assignee = party('Cora')
    const performer = party('Dan')
    const id = oneOff('Polish stanchions', { assigneeId: assignee })
    s.tasks.complete(bob, id, 1, { serviceDate: today(), dateQuality: 'actual', performerId: performer })
    expect(task(id)).toMatchObject({ assigneeId: assignee, completion: { performerId: performer, recorderId: 'bob' } })
  })

  it('D03, D44: an ordinary edit assigns a task but cannot complete it', () => {
    const { id, meterId } = oil()
    s.enable()
    read(meterId, 1000)
    const pending = onlyTask(id)
    const assignee = party('Cora')
    edit(pending.id, { assigneeId: assignee })
    expect(() => edit(pending.id, { state: 'completed' })).toThrow(refusal('managedField'))
    expect(task(pending.id)).toMatchObject({ state: 'pending', assigneeId: assignee, completion: null })
    expect(due(id).h).toBe(1000)
  })

  it('D03, D44: completing announces the same task once and advances the schedule once', () => {
    const { id, meterId } = oil()
    s.enable()
    read(meterId, 1000)
    const pending = onlyTask(id)
    s.changes.length = 0
    completeNow(pending.id, meterId)
    const announced = s.changes.filter((c) => c.type === 'shipkeeperTasks')
    expect(announced).toMatchObject([
      { id: pending.id, value: { state: 'completed', completion: { recorderId: 'ann' } } }
    ])
    expect(due(id).h).toBe(1100)
  })

  it('D41: keeps a company as assignee, the yard as performer and the user as recorder', () => {
    const company = party('Harbor Management', 'organization')
    const yard = party('North Yard', 'organization')
    const id = oneOff('Repair windlass', { category: 'repair', assigneeId: company })
    s.tasks.complete(ann, id, 1, { serviceDate: '2027-01-10', dateQuality: 'actual', performerId: yard })
    expect(task(id)).toMatchObject({ assigneeId: company, completion: { performerId: yard, recorderId: 'ann' } })
  })

  it('D41: refuses a list of performers', () => {
    const yard = party('North Yard', 'organization')
    const mechanic = party('Dan')
    const id = oneOff('Repair windlass')
    expect(() =>
      s.tasks.complete(ann, id, 1, {
        serviceDate: today(),
        dateQuality: 'actual',
        performerId: [yard, mechanic] as unknown as string
      })
    ).toThrow()
    expect(task(id)).toMatchObject({ state: 'pending', completion: null })
  })

  it('D41: lets one mechanic be both assignee and performer', () => {
    const mechanic = party('Dan')
    const id = oneOff('Repair windlass', { assigneeId: mechanic })
    s.tasks.complete(ann, id, 1, { serviceDate: today(), dateQuality: 'actual', performerId: mechanic })
    expect(task(id)).toMatchObject({ assigneeId: mechanic, completion: { performerId: mechanic } })
  })

  it('D41: leaves an unstated performer unknown', () => {
    const id = oneOff('Repair windlass', { assigneeId: party('Dan') })
    s.tasks.complete(ann, id, 1, { serviceDate: today(), dateQuality: 'actual' })
    expect(task(id).completion!.performerId).toBeNull()
  })

  it('D41: refuses an assignee who is not in the directory', () => {
    expect(() => oneOff('Repair windlass', { assigneeId: s.id() })).toThrow(refusal('invalidInput'))
  })
})

describe('retirement, seen from the work (D07)', () => {
  /** An engine with a completed inspection, an overdue oil change and a pending repair, then replaced. */
  const replaced = () => {
    const { engine, meterId, id } = oil()
    const inspection = oneOff('Inspect mounts', { target: component(engine) })
    completeNow(inspection)
    const repair = oneOff('Fix weep', { target: component(engine), notes: 'Aft seal' })
    s.enable()
    read(meterId, 1050)
    const oilTask = onlyTask(id).id
    const { replacementId } = s.lifecycle.retire(engine, {
      expectedRevision: s.catalog.components.get(engine).revision,
      tasks: [
        { taskId: oilTask, revision: revision(oilTask), action: 'cancel' },
        { taskId: repair, revision: revision(repair), action: 'transfer' }
      ],
      replacement: {}
    })
    return { engine, id, inspection, repair, oilTask, next: replacementId! }
  }

  it('D07: cancels the oil change with its reason and keeps the record', () => {
    const { oilTask, engine } = replaced()
    expect(task(oilTask)).toMatchObject({
      state: 'canceled',
      target: { kind: 'component', id: engine },
      completion: null,
      cancellation: { reason: 'Component retired', action: 'retirement' }
    })
  })

  it('D07: the canceled oil change advances no interval', () => {
    const { id, oilTask } = replaced()
    expect(due(id).h).toBe(1000)
    expect(task(oilTask).cancellation).toMatchObject({ before: null, after: null })
  })

  it('D07: transfers only the repair, as the same pending task', () => {
    const { repair, next } = replaced()
    expect(task(repair)).toMatchObject({ state: 'pending', target: { kind: 'component', id: next }, notes: 'Aft seal' })
    expect(s.db.all("SELECT id FROM tasks WHERE target_component_id = ?", next)).toEqual([{ id: repair }])
  })

  it('D07: leaves the completed inspection with the old engine', () => {
    const { inspection, engine } = replaced()
    expect(task(inspection)).toMatchObject({ state: 'completed', target: { kind: 'component', id: engine } })
  })
})

describe('targets (D09)', () => {
  it.each(['component', 'system', 'location', 'vessel'] as const)('D09: accepts a task for a %s', (kind) => {
    const ids = { component: unit('Port Engine'), system, location: room }
    const target: TaskTarget = kind === 'vessel' ? vessel : { kind, id: ids[kind] }
    const id = oneOff('Work', { target })
    expect(task(id).target).toEqual(target)
  })

  it.each(['component', 'system', 'location', 'vessel'] as const)('D09: generates work with its %s target', (kind) => {
    const ids = { component: unit('Port Engine'), system, location: room }
    const target: TaskTarget = kind === 'vessel' ? vessel : { kind, id: ids[kind] }
    const id = recurring({ target, calendar: { kind: 'fixedAnnual', firstDate: '2027-01-15' } })
    s.enable()
    expect(onlyTask(id).target).toEqual(target)
  })

  it('D09: refuses an ID of another kind of record', () => {
    expect(() => oneOff('Work', { target: { kind: 'component', id: system } })).toThrow(refusal('invalidInput'))
    expect(() => oneOff('Work', { target: { kind: 'system', id: room } })).toThrow(refusal('invalidInput'))
  })

  it('D09: refuses an ID on the vessel, and a missing ID on anything else', () => {
    expect(() => oneOff('Work', { target: { kind: 'vessel', id: system } })).toThrow(refusal('invalidInput'))
    expect(() => oneOff('Work', { target: { kind: 'location' } })).toThrow(refusal('invalidInput'))
  })

  it('D09: refuses past work whose target differs from its schedule', () => {
    const { id } = oil()
    const other = unit('Starboard Engine')
    expect(() =>
      s.tasks.backfill(ann, { definitionId: id, target: component(other), completion: service(id, { date: '2026-12-01', h: 950 }) })
    ).toThrow(refusal('invalidInput'))
    expect(completed(id)).toHaveLength(1)
  })

  it('D09: inspecting a system advances none of its members', () => {
    const { id } = oil()
    const inspection = oneOff('Inspect wiring', { target: { kind: 'system', id: system } })
    completeNow(inspection)
    expect(due(id).h).toBe(1000)
    expect(completed(id)).toHaveLength(1)
  })
})

describe('multi-step jobs (D10)', () => {
  /** Port and starboard filter changes, both outstanding, under one propulsion job. */
  const filters = () => {
    const job = oneOff('Service propulsion', { target: { kind: 'system', id: system } })
    const side = (name: string) => {
      const meterId = meter(`${name} hours`)
      const id = recurring({ title: 'Change filter', target: component(unit(name)), every: 100, meterId })
      past(id, { date: '2026-06-01', h: 900 })
      read(meterId, 1000)
      return { id, meterId, task: createNext(id, { parentTaskId: job }) }
    }
    return { job, port: side('Port'), starboard: side('Starboard') }
  }

  it('D10: refuses to complete the job while a step is pending', () => {
    const { job, port } = filters()
    completeNow(port.task, port.meterId)
    expect(() => completeNow(job)).toThrow(refusal('openChildren'))
    expect(task(job)).toMatchObject({ state: 'pending', completion: null })
  })

  it('D10: refuses to cancel the job while a step is pending', () => {
    const { job } = filters()
    expect(() => s.tasks.cancel(job, revision(job), { reason: 'Sold' })).toThrow(refusal('openChildren'))
    expect(task(job).state).toBe('pending')
  })

  it('D10, D24: a step returned to the forecast still blocks the job', () => {
    const job = oneOff('Service propulsion')
    const { id, meterId } = oil({ usageLead: hours(50) })
    read(meterId, 960)
    const step = createNext(id, { parentTaskId: job })
    s.tasks.returnToForecast(step, revision(step))
    expect(() => completeNow(job)).toThrow(refusal('openChildren'))
  })

  it('D10: completing the last step leaves the job pending', () => {
    const { job, port, starboard } = filters()
    completeNow(port.task, port.meterId)
    completeNow(starboard.task, starboard.meterId)
    expect(task(job)).toMatchObject({ state: 'pending', childCount: 2, completedChildCount: 2 })
  })

  it('D10: canceling the last step leaves the job pending', () => {
    const { job, port, starboard } = filters()
    completeNow(port.task, port.meterId)
    cancel(starboard.task, 'skip')
    expect(task(job)).toMatchObject({ state: 'pending', childCount: 2, completedChildCount: 1, canceledChildCount: 1 })
  })

  it('D10: closing the job credits only the completed step, once', () => {
    const { job, port, starboard } = filters()
    completeNow(port.task, port.meterId)
    cancel(starboard.task, 'skip')
    completeNow(job)
    expect(task(job).state).toBe('completed')
    expect([completed(port.id).length, completed(starboard.id).length]).toEqual([2, 1])
    expect([due(port.id).h, due(starboard.id).h]).toEqual([1100, 1100])
  })

  it('D10: refuses new open work under a closed job', () => {
    const job = oneOff('Service propulsion')
    completeNow(job)
    expect(() => oneOff('Late step', { parentTaskId: job })).toThrow(refusal('parentClosed'))
  })

  it('D10: refuses a cycle of jobs', () => {
    const top = oneOff('Top')
    const middle = oneOff('Middle', { parentTaskId: top })
    const bottom = oneOff('Bottom', { parentTaskId: middle })
    expect(() => edit(top, { parentTaskId: bottom })).toThrow(refusal('cycle'))
    expect(task(top).parentTaskId).toBeNull()
  })

  it('D10, D62: counts 3 of 5 steps completed, then waits for explicit closure', () => {
    const job = oneOff('Annual engine service')
    const steps = ['Oil', 'Filter', 'Belt', 'Coolant', 'Anodes'].map((t) => oneOff(t, { parentTaskId: job }))
    steps.slice(0, 3).forEach((id) => completeNow(id))
    expect(task(job)).toMatchObject({ childCount: 5, completedChildCount: 3 })
    expect(s.db.all("SELECT id FROM tasks WHERE state = 'pending'")).toHaveLength(3)
    steps.slice(3).forEach((id) => completeNow(id))
    expect(task(job)).toMatchObject({ state: 'pending', completedChildCount: 5 })
  })
})

describe('canceling recurring work (D11)', () => {
  const dueOil = () => {
    const made = oil()
    s.enable()
    read(made.meterId, 1010)
    return { ...made, task: onlyTask(made.id).id }
  }

  it.each([
    ['a reason', { action: 'skip' as const }],
    ['a nonblank reason', { action: 'suspend' as const, reason: '  ' }],
    ['a choice', { reason: 'Laid up' }]
  ])('D11: refuses a cancellation without %s', (_, input) => {
    const { task: id } = dueOil()
    expect(() => s.tasks.cancel(id, revision(id), input)).toThrow(refusal('invalidInput'))
    expect(task(id).state).toBe('pending')
  })

  it('D11: skip advances one interval from the due point', () => {
    const { id, task: skipped } = dueOil()
    cancel(skipped, 'skip', 'Laid up')
    expect(due(id).h).toBe(1100)
    expect(s.schedules.get(id).status).toBe('active')
    expect(active(id)).toEqual([])
    expect(task(skipped).cancellation).toMatchObject({ action: 'skip', reason: 'Laid up', canceledAt: new Date(clock).toISOString() })
  })

  it('D11: retrying a skip does not skip another interval', () => {
    const { id, task: skipped } = dueOil()
    const expected = revision(skipped)
    const requestId = s.id()
    const input = { action: 'skip' as const, reason: 'Laid up' }
    const send = () => s.core.once(ann, 'cancelTask', requestId, input, () => s.tasks.cancel(skipped, expected, input))
    expect([send(), send()]).toEqual([
      { type: 'shipkeeperTasks', id: skipped, revision: revision(skipped) },
      { type: 'shipkeeperTasks', id: skipped, revision: revision(skipped) }
    ])
    expect(due(id).h).toBe(1100)
  })

  it('D11: reevaluation does not regenerate a skipped occurrence', () => {
    const { id, meterId, task: skipped } = dueOil()
    cancel(skipped, 'skip')
    read(meterId, 1020)
    s.enable()
    expect(active(id)).toEqual([])
    read(meterId, 1100)
    expect(onlyTask(id).due!.usage).toBe(hours(1100))
  })

  it('D11: suspend creates no work across a restart until resumed', () => {
    boatOnDisk()
    const { id, meterId, task: suspended } = dueOil()
    cancel(suspended, 'suspend')
    restart()
    s.enable()
    read(meterId, 1200)
    expect(active(id)).toEqual([])
    expect(s.schedules.get(id).status).toBe('suspended')
  })

  it('D11: resuming restores work due at 1,000 h and keeps the canceled record', () => {
    const { id, task: suspended } = dueOil()
    cancel(suspended, 'suspend')
    s.tasks.resume(id, s.schedules.get(id).revision)
    const restored = onlyTask(id)
    expect(restored.id).not.toBe(suspended)
    expect(restored.due!.usage).toBe(hours(1000))
    expect(task(suspended).state).toBe('canceled')
  })

  it('D11: resuming with generation off creates nothing', () => {
    const { id, meterId } = oil()
    read(meterId, 1010)
    cancel(createNext(id), 'suspend')
    s.tasks.resume(id, s.schedules.get(id).revision)
    expect(active(id)).toEqual([])
    expect(due(id).h).toBe(1000)
  })

  it('D11: resuming after an intervening service follows that service', () => {
    const { id, task: suspended } = dueOil()
    cancel(suspended, 'suspend')
    past(id, { date: '2027-01-15', h: 1010 })
    s.tasks.resume(id, s.schedules.get(id).revision)
    expect(active(id)).toEqual([])
    expect(due(id).h).toBe(1110)
  })

  it.each(['skip', 'suspend'] as const)('D11: %s is not service and keeps the prior record', (action) => {
    const { id, first, task: canceled } = dueOil()
    const before = task(first)
    cancel(canceled, action)
    expect(completed(id)).toEqual([first])
    expect(task(first)).toEqual(before)
  })
})

describe('skipping a combined occurrence (D13)', () => {
  /** Serviced at 900 h on December 1, 2025: due at 1,000 h or 2026-12-01. */
  const combined = () => {
    on('2026-09-01')
    const meterId = meter('Port hours')
    const id = recurring({ every: 100, calendar: yearly, meterId })
    past(id, { date: '2025-12-01', h: 900 })
    return { id, meterId }
  }

  it('D13: at 1,000 h in October, advances usage only', () => {
    const { id, meterId } = combined()
    on('2026-10-10')
    s.enable()
    read(meterId, 1000)
    cancel(onlyTask(id).id, 'skip')
    expect(due(id)).toEqual({ h: 1100, date: '2026-12-01' })
  })

  it('D13: at 950 h on December 1, advances the date only', () => {
    const { id, meterId } = combined()
    read(meterId, 950)
    on('2026-12-01')
    s.enable()
    cancel(onlyTask(id).id, 'skip')
    expect(due(id)).toEqual({ h: 1000, date: '2027-12-01' })
  })

  it('D13: at 1,210 h on December 1, advances both once and reports still due', () => {
    const { id, meterId } = combined()
    read(meterId, 1210)
    on('2026-12-01')
    s.enable()
    cancel(onlyTask(id).id, 'skip')
    expect(due(id)).toEqual({ h: 1100, date: '2027-12-01' })
    expect(s.schedules.forecast(id)).toMatchObject({ usageStatus: 'overdue', dateStatus: 'upcoming' })
    expect(onlyTask(id).due).toMatchObject({ usage: hours(1100), date: '2027-12-01' })
  })

  it('D13: keeps the due points before and after the skip', () => {
    const { id, meterId } = combined()
    read(meterId, 1210)
    on('2026-12-01')
    s.enable()
    const skipped = onlyTask(id).id
    cancel(skipped, 'skip')
    expect(task(skipped).cancellation).toMatchObject({
      before: { usage: hours(1000), date: '2026-12-01' },
      after: { usage: hours(1100), date: '2027-12-01' }
    })
  })

  it('D13: keeps a usage threshold whose status is unknown', () => {
    const { id } = combined()
    on('2026-12-01')
    s.enable()
    expect(s.schedules.forecast(id).usageStatus).toBe('unknown')
    cancel(onlyTask(id).id, 'skip')
    expect(due(id)).toEqual({ h: 1000, date: '2027-12-01' })
  })

  it('D13: refuses a skip when neither threshold has been reached', () => {
    const { id, meterId } = combined()
    read(meterId, 950)
    const early = createNext(id)
    expect(() => cancel(early, 'skip')).toThrow(refusal('notDue'))
    expect(due(id)).toEqual({ h: 1000, date: '2026-12-01' })
  })

  it('D12, D13: service after a skip resets both intervals', () => {
    const { id, meterId } = combined()
    read(meterId, 1210)
    on('2026-12-01')
    s.enable()
    cancel(onlyTask(id).id, 'skip')
    completeNow(onlyTask(id).id, meterId)
    expect(due(id)).toEqual({ h: 1310, date: '2027-12-01' })
  })

  it('D12, D13: service at 1,000 h just after a skip to 1,100 h is next due at 1,100 h', () => {
    const { id, meterId } = oil()
    read(meterId, 1000)
    cancel(createNext(id), 'skip')
    completeNow(createNext(id), meterId)
    expect(due(id).h).toBe(1100)
  })
})

describe('initial baseline (D14)', () => {
  const generator = () => {
    const meterId = meter('Generator hours')
    const id = recurring({ every: 100, meterId })
    read(meterId, 1500)
    return { id, meterId }
  }
  const decide = (id: string, input: Parameters<Services['schedules']['setBaseline']>[2]) =>
    s.schedules.setBaseline(id, s.schedules.get(id).revision, input)

  it.each([
    { choice: 'dueNow' as const },
    { choice: 'baseline' as const, cumulativeReading: hours(1500) },
    { choice: 'unresolved' as const }
  ])('D14: $choice creates no task and no completion while generation is off', (input) => {
    const { id } = generator()
    decide(id, input)
    expect(s.db.all('SELECT id FROM tasks')).toEqual([])
  })

  it('D14: due now produces one pending task on enablement', () => {
    const { id } = generator()
    decide(id, { choice: 'dueNow' })
    s.enable()
    s.enable()
    expect(onlyTask(id).state).toBe('pending')
    expect(completed()).toEqual([])
  })

  it('D14: due now needs no working meter', () => {
    const id = recurring({ every: 100 })
    decide(id, { choice: 'dueNow' })
    s.enable()
    expect(active(id)).toHaveLength(1)
  })

  it('D14: a 1,500 h baseline forecasts 1,600 h', () => {
    const { id } = generator()
    decide(id, { choice: 'baseline', cumulativeReading: hours(1500) })
    s.enable()
    expect(due(id).h).toBe(1600)
    expect(active(id)).toEqual([])
    expect(completed()).toEqual([])
  })

  it('D14: unresolved reports missing history and generates nothing', () => {
    const { id } = generator()
    s.enable()
    expect(s.schedules.forecast(id).reasons).toContain('missingUsageBaseline')
    expect(s.schedules.evaluate(id).outcome).toBe('skipped')
    expect(active(id)).toEqual([])
  })

  it('D14: an unresolved schedule does not hold up another', () => {
    generator()
    const ready = generator().id
    decide(ready, { choice: 'dueNow' })
    s.enable()
    expect(active(ready)).toHaveLength(1)
  })

  it.each([
    [{ choice: 'dueNow' as const }, 1],
    [{ choice: 'baseline' as const, cumulativeReading: hours(1500) }, 0],
    [{ choice: 'unresolved' as const }, 0]
  ])('D14: the decision %j survives a restart', (input, tasks) => {
    boatOnDisk()
    const { id } = generator()
    decide(id, input)
    const before = s.schedules.get(id).schedule.initial
    restart()
    expect(s.schedules.get(id).schedule.initial).toEqual(before)
    expect(before.choice).toBe(input.choice)
    s.enable()
    expect(active(id)).toHaveLength(tasks)
  })

  it('D14, D36, D37: a fixed first date is enough, without inventing a completion', () => {
    const id = recurring({ title: 'Survey', calendar: { kind: 'fixedAnnual', firstDate: '2027-01-15' } })
    s.enable()
    expect(onlyTask(id).due!.date).toBe('2027-01-15')
    expect(completed()).toEqual([])
  })
})

describe('service readings and estimates (D15, D16)', () => {
  const noReading = () => {
    on('2026-10-20')
    const id = recurring({ every: 100, calendar: yearly, meterId: meter('Port hours') })
    return { id, service: past(id, { date: '2026-10-15' }) }
  }
  const correct = (id: string, change: Partial<CompletionInput>) => s.tasks.correct(ann, id, revision(id), change)

  it('D15: without a reading, forecasts the date and leaves usage unknown', () => {
    const { id, service: done } = noReading()
    expect(due(id)).toEqual({ h: null, date: '2027-10-15' })
    expect(s.schedules.forecast(id)).toMatchObject({ usageStatus: 'unknown', remainingUsage: null })
    expect(task(done).completion!.reading).toMatchObject({ quality: 'unknown', physicalReading: null })
  })

  it('D15: an estimate of 920 h gives an estimated 1,020 h threshold and an actual date', () => {
    const { id, service: done } = noReading()
    correct(done, { reading: reading(id, 920, 'estimated') })
    expect(s.schedules.forecast(id).due).toMatchObject({
      usage: hours(1020),
      usageQuality: 'estimated',
      date: '2027-10-15',
      dateQuality: 'actual'
    })
  })

  it('D15: an actual 925 h replaces the estimate on the same completion', () => {
    const { id, service: done } = noReading()
    correct(done, { reading: reading(id, 920, 'estimated') })
    correct(done, { reading: reading(id, 925) })
    expect(s.schedules.forecast(id).due).toMatchObject({ usage: hours(1025), usageQuality: 'actual' })
    expect(completed(id)).toEqual([done])
  })

  it('D15: never falls back to an older reading', () => {
    const { id } = noReading()
    past(id, { date: '2025-10-15', h: 800 })
    expect(due(id).h).toBeNull()
    expect(s.schedules.forecast(id).reasons).toContain('latestServiceHasNoReading')
  })

  it('D12, D15, D36, D42: an undated service with a reading drives usage alone', () => {
    const meterId = meter('Port hours')
    const id = recurring({ every: 100, calendar: yearly, meterId })
    const done = past(id, { h: 920 })
    expect(due(id)).toEqual({ h: 1020, date: null })
    expect(s.schedules.forecast(id).dateStatus).toBe('unknown')
    expect(task(done)).toMatchObject({ state: 'completed', completion: { serviceDate: null, dateQuality: 'unknown' } })
    s.enable()
    read(meterId, 1020)
    expect(active(id)).toHaveLength(1)
  })

  describe('from an estimate of 920 h', () => {
    const estimated = () => {
      const meterId = meter('Port hours')
      const id = recurring({ every: 100, meterId })
      past(id, { date: '2026-10-15', reading: reading(id, 920, 'estimated') })
      s.enable()
      return { id, meterId }
    }

    it('D16: at 1,019 h shows only the estimated forecast', () => {
      const { id, meterId } = estimated()
      read(meterId, 1019)
      expect(active(id)).toEqual([])
      expect(s.schedules.forecast(id).due).toMatchObject({ usage: hours(1020), usageQuality: 'estimated' })
    })

    it('D16: at 1,020 h generates one task that keeps the estimate label', () => {
      const { id, meterId } = estimated()
      read(meterId, 1020)
      expect(onlyTask(id).due).toMatchObject({ usage: hours(1020), usageQuality: 'estimated' })
    })

    it('D16: at 1,025 h keeps the same task and an unlabeled observed reading', () => {
      const { id, meterId } = estimated()
      read(meterId, 1020)
      const before = onlyTask(id)
      read(meterId, 1025)
      expect(onlyTask(id)).toEqual(before)
      expect(s.schedules.forecast(id)).toMatchObject({ taskId: before.id, remainingUsage: hours(-5) })
      expect(s.meters.get(meterId)).toMatchObject({ physicalReading: hours(1025), freshness: 'current' })
    })
  })
})

describe('advance planning (D23)', () => {
  it('D23: with a 20 h lead, 979 h is only a forecast', () => {
    const { id, meterId } = oil({ usageLead: hours(20) })
    s.enable()
    read(meterId, 979)
    expect(active(id)).toEqual([])
    expect(due(id).h).toBe(1000)
  })

  it('D23: with a 20 h lead, 980 h creates one task still due at 1,000 h', () => {
    const { id, meterId } = oil({ usageLead: hours(20) })
    s.enable()
    read(meterId, 980)
    expect(onlyTask(id).due!.usage).toBe(hours(1000))
    expect(s.schedules.forecast(id).usageStatus).toBe('upcoming')
  })

  it('D23: work created by hand at 950 h is unchanged at 980 h and 1,000 h', () => {
    const { id, meterId } = oil({ usageLead: hours(20) })
    s.enable()
    read(meterId, 950)
    const { created, task: made } = s.tasks.createNext(id, { assigneeId: party('Cora'), notes: 'Buy filter' })
    expect(created).toBe(true)
    const before = task(made.id!)
    expect(before).toMatchObject({ due: { usage: hours(1000) }, notes: 'Buy filter' })
    read(meterId, 980)
    expect(onlyTask(id)).toEqual(before)
    read(meterId, 1000)
    expect(onlyTask(id)).toEqual(before)
  })

  it('D23: creating again returns the pending task unchanged', () => {
    const { id } = oil()
    const first = s.tasks.createNext(id, { notes: 'Buy filter' })
    const before = task(first.task.id!)
    expect(s.tasks.createNext(id, { notes: 'Other' })).toEqual({ created: false, task: first.task })
    expect(task(first.task.id!)).toEqual(before)
  })

  it('D23: a 14-day calendar lead begins exactly 14 days before', () => {
    const id = recurring({ calendar: { kind: 'fixedAnnual', firstDate: '2027-03-15' }, calendarLeadDays: 14 })
    on('2027-02-28')
    s.enable()
    expect(active(id)).toEqual([])
    on('2027-03-01')
    s.schedules.evaluate(id)
    expect(onlyTask(id).due!.date).toBe('2027-03-15')
  })

  it('D23: each lead applies to its own threshold', () => {
    const meterId = meter('Port hours')
    const id = recurring({ every: 100, calendar: yearly, meterId, calendarLeadDays: 30 })
    past(id, { date: '2026-03-01', h: 900 })
    s.enable()
    read(meterId, 999)
    expect(active(id)).toEqual([])
    on('2027-01-30')
    s.schedules.evaluate(id)
    expect(active(id)).toHaveLength(1)
  })

  it('D21, D23: a stale reading inside the lead window creates nothing', () => {
    const { id, meterId } = oil({ usageLead: hours(20) })
    s.meters.put(meterId, { revision: s.meters.get(meterId).revision, maxAgeSeconds: 7 * 86_400 })
    read(meterId, 985)
    on('2027-02-05')
    s.enable()
    expect(active(id)).toEqual([])
    expect(s.schedules.forecast(id)).toMatchObject({ usageStatus: 'stale', status: 'uncertain', remainingUsage: hours(15) })
  })

  it('D23: refuses early creation without a usable baseline', () => {
    const id = recurring({ every: 100, meterId: meter('Port hours') })
    expect(() => s.tasks.createNext(id)).toThrow(refusal('noBaseline'))
  })

  it('D23: refuses early creation on a suspended schedule', () => {
    const { id } = oil()
    s.tasks.suspend(id, s.schedules.get(id).revision)
    expect(() => s.tasks.createNext(id)).toThrow(refusal('notActive'))
  })
})

describe('return to forecast (D24)', () => {
  /** Due at 1,000 h with a 20 h lead, created at 985 h, assigned and returned. */
  const returned = () => {
    const { id, meterId } = oil({ usageLead: hours(20) })
    s.enable()
    read(meterId, 985)
    const { id: taskId } = onlyTask(id)
    const assigneeId = party('Cora')
    edit(taskId, { assigneeId, notes: 'Buy filter' })
    s.tasks.returnToForecast(taskId, revision(taskId))
    return { id, meterId, taskId, assigneeId }
  }

  it('D24: stays off the active list at 990 h after a restart', () => {
    boatOnDisk()
    const { id, meterId, taskId } = returned()
    restart()
    s.enable()
    read(meterId, 990)
    expect(active(id)).toEqual([])
    expect(task(taskId).state).toBe('returned')
    expect(s.schedules.forecast(id)).toMatchObject({ taskId, due: { usage: hours(1000) } })
  })

  it('D24: reactivates the same task at 1,000 h with its notes and assignee', () => {
    const { id, meterId, taskId, assigneeId } = returned()
    read(meterId, 1000)
    expect(onlyTask(id)).toMatchObject({ id: taskId, notes: 'Buy filter', assigneeId, due: { usage: hours(1000) } })
  })

  it('D24: refuses another return at 1,000 h', () => {
    const { meterId, taskId } = returned()
    read(meterId, 1000)
    expect(() => s.tasks.returnToForecast(taskId, revision(taskId))).toThrow(refusal('alreadyDue'))
    expect(task(taskId).state).toBe('pending')
  })

  it('D24: refuses a return once the date is reached, whatever the meter says', () => {
    const meterId = meter('Port hours')
    const id = recurring({ every: 100, calendar: yearly, meterId })
    past(id, { date: '2026-01-15', h: 900 })
    read(meterId, 910)
    s.enable()
    const { id: taskId } = onlyTask(id)
    expect(() => s.tasks.returnToForecast(taskId, revision(taskId))).toThrow(refusal('alreadyDue'))
  })

  it('D24: creating by hand before then restores the same task', () => {
    const { id, taskId } = returned()
    expect(s.tasks.createNext(id)).toMatchObject({ created: false, task: { id: taskId } })
    expect(onlyTask(id)).toMatchObject({ id: taskId, notes: 'Buy filter' })
  })

  it('D24: records no completion, cancellation or skip', () => {
    const { id, taskId } = returned()
    expect(task(taskId)).toMatchObject({ completion: null, cancellation: null })
    expect(due(id).h).toBe(1000)
  })

  it('D24: the next cycle uses its normal lead', () => {
    const { id, meterId, taskId } = returned()
    read(meterId, 1000)
    completeNow(taskId, meterId)
    read(meterId, 1079)
    expect(active(id)).toEqual([])
    read(meterId, 1080)
    expect(onlyTask(id).due!.usage).toBe(hours(1100))
  })

  it('D24: one-off work cannot return to a forecast', () => {
    const id = oneOff('Polish stanchions')
    expect(() => s.tasks.returnToForecast(id, 1)).toThrow(refusal('notReturnable'))
  })
})

describe('late evidence (D25)', () => {
  /** Pending work due at 1,000 h, then an invoice for service at 975 h. */
  const lateInvoice = () => {
    const made = oil()
    s.enable()
    read(made.meterId, 1000)
    const taskId = onlyTask(made.id).id
    const assigneeId = party('Cora')
    edit(taskId, { assigneeId, notes: 'Buy filter' })
    const document = invoice()
    const result = s.tasks.backfill(ann, {
      definitionId: made.id,
      completion: service(made.id, { date: '2026-12-20', h: 975, documentIds: [document] })
    })
    return { ...made, taskId, assigneeId, document, result }
  }
  /** Resolves and then repeats the request, as after a lost response. */
  const resolveTwice = (definitionId: string, resolution: Resolution) => {
    const { revision: expected, schedule } = s.schedules.get(definitionId)
    const input = { resolution, taskRevision: revision(schedule.conflict!.taskId), reason: 'Done in December' }
    const requestId = s.id()
    const send = () =>
      s.core.once(ann, 'resolveConflict', requestId, input, () => s.tasks.resolveConflict(definitionId, expected, input))
    const first = send()
    expect(send()).toEqual(first)
    return first
  }
  const at975 = (id: string) => completed(id).filter((t) => task(t).completion!.reading!.cumulativeReading === hours(975))

  it('D25: proposes 1,075 h without changing the pending task', () => {
    const { id, taskId, assigneeId, result } = lateInvoice()
    expect(result).toMatchObject({ outcome: 'reviewRequired', taskId })
    expect(s.schedules.get(id).schedule.conflict).toMatchObject({
      taskId,
      cause: 'backfill',
      currentDue: { usage: hours(1000) },
      proposedDue: { usage: hours(1075) }
    })
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1000) }, assigneeId, notes: 'Buy filter' })
  })

  it('D25: credits no service until the review is settled', () => {
    const { id, first } = lateInvoice()
    expect(completed(id)).toEqual([first])
  })

  it('D25: reschedule moves the same task to 1,075 h and keeps the service separately', () => {
    const { id, taskId, assigneeId, document } = lateInvoice()
    const { serviceTaskId } = resolveTwice(id, 'reschedule')
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1075) }, assigneeId, notes: 'Buy filter' })
    expect(at975(id)).toEqual([serviceTaskId])
    expect(serviceTaskId).not.toBe(taskId)
    expect(task(serviceTaskId!).documentIds).toEqual([document])
    expect(due(id).h).toBe(1075)
  })

  it('D25: cancel obsolete keeps the service and cancels the task with the reason', () => {
    const { id, taskId, document } = lateInvoice()
    const { serviceTaskId } = resolveTwice(id, 'cancelObsolete')
    expect(task(taskId)).toMatchObject({ state: 'canceled', cancellation: { reason: 'Done in December', action: 'obsolete' } })
    expect(at975(id)).toEqual([serviceTaskId])
    expect(task(serviceTaskId!).documentIds).toEqual([document])
    expect(due(id).h).toBe(1075)
    expect(s.schedules.get(id).status).toBe('active')
  })

  it('D25: after cancel obsolete, generation resumes at 1,075 h', () => {
    const { id, meterId } = lateInvoice()
    resolveTwice(id, 'cancelObsolete')
    read(meterId, 1074)
    expect(active(id)).toEqual([])
    read(meterId, 1075)
    expect(onlyTask(id).due!.usage).toBe(hours(1075))
  })

  it('D25: complete existing finishes the original task with the documented service', () => {
    const { id, taskId, first, document, assigneeId } = lateInvoice()
    resolveTwice(id, 'completeExisting')
    expect(task(taskId)).toMatchObject({
      state: 'completed',
      assigneeId,
      documentIds: [document],
      completion: { serviceDate: '2026-12-20', reading: { cumulativeReading: hours(975) }, recorderId: 'ann' }
    })
    expect(completed(id).sort()).toEqual([first, taskId].sort())
    expect(due(id).h).toBe(1075)
  })

  it.each(['reschedule', 'cancelObsolete', 'completeExisting'] as const)('D25: %s closes the review', (resolution) => {
    const { id } = lateInvoice()
    resolveTwice(id, resolution)
    expect(s.schedules.get(id).schedule.conflict).toBeNull()
  })

  it('D25: older history that leaves the baseline alone needs no review', () => {
    const { id, meterId } = oil()
    s.enable()
    read(meterId, 1000)
    const before = onlyTask(id)
    past(id, { date: '2026-01-01', h: 800 })
    expect(s.schedules.get(id).schedule.conflict).toBeNull()
    expect(onlyTask(id)).toEqual(before)
  })

  it('D25: pauses this schedule while others carry on', () => {
    const { id, meterId, taskId } = lateInvoice()
    const other = recurring({ title: 'Check belt', every: 50, meterId })
    past(other, { date: '2026-12-01', h: 960 })
    read(meterId, 1080)
    expect(s.schedules.evaluate(id).outcome).toBe('skipped')
    expect(task(taskId).due!.usage).toBe(hours(1000))
    expect(onlyTask(other).due!.usage).toBe(hours(1010))
  })

  it('D23, D25: refuses early creation while a review is open', () => {
    const { id } = lateInvoice()
    expect(() => s.tasks.createNext(id)).toThrow(refusal('conflictUnresolved'))
  })
})

describe('corrections (D26)', () => {
  const at920 = () => {
    const { meterId, id, first } = oil({}, 920)
    return { meterId, id, done: first }
  }
  const to925 = (id: string, done: string, change: Partial<CompletionInput> = {}) =>
    s.tasks.correct(bob, done, revision(done), { reading: reading(id, 925), ...change })
  const resolve = (id: string, resolution: Resolution, reason?: string) => {
    const { revision: expected, schedule } = s.schedules.get(id)
    const input = { resolution, taskRevision: revision(schedule.conflict!.taskId), ...(reason ? { reason } : {}) }
    const requestId = s.id()
    const send = () => s.core.once(ann, 'resolveConflict', requestId, input, () => s.tasks.resolveConflict(id, expected, input))
    send()
    return send()
  }

  it('D26: overwrites the reading and performer on the same service', () => {
    const { id, done } = at920()
    const yard = party('North Yard', 'organization')
    to925(id, done, { performerId: yard })
    expect(completed(id)).toEqual([done])
    expect(task(done).completion).toMatchObject({ performerId: yard, reading: { cumulativeReading: hours(925) } })
    expect(due(id).h).toBe(1025)
  })

  it('D26: keeps the original recorder and recording time', () => {
    const { id, done } = at920()
    const { recordedAt } = task(done).completion!
    on('2027-01-20')
    to925(id, done)
    expect(task(done).completion).toMatchObject({ recordedAt, recorderId: 'ann' })
  })

  it('D26: keeps details the correction leaves out', () => {
    const { id, done } = at920()
    s.tasks.correct(ann, done, revision(done), { notes: 'Used 15W-40', cost: '250.00', currency: 'USD' })
    to925(id, done)
    expect(task(done).completion).toMatchObject({ notes: 'Used 15W-40', cost: '250.00', serviceDate: '2026-06-01' })
  })

  it('D25, D26: flags work already pending at 1,020 h', () => {
    const { id, meterId, done } = at920()
    s.enable()
    read(meterId, 1020)
    const pending = onlyTask(id)
    to925(id, done)
    expect(s.schedules.get(id).schedule.conflict).toMatchObject({
      taskId: pending.id,
      cause: 'correction',
      serviceTaskId: done,
      currentDue: { usage: hours(1020) },
      proposedDue: { usage: hours(1025) }
    })
    expect(onlyTask(id).due!.usage).toBe(hours(1020))
  })

  it('D25, D26: rescheduling keeps one corrected service', () => {
    const { id, meterId, done } = at920()
    s.enable()
    read(meterId, 1020)
    const pending = onlyTask(id).id
    to925(id, done)
    resolve(id, 'reschedule')
    expect(onlyTask(id)).toMatchObject({ id: pending, due: { usage: hours(1025) } })
    expect(completed(id)).toEqual([done])
  })

  it('D25, D26: canceling the obsolete successor earns no second credit, even on retry', () => {
    const { id, meterId, done } = at920()
    s.enable()
    read(meterId, 1020)
    const pending = onlyTask(id).id
    to925(id, done)
    resolve(id, 'cancelObsolete', 'Reading was wrong')
    expect(task(pending)).toMatchObject({ state: 'canceled', cancellation: { reason: 'Reading was wrong' } })
    expect(completed(id)).toEqual([done])
    expect(due(id).h).toBe(1025)
  })

  it('D25, D26: a corrected service cannot also complete the pending task', () => {
    const { id, meterId, done } = at920()
    s.enable()
    read(meterId, 1020)
    to925(id, done)
    expect(() => resolve(id, 'completeExisting')).toThrow(refusal('invalidInput'))
    expect(completed(id)).toEqual([done])
    expect(active(id)).toHaveLength(1)
  })

  it('D26: a corrected date can change which service is latest', () => {
    const id = recurring({ calendar: { kind: 'elapsed', interval: 6, unit: 'month' } })
    past(id, { date: '2026-10-01' })
    const mistyped = past(id, { date: '2026-12-01' })
    expect(due(id).date).toBe('2027-06-01')
    s.tasks.correct(ann, mistyped, 1, { serviceDate: '2025-12-01' })
    expect(due(id).date).toBe('2027-04-01')
  })
})

describe('undo and follow-up (D27)', () => {
  /** Service at 900 h, then work due at 1,000 h completed by accident. */
  const accident = (more: Partial<CompletionInput> = {}) => {
    const made = oil()
    s.enable()
    read(made.meterId, 1000)
    const taskId = onlyTask(made.id).id
    const assigneeId = party('Cora')
    edit(taskId, { assigneeId, notes: 'Buy filter' })
    s.tasks.complete(ann, taskId, revision(taskId), {
      serviceDate: today(),
      dateQuality: 'actual',
      observationId: s.meters.get(made.meterId).currentObservationId,
      ...more
    })
    return { ...made, taskId, assigneeId }
  }
  const undo = (id: string, input = {}) => s.tasks.undo(id, revision(id), input)

  it('D27: undo restores the same task due at 1,000 h', () => {
    const { id, taskId, first } = accident()
    expect(due(id).h).toBe(1100)
    undo(taskId)
    expect(onlyTask(id)).toMatchObject({ id: taskId, completion: null, due: { usage: hours(1000) } })
    expect(completed(id)).toEqual([first])
    expect(due(id).h).toBe(1000)
  })

  it('D27: reevaluating after an undo creates no second task', () => {
    const { id, meterId, taskId } = accident()
    undo(taskId)
    s.enable()
    read(meterId, 1001)
    expect(onlyTask(id).id).toBe(taskId)
  })

  it('D27: undo keeps the assignment and general notes', () => {
    const { taskId, assigneeId } = accident({ notes: 'Done by Dan' })
    undo(taskId)
    expect(task(taskId)).toMatchObject({ title: 'Change oil', assigneeId, notes: 'Buy filter' })
  })

  it('D27: undo removes its evidence links and no one else\'s', () => {
    const document = invoice()
    const { taskId, first } = accident({ documentIds: [document] })
    s.catalog.link('task', first, document)
    undo(taskId)
    expect(task(taskId).documentIds).toEqual([])
    expect(task(first).documentIds).toEqual([document])
    expect(s.catalog.documents.get(document).title).toBe('Invoice 7')
  })

  it('D27, D28: undo clears the cost', () => {
    const { taskId } = accident({ cost: '250.00', currency: 'USD' })
    undo(taskId)
    completeNow(taskId)
    expect(task(taskId).completion).toMatchObject({ cost: null, currency: null })
  })

  it('D10, D27: undo under a closed job needs the job reopened first', () => {
    const job = oneOff('Annual service')
    const step = oneOff('Oil', { parentTaskId: job })
    completeNow(step)
    completeNow(job)
    expect(() => undo(step)).toThrow(refusal('parentClosed'))
    undo(job)
    undo(step)
    expect([task(job).state, task(step).state]).toEqual(['pending', 'pending'])
  })

  it('D27: undo waits for a decision when the next occurrence is already outstanding', () => {
    const { id, meterId, taskId } = accident()
    read(meterId, 1100)
    const successor = onlyTask(id)
    expect(() => undo(taskId)).toThrow(refusal('outstandingDuplicate'))
    expect(onlyTask(id)).toEqual(successor)
    expect(task(taskId).state).toBe('completed')
  })

  it('D27: a repair that fails again gets a linked pending follow-up', () => {
    const transmission = unit('Transmission')
    const document = invoice()
    const repair = oneOff('Fix leak', { target: component(transmission), category: 'repair' })
    s.tasks.complete(ann, repair, 1, {
      serviceDate: '2027-01-02',
      dateQuality: 'actual',
      cost: '400.00',
      currency: 'USD',
      documentIds: [document]
    })
    const before = task(repair)
    const id = s.tasks.followUp(repair, { title: 'Leaks again' }).id!
    expect(task(id)).toMatchObject({
      state: 'pending',
      followUpOfTaskId: repair,
      parentTaskId: null,
      definitionId: null,
      target: component(transmission),
      completion: null
    })
    expect(task(repair)).toEqual(before)
    expect(before).toMatchObject({ documentIds: [document], completion: { serviceDate: '2027-01-02', cost: '400.00' } })
  })

  it('D27: completing a follow-up does not satisfy the next scheduled service', () => {
    const { id, meterId, taskId } = accident()
    const followUp = s.tasks.followUp(taskId, { title: 'Drain plug weeps' }).id!
    read(meterId, 1050)
    completeNow(followUp)
    expect(due(id).h).toBe(1100)
  })

  it('D27: refuses a follow-up of work that never happened', () => {
    expect(() => s.tasks.followUp(oneOff('Fix leak'), { title: 'Again' })).toThrow(refusal('notCompleted'))
  })
})

describe('costs (D28)', () => {
  const repair = (cost: Partial<CompletionInput>) => {
    const id = oneOff('Repair')
    s.tasks.complete(ann, id, 1, { serviceDate: today(), dateQuality: 'actual', ...cost })
    return id
  }

  it('D28: one invoice on two tasks keeps each share, which sum to USD 600', () => {
    const document = invoice()
    const shares = ['250.00', '350.00']
    const ids = shares.map((cost) => repair({ cost, currency: 'USD', documentIds: [document] }))
    s.catalog.link('task', ids[0]!, invoice('Photo'))
    const { total } = s.db.get("SELECT sum(cost) AS total FROM completions WHERE currency = 'USD'")!
    expect(ids.map((id) => task(id).completion!.cost)).toEqual(shares)
    expect(total).toBe(600)
  })

  it('D28: keeps a missing cost apart from an explicit zero', () => {
    expect(task(repair({})).completion).toMatchObject({ cost: null, currency: null })
    expect(task(repair({ cost: '0', currency: 'USD' })).completion).toMatchObject({ cost: '0', currency: 'USD' })
  })

  it('D28: keeps the exact decimal amount', () => {
    expect(task(repair({ cost: '1234567890.10', currency: 'EUR' })).completion!.cost).toBe('1234567890.10')
  })

  it.each([
    ['an amount without a currency', { cost: '10.00' }],
    ['a currency without an amount', { currency: 'USD' }],
    ['a negative amount', { cost: '-1.00', currency: 'USD' }],
    ['a lowercase currency', { cost: '10.00', currency: 'usd' }]
  ])('D28: refuses %s', (_, cost) => {
    expect(() => repair(cost)).toThrow(refusal('invalidInput'))
    expect(completed()).toEqual([])
  })

  it('D28: does not roll step costs into the job', () => {
    const job = oneOff('Annual service')
    const step = oneOff('Oil', { parentTaskId: job })
    s.tasks.complete(ann, step, 1, { serviceDate: today(), dateQuality: 'actual', cost: '80.00', currency: 'USD' })
    completeNow(job)
    expect(task(job).completion!.cost).toBeNull()
  })
})

describe('calendar recurrence (D37, D38)', () => {
  it.each(['2027-04-20', '2027-05-12'])('D37: annual May 1 work completed %s is next due May 1 of 2028', (day) => {
    const id = recurring({ title: 'Registration', calendar: { kind: 'fixedAnnual', firstDate: '2027-05-01' } })
    on(day)
    completeNow(createNext(id))
    expect(due(id).date).toBe('2028-05-01')
  })

  it.each([
    ['2027-04-20', '2028-04-20'],
    ['2027-05-12', '2028-05-12']
  ])('D37: an elapsed year from %s ends %s', (day, next) => {
    const id = recurring({ calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })
    on('2026-06-01')
    past(id, { date: '2026-05-01' })
    on(day)
    completeNow(createNext(id))
    expect(due(id).date).toBe(next)
  })

  it('D37: a rule on January 31 falls on February 28 and then March 31', () => {
    const id = recurring({ calendar: { kind: 'fixedMonthly', firstDate: '2027-01-31' } })
    const seen = [due(id).date]
    for (const day of ['2027-01-31', '2027-02-28', '2027-03-31']) {
      on(day)
      completeNow(createNext(id))
      seen.push(due(id).date)
    }
    expect(seen).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })

  describe('monthly work from January 1, seen on April 10', () => {
    const monthly = (nightly = false) => {
      on('2027-01-01')
      const id = recurring({ calendar: { kind: 'fixedMonthly', firstDate: '2027-01-01' } })
      if (nightly) {
        s.enable()
        for (let day = Date.UTC(2027, 0, 2); day <= Date.UTC(2027, 3, 10); day += 86_400_000) {
          on(new Date(day).toISOString().slice(0, 10), '04:05:00')
          s.schedules.evaluate(id)
        }
      }
      on('2027-04-10')
      s.enable()
      return id
    }

    it.each([
      ['after downtime', false],
      ['after nightly runs', true]
    ])('D38: %s there is one task due January 1 with three more dates missed', (_, nightly) => {
      const id = monthly(nightly)
      expect(onlyTask(id).due!.date).toBe('2027-01-01')
      expect(s.schedules.forecast(id)).toMatchObject({ missedCount: 3, dateStatus: 'overdue' })
    })

    it('D38: completing April 10 records one service, keeps the count and forecasts May 1', () => {
      const id = monthly()
      const { id: taskId } = onlyTask(id)
      completeNow(taskId)
      expect(task(taskId)).toMatchObject({ due: { date: '2027-01-01' }, completion: { missedCount: 3, serviceDate: '2027-04-10' } })
      expect(completed(id)).toEqual([taskId])
      expect(due(id).date).toBe('2027-05-01')
      expect(active(id)).toEqual([])
    })

    it('D38: the April 10 service entered May 12 leaves May 1 already due', () => {
      const id = monthly()
      const { id: taskId } = onlyTask(id)
      on('2027-05-12')
      s.tasks.complete(ann, taskId, revision(taskId), { serviceDate: '2027-04-10', dateQuality: 'actual' })
      expect(task(taskId).completion!.missedCount).toBe(3)
      expect(onlyTask(id).due!.date).toBe('2027-05-01')
      expect(s.schedules.forecast(id)).toMatchObject({ dateStatus: 'overdue', missedCount: 0 })
    })

    it('D11, D13, D38: skipping advances one month only', () => {
      const id = monthly()
      cancel(onlyTask(id).id, 'skip')
      expect(due(id).date).toBe('2027-02-01')
      expect(s.schedules.forecast(id).missedCount).toBe(2)
    })
  })
})

describe('classification (D39, D40)', () => {
  it('D39: raising priority leaves category, severity and due point alone', () => {
    const id = oneOff('Transmission leak', {
      category: 'repair',
      severity: 'major',
      priority: 'normal',
      due: { date: '2027-02-01' }
    })
    const before = task(id)
    edit(id, { priority: 'urgent' })
    expect(task(id)).toEqual({ ...before, revision: before.revision + 1, priority: 'urgent' })
  })

  it('D40: a task with only a title is unclassified, unassessed and normal', () => {
    expect(task(oneOff('Buy fenders'))).toMatchObject({ category: null, severity: null, priority: 'normal' })
  })

  it.each([{ category: 'woodwork' }, { severity: 'awful' }, { priority: 'whenever' }])('D40: refuses %j', (change) => {
    const id = oneOff('Buy fenders')
    const before = task(id)
    expect(() => edit(id, change)).toThrow()
    expect(task(id)).toEqual(before)
  })

  it('D40: generated work takes the schedule\'s values', () => {
    const id = recurring({
      calendar: { kind: 'fixedAnnual', firstDate: '2027-01-15' },
      category: 'inspection',
      severity: 'critical',
      priority: 'high'
    })
    s.enable()
    expect(onlyTask(id)).toMatchObject({ category: 'inspection', severity: 'critical', priority: 'high' })
  })
})

describe('historical dates (D42)', () => {
  const annual = () => recurring({ calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })
  const correct = (id: string, change: Partial<CompletionInput>) => s.tasks.correct(ann, id, revision(id), change)

  it('D42: an undated service is kept and infers no deadline', () => {
    const id = annual()
    const done = past(id, {})
    expect(task(done)).toMatchObject({ state: 'completed', completion: { serviceDate: null, dateQuality: 'unknown' } })
    expect(due(id).date).toBeNull()
    expect(s.schedules.forecast(id).reasons).toContain('missingCalendarBaseline')
  })

  it('D42: an estimated date of 2026-05-10 gives an estimated deadline of 2027-05-10', () => {
    const id = annual()
    correct(past(id, {}), { serviceDate: '2026-05-10', dateQuality: 'estimated' })
    expect(s.schedules.forecast(id).due).toMatchObject({ date: '2027-05-10', dateQuality: 'estimated' })
  })

  it('D42: an actual 2026-05-12 replaces the estimate on the same task', () => {
    const id = annual()
    const done = past(id, {})
    correct(done, { serviceDate: '2026-05-10', dateQuality: 'estimated' })
    correct(done, { serviceDate: '2026-05-12', dateQuality: 'actual' })
    expect(s.schedules.forecast(id).due).toMatchObject({ date: '2027-05-12', dateQuality: 'actual' })
    expect(completed(id)).toEqual([done])
  })

  it('D42: generated work keeps the estimated label on its deadline', () => {
    const id = annual()
    past(id, { serviceDate: '2026-01-10', dateQuality: 'estimated' })
    s.enable()
    expect(onlyTask(id).due).toMatchObject({ date: '2027-01-10', dateQuality: 'estimated' })
  })

  it('D42: a later undated entry does not displace a dated baseline', () => {
    const id = annual()
    past(id, { date: '2026-05-12' })
    on('2027-01-20')
    past(id, {})
    expect(due(id).date).toBe('2027-05-12')
  })

  it('D26, D42: a date added later satisfies a fixed occurrence as if it had been known at entry', () => {
    on('2026-06-01')
    const fixed = () => recurring({ calendar: { kind: 'fixedAnnual', firstDate: '2026-05-01' } })
    const known = fixed()
    past(known, { date: '2026-05-12' })
    expect(due(known).date).toBe('2027-05-01')
    const unknown = fixed()
    const done = past(unknown, {})
    expect(due(unknown).date).toBe('2026-05-01')
    correct(done, { serviceDate: '2026-05-12', dateQuality: 'actual' })
    expect(due(unknown).date).toBe('2027-05-01')
  })
})

describe('entering past work (D43)', () => {
  /** Four services from one invoice, with the last save repeated. */
  const fromInvoice = () => {
    const document = invoice()
    const engine = (name: string) => recurring({ target: component(unit(name)), every: 100, meterId: meter(`${name} hours`) })
    const enter = (definitionId: string, h: number) => past(definitionId, { date: '2026-11-02', h, documentIds: [document] })
    const ids = [enter(engine('Port'), 920), enter(engine('Starboard'), 960), enter(engine('Generator'), 720)]
    const input: BackfillInput = {
      title: 'Replace pump',
      target: component(unit('Pump')),
      completion: { serviceDate: '2026-11-02', dateQuality: 'actual', documentIds: [document] }
    }
    const requestId = s.id()
    const save = () => s.core.once(ann, 'recordService', requestId, input, () => s.tasks.backfill(ann, input))
    const first = save()
    expect(save()).toEqual(first)
    if (first.outcome !== 'recorded') throw new Error('Expected no review')
    return { document, ids: [...ids, first.task.id!] }
  }

  it('D29, D43: four services share one indexed invoice, and a retry adds no fifth', () => {
    const { document, ids } = fromInvoice()
    expect(new Set(ids).size).toBe(4)
    expect(completed().sort()).toEqual([...ids].sort())
    expect(s.catalog.documents.list()).toHaveLength(1)
    expect(ids.map((id) => task(id).documentIds)).toEqual([[document], [document], [document], [document]])
  })

  it('D29, D43: another report on the generator task leaves its service count alone', () => {
    const { ids } = fromInvoice()
    const generator = ids[2]!
    s.catalog.link('task', generator, invoice('Oil analysis'))
    expect(task(generator).documentIds).toHaveLength(2)
    expect(completed(task(generator).definitionId!)).toEqual([generator])
  })

  it('D43: completed one-off work needs no schedule', () => {
    const { ids } = fromInvoice()
    expect(task(ids[3]!)).toMatchObject({ definitionId: null, occurrenceId: null, state: 'completed' })
  })

  it('D36, D43: past work can be entered with generation off and creates nothing pending', () => {
    fromInvoice()
    expect(s.db.all("SELECT id FROM tasks WHERE state <> 'completed'")).toEqual([])
  })

  describe('seven generator oil changes entered out of order, the latest at 720 h', () => {
    const generator = () => {
      const meterId = meter('Generator hours')
      const id = recurring({ every: 100, meterId })
      for (const n of [4, 7, 1, 6, 2, 5, 3]) past(id, { date: `2026-0${n}-01`, h: 20 + n * 100 })
      return { id, meterId }
    }

    it('D22, D43: at 805 h shows 15 h remaining', () => {
      const { id, meterId } = generator()
      read(meterId, 805)
      expect(completed(id)).toHaveLength(7)
      expect(s.schedules.forecast(id)).toMatchObject({ due: { usage: hours(820) }, remainingUsage: hours(15) })
    })

    it('D22, D43: evaluating at 820 h and 835 h leaves one job due at 820 h', () => {
      const { id, meterId } = generator()
      s.enable()
      read(meterId, 820)
      const first = onlyTask(id)
      read(meterId, 835)
      expect(onlyTask(id)).toEqual(first)
      expect(first.due!.usage).toBe(hours(820))
    })

    it('D22, D43: completing at 835 h advances to 935 h', () => {
      const { id, meterId } = generator()
      s.enable()
      read(meterId, 835)
      completeNow(onlyTask(id).id, meterId)
      expect(due(id).h).toBe(935)
    })
  })
})

describe('completing outstanding work (D64, D65)', () => {
  const ready = (h: number, meterInput: Partial<MeterInput> = {}) => {
    const engine = unit('Port Engine')
    const meterId = meter('Port hours', meterInput)
    const id = recurring({ target: component(engine), every: 100, meterId })
    past(id, { date: '2026-06-01', h: 800 })
    later()
    if (meterInput.sourceMode === 'signalk') s.meters.observeSignalK(meterId, hours(h), clock)
    else s.meters.observeManually(ann, meterId, { physicalReading: hours(h), observedAt: clock })
    s.enable()
    return { id, meterId, taskId: onlyTask(id).id }
  }
  const withReading = (id: string, h: number, more: Partial<CompletionInput> = {}): CompletionInput => ({
    serviceDate: today(),
    dateQuality: 'actual',
    reading: { ...reading(id, h), observedAt: clock },
    ...more
  })

  it('D64: confirming the defaults records one service at 920 h and forecasts 1,020 h', () => {
    const { id, meterId, taskId } = ready(920)
    expect(task(taskId).due!.usage).toBe(hours(900))
    completeNow(taskId, meterId)
    expect(task(taskId)).toMatchObject({
      state: 'completed',
      completion: {
        serviceDate: '2027-01-15',
        reading: { physicalReading: hours(920), quality: 'actual' },
        performerId: null,
        cost: null,
        notes: null
      }
    })
    expect(completed(id)).toHaveLength(2)
    expect(due(id).h).toBe(1020)
  })

  it('D64: confirming the defaults writes no meter observation', () => {
    const { meterId, taskId } = ready(920)
    const before = s.meters.get(meterId)
    later(30)
    completeNow(taskId, meterId)
    expect(s.meters.get(meterId)).toEqual(before)
    expect(observationCount(meterId)).toBe(1)
  })

  it('D65: a checked update records one observation at 935 h, even after a retry', () => {
    const { id, meterId, taskId } = ready(920)
    later(30)
    const input = withReading(id, 935, { updateCurrentMeter: true })
    const expected = revision(taskId)
    const requestId = s.id()
    const send = () =>
      s.core.once(ann, 'completeTask', requestId, input, () => s.tasks.complete(ann, taskId, expected, input))
    expect(send()).toEqual(send())
    expect(task(taskId).completion!.reading!.cumulativeReading).toBe(hours(935))
    expect(due(id).h).toBe(1035)
    expect(s.meters.get(meterId)).toMatchObject({ physicalReading: hours(935), source: 'manual' })
    expect(observationCount(meterId)).toBe(2)
  })

  it('D65: an unchecked update records the service and leaves the meter at 920 h', () => {
    const { id, meterId, taskId } = ready(920)
    const before = s.meters.get(meterId)
    later(30)
    s.tasks.complete(ann, taskId, revision(taskId), withReading(id, 935))
    expect(due(id).h).toBe(1035)
    expect(s.meters.get(meterId)).toEqual(before)
  })

  it('D65: an unchanged reading is not a new observation, even if an update is requested', () => {
    const { id, meterId, taskId } = ready(920)
    const before = s.meters.get(meterId)
    later(30)
    s.tasks.complete(ann, taskId, revision(taskId), withReading(id, 920, { updateCurrentMeter: true }))
    expect(s.meters.get(meterId)).toEqual(before)
    expect(observationCount(meterId)).toBe(1)
    expect(due(id).h).toBe(1020)
  })

  it.each([
    ['yesterday\'s service', { serviceDate: '2027-01-14' }],
    ['an estimated date', { dateQuality: 'estimated' as const }],
    ['an unknown date', { serviceDate: null, dateQuality: 'unknown' as const }]
  ])('D65: refuses a meter update for %s', (_, change) => {
    const { id, meterId, taskId } = ready(920)
    later(30)
    const input = withReading(id, 935, { updateCurrentMeter: true, ...change })
    expect(() => s.tasks.complete(ann, taskId, revision(taskId), input)).toThrow(refusal('invalidInput'))
    expect(task(taskId).state).toBe('pending')
    expect(observationCount(meterId)).toBe(1)
  })

  it('D65: refuses a meter update from an estimated reading', () => {
    const { id, meterId, taskId } = ready(920)
    const input = withReading(id, 935, {
      updateCurrentMeter: true,
      reading: { ...reading(id, 935, 'estimated'), observedAt: clock }
    })
    expect(() => s.tasks.complete(ann, taskId, revision(taskId), input)).toThrow(refusal('invalidInput'))
    expect(observationCount(meterId)).toBe(1)
  })

  it('D65: an older reading in the form cannot replace a newer observation', () => {
    const { id, meterId, taskId } = ready(920)
    later(30)
    const input = withReading(id, 935, { updateCurrentMeter: true })
    later(30)
    s.meters.observeManually(bob, meterId, { physicalReading: hours(940), observedAt: clock })
    s.tasks.complete(ann, taskId, revision(taskId), input)
    expect(s.meters.get(meterId).physicalReading).toBe(hours(940))
    expect(due(id).h).toBe(1035)
  })

  describe('on a read-only feed', () => {
    const feed = { sourceMode: 'signalk', path: 'propulsion.port.runTime', maxAgeSeconds: 86_400 } as const

    it.each([
      ['current', 30],
      ['stale', 3 * 1440]
    ])('D19, D65: refuses a meter update while the feed is %s, completing nothing', (freshness, minutes) => {
      const { id, meterId, taskId } = ready(920, feed)
      later(minutes)
      const before = s.meters.get(meterId)
      expect(before.freshness).toBe(freshness)
      const input = withReading(id, 935, { updateCurrentMeter: true })
      expect(() => s.tasks.complete(ann, taskId, revision(taskId), input)).toThrow(refusal('readOnlyMeter'))
      expect(task(taskId)).toMatchObject({ state: 'pending', completion: null })
      expect(s.meters.get(meterId)).toEqual(before)
    })

    it('D19, D65: accepts historical evidence and leaves the feed unchanged', () => {
      const { id, meterId, taskId } = ready(920, feed)
      const before = s.meters.get(meterId)
      s.tasks.complete(ann, taskId, revision(taskId), {
        serviceDate: '2027-01-10',
        dateQuality: 'actual',
        reading: reading(id, 910)
      })
      expect(due(id).h).toBe(1010)
      expect(s.meters.get(meterId)).toEqual(before)
    })
  })

  it('D65, D68: the server date decides what today is', () => {
    s.close()
    boat({ timeZone: 'UTC' })
    on('2027-01-01')
    const meterId = meter('Port hours')
    const id = recurring({ every: 100, calendar: yearly, meterId })
    past(id, { date: '2026-01-02', h: 900 })
    read(meterId, 950)
    on('2027-01-02', '00:30:00')
    s.enable()
    const { id: taskId } = onlyTask(id)
    expect(today()).toBe('2027-01-02')
    expect(s.schedules.forecast(id).dateStatus).toBe('due')
    const input = withReading(id, 955, { serviceDate: '2027-01-01', updateCurrentMeter: true })
    expect(() => s.tasks.complete(ann, taskId, revision(taskId), input)).toThrow(refusal('invalidInput'))
    expect(s.meters.get(meterId).physicalReading).toBe(hours(950))
  })
})

describe('physical readings and thresholds (D66, D67)', () => {
  /** A counter replaced at 2,450 h by one starting at zero, read at 150 h since. */
  const replacedMeter = () => {
    const meterId = meter('Port hours')
    read(meterId, 2450)
    const id = recurring({ every: 100, meterId })
    on('2027-01-16')
    s.meters.confirmReset(ann, meterId, {
      expectedRevision: s.meters.get(meterId).revision,
      kind: 'replacement',
      effectiveAt: clock,
      reason: 'New gauge',
      finalCumulative: hours(2450),
      initialPhysical: 0
    })
    past(id, { date: '2026-06-01', h: 2400 })
    on('2027-01-20')
    read(meterId, 150)
    return { id, meterId }
  }

  it('D65, D66: completing with the prefill uses 150 h physical and 2,600 h cumulative', () => {
    const { id, meterId } = replacedMeter()
    expect(s.meters.get(meterId)).toMatchObject({ physicalReading: hours(150), cumulativeReading: hours(2600) })
    s.enable()
    const { id: taskId } = onlyTask(id)
    const observations = observationCount(meterId)
    completeNow(taskId, meterId)
    expect(task(taskId).completion!.reading).toMatchObject({
      physicalReading: hours(150),
      offset: hours(2450),
      cumulativeReading: hours(2600)
    })
    expect(due(id).h).toBe(2700)
    expect(observationCount(meterId)).toBe(observations)
  })

  it('D65, D66: a typed 155 h applies the offset once to both the meter and the service', () => {
    const { id, meterId } = replacedMeter()
    s.enable()
    const { id: taskId, revision: expected } = onlyTask(id)
    later()
    const input: CompletionInput = {
      serviceDate: today(),
      dateQuality: 'actual',
      reading: { ...reading(id, 155), observedAt: clock },
      updateCurrentMeter: true
    }
    const requestId = s.id()
    const send = () => s.core.once(ann, 'completeTask', requestId, input, () => s.tasks.complete(ann, taskId, expected, input))
    send()
    send()
    expect(s.meters.get(meterId).cumulativeReading).toBe(hours(2605))
    expect(due(id).h).toBe(2705)
  })

  it('D66: service before the replacement keeps its own zero offset and the live meter', () => {
    const { id, meterId } = replacedMeter()
    expect(task(completed(id)[0]!).completion!.reading).toMatchObject({ offset: 0, cumulativeReading: hours(2400) })
    expect(due(id).h).toBe(2500)
    expect(s.meters.get(meterId).physicalReading).toBe(hours(150))
  })

  it.each([
    ['on the day of the change', '2027-01-16'],
    ['without a date', undefined]
  ])('D66: refuses to guess which counter was read %s', (_, date) => {
    const { id } = replacedMeter()
    expect(() => s.tasks.backfill(ann, { definitionId: id, completion: service(id, { ...(date ? { date } : {}), h: 20 }) })).toThrow(
      refusal('ambiguousMeterPeriod')
    )
    expect(completed(id)).toHaveLength(1)
  })

  /** At 150 h physical with a 2,450 h offset, due at 2,700 h cumulative. */
  const calibrated = (physical = 150) => {
    const meterId = meter('Port hours')
    const id = recurring({ every: 100, meterId })
    read(meterId, physical)
    offset(meterId, 2450)
    s.schedules.setBaseline(id, s.schedules.get(id).revision, { choice: 'baseline', cumulativeReading: hours(2600) })
    return { id, meterId }
  }
  const offset = (meterId: string, h: number) => {
    later()
    s.meters.adjustOffset(ann, meterId, {
      expectedRevision: s.meters.get(meterId).revision,
      offset: hours(h),
      reason: 'Calibrated'
    })
  }

  it('D20, D67: shows 250 h physical, 2,700 h cumulative and 100 h remaining', () => {
    const { id } = calibrated()
    expect(s.schedules.forecast(id)).toMatchObject({
      physicalDue: hours(250),
      due: { usage: hours(2700) },
      remainingUsage: hours(100)
    })
  })

  it('D20, D67: a 2,440 h offset moves them to 260 h and 110 h, not the threshold or the reading', () => {
    const { id, meterId } = calibrated()
    const { observedAt } = s.meters.get(meterId)
    offset(meterId, 2440)
    expect(s.schedules.forecast(id)).toMatchObject({
      physicalDue: hours(260),
      due: { usage: hours(2700) },
      remainingUsage: hours(110)
    })
    expect(s.meters.get(meterId)).toMatchObject({ physicalReading: hours(150), observedAt })
  })

  it.each([
    [250, 'due', 0],
    [255, 'overdue', -5]
  ])('D67: at %i h physical the work is %s', (physical, usageStatus, remaining) => {
    const { id } = calibrated(physical)
    expect(s.schedules.forecast(id)).toMatchObject({ usageStatus, remainingUsage: hours(remaining), physicalDue: hours(250) })
  })

  it('D67: shows no physical reading for a threshold from before this counter', () => {
    const { id, meterId } = replacedMeter()
    const old = recurring({ every: 40, meterId })
    s.schedules.setBaseline(old, 1, { choice: 'baseline', cumulativeReading: hours(2400) })
    expect(s.schedules.forecast(old)).toMatchObject({
      due: { usage: hours(2440) },
      physicalDue: null,
      remainingUsage: hours(-160)
    })
    expect(s.schedules.forecast(id).physicalDue).toBe(hours(50))
  })

  it('D67: with no reading, shows a known threshold and unknown remaining usage', () => {
    const id = recurring({ every: 100, meterId: meter('Port hours') })
    past(id, { date: '2026-06-01', h: 900 })
    expect(s.schedules.forecast(id)).toMatchObject({ due: { usage: hours(1000) }, remainingUsage: null, usageStatus: 'unknown' })
  })
})

describe('deleting mistaken entries (D81)', () => {
  const remove = (id: string) => s.tasks.deleteEntry(id, revision(id))

  it('D81: deleting a duplicate leaves one service, its invoice and its forecast', () => {
    const { id, first } = oil()
    const document = invoice()
    s.catalog.link('task', first, document)
    const duplicate = past(id, { date: '2026-06-01', h: 900, documentIds: [document] })
    remove(duplicate)
    expect(completed(id)).toEqual([first])
    expect(task(first).documentIds).toEqual([document])
    expect(s.catalog.documents.get(document).title).toBe('Invoice 7')
    expect(due(id).h).toBe(1000)
  })

  it('D81: deleting the latest entry goes back to the one before it', () => {
    const { id } = oil()
    const mistake = past(id, { date: '2026-12-01', h: 980 })
    expect(due(id).h).toBe(1080)
    remove(mistake)
    expect(due(id).h).toBe(1000)
  })

  it('D81: deleting the only entry leaves the schedule unresolved', () => {
    const { id, first } = oil()
    remove(first)
    expect(due(id)).toEqual({ h: null, date: null })
    expect(s.schedules.forecast(id).reasons).toContain('missingUsageBaseline')
  })

  it('D81: refuses work that began as a pending task', () => {
    const { id, meterId } = oil()
    s.enable()
    read(meterId, 1000)
    const { id: taskId } = onlyTask(id)
    completeNow(taskId, meterId)
    const before = task(taskId)
    expect(() => remove(taskId)).toThrow(refusal('useUndo'))
    expect(task(taskId)).toEqual(before)
  })

  it('D81: refuses an entry with a follow-up', () => {
    const { first } = oil()
    s.tasks.followUp(first, { title: 'Drain plug weeps' })
    expect(() => remove(first)).toThrow(refusal('inUse'))
    expect(task(first).state).toBe('completed')
  })

  it('D81: refuses an entry that other past work belongs to', () => {
    const job = s.tasks.backfill(ann, {
      title: 'Haul out',
      target: vessel,
      completion: { serviceDate: '2026-11-01', dateQuality: 'actual' }
    })
    if (job.outcome !== 'recorded') throw new Error('Expected no review')
    s.tasks.backfill(ann, {
      title: 'Anodes',
      target: vessel,
      parentTaskId: job.task.id!,
      completion: { serviceDate: '2026-11-01', dateQuality: 'actual' }
    })
    expect(() => remove(job.task.id!)).toThrow(refusal('inUse'))
  })
})
