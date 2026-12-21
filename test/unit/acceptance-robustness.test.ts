// What must hold beyond the acceptance scenarios: restarts, lost responses,
// failures partway, stale plans, and history edited while work is outstanding.
// Every expected value is worked out from the requirements.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RetirementInput } from '../../src/service/lifecycle.js'
import type { DefinitionInput, ProcedureInput } from '../../src/service/schedules.js'
import type { CompletionInput, Resolution } from '../../src/service/tasks.js'
import { type Services, createServices, hours, unitFor } from './harness.js'

const ann = { principal: 'ann' }
const bob = { principal: 'bob' }
const vessel = { kind: 'vessel' } as const
const runtime = { kind: 'runtime' } as const
const refusal = (code: string) => expect.objectContaining({ code })

let s: Services
let clock: string
let system: string
let room: string
let dir: string | null

const on = (date: string) => {
  clock = `${date}T17:00:00Z`
  s.at(clock)
}
const later = () => {
  clock = new Date(Date.parse(clock) + 60_000).toISOString()
  s.at(clock)
}
function boat(file?: string) {
  s = createServices(file ? { file } : {})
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
  boat(join(dir, 'boat.sqlite'))
}
/** Reopens the same file. Generation stays off until `enable`, the startup catch-up. */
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
const invoice = () => {
  const id = s.id()
  s.catalog.documents.put(id, { title: 'Invoice 7', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
  return id
}
const meter = (displayName = 'Port hours') => {
  const id = s.id()
  s.meters.put(id, { componentId: unitFor(s.db, displayName), displayName, quantity: runtime, sourceMode: 'manual' })
  return id
}
const read = (meterId: string, h: number) => {
  later()
  s.meters.observeManually(ann, meterId, { physicalReading: hours(h), observedAt: clock })
}
const terms = (title: string, every: number | null, calendar: ProcedureInput['calendar'] = null): ProcedureInput => ({
  title,
  calendar,
  usage: every === null ? null : { quantity: runtime, interval: hours(every) }
})
const recurring = (procedure: ProcedureInput, more: DefinitionInput = {}) => {
  const id = s.id()
  s.schedules.put(id, { target: vessel, ownProcedure: procedure, ...more })
  return id
}
const reading = (definitionId: string, h: number, quality: 'actual' | 'estimated' = 'actual') => ({
  meterId: definition(definitionId).meterId!,
  quality,
  physicalReading: hours(h)
})
const service = (definitionId: string, date: string, h: number, more: Partial<CompletionInput> = {}): CompletionInput => ({
  serviceDate: date,
  dateQuality: 'actual',
  reading: reading(definitionId, h),
  ...more
})
const past = (definitionId: string, completion: CompletionInput) => {
  const result = s.tasks.backfill(ann, { definitionId, completion })
  if (result.outcome !== 'recorded') throw new Error('Expected no review')
  return result.task.id!
}
const oneOff = (title: string, more: object = {}) => {
  const id = s.id()
  s.tasks.put(id, { title, target: vessel, ...more })
  return id
}
const forUnit = (componentId: string) => ({ target: { kind: 'component' as const, id: componentId } })

/** A 100 h oil change last done at 900 h, so the next is due at 1,000 h. */
const oil = (more: DefinitionInput = {}) => {
  const meterId = meter()
  const id = recurring(terms('Change oil', 100), { meterId, ...more })
  return { id, meterId, first: past(id, service(id, '2026-06-01', 900)) }
}
/** The same, read at 1,000 h with generation on, so the work is pending. */
const pendingOil = (more: DefinitionInput = {}) => {
  const made = oil(more)
  s.enable()
  read(made.meterId, 1000)
  return { ...made, taskId: onlyTask(made.id).id }
}
/** Pending work due at 1,000 h, and evidence of service at 975 h waiting for review. */
const underReview = () => {
  const made = pendingOil()
  const document = invoice()
  const result = s.tasks.backfill(ann, {
    definitionId: made.id,
    completion: service(made.id, '2026-12-20', 975, { documentIds: [document] })
  })
  expect(result.outcome).toBe('reviewRequired')
  return { ...made, document }
}
const monthly = () => recurring(terms('Test alarms', null, { kind: 'fixedMonthly', firstDate: '2027-01-01' }))

// Queries and actions

const definition = (id: string) => s.schedules.get(id)
const task = (id: string) => s.tasks.get(id)
const revision = (id: string) => task(id).revision
const due = (definitionId: string) => {
  const { usage } = s.schedules.forecast(definitionId).due
  return usage === null ? null : usage / 3600
}
const dueDate = (definitionId: string) => s.schedules.forecast(definitionId).due.date
const active = (definitionId: string) =>
  s.db
    .all<{ id: string }>("SELECT id FROM tasks WHERE state = 'pending' AND definition_id = ?", definitionId)
    .map((r) => task(r.id))
const onlyTask = (definitionId: string) => {
  const found = active(definitionId)
  expect(found).toHaveLength(1)
  return found[0]!
}
const completed = (definitionId: string) =>
  s.db
    .all<{ id: string }>("SELECT id FROM tasks WHERE state = 'completed' AND definition_id = ?", definitionId)
    .map((r) => r.id)
const completeNow = (id: string, meterId?: string) =>
  s.tasks.complete(ann, id, revision(id), {
    serviceDate: s.core.vesselDate(),
    dateQuality: 'actual',
    observationId: meterId ? s.meters.get(meterId).currentObservationId : null
  })
const cancel = (id: string, action: 'skip' | 'suspend') => s.tasks.cancel(id, revision(id), { action, reason: 'Laid up' })
const correct = (id: string, change: Partial<CompletionInput>) => s.tasks.correct(ann, id, revision(id), change)
const review = (definitionId: string) => definition(definitionId).schedule.conflict
const resolve = (definitionId: string, resolution: Resolution) =>
  s.tasks.resolveConflict(definitionId, definition(definitionId).revision, {
    resolution,
    taskRevision: revision(review(definitionId)!.taskId),
    reason: 'Already done'
  })
const component = (id: string) => s.catalog.components.get(id)
const decisions = (
  id: string,
  children: Record<string, 'transfer' | 'retire' | 'detach'>,
  tasks: Record<string, 'cancel' | 'transfer'> = {},
  more: Partial<RetirementInput> = {}
): RetirementInput => ({
  expectedRevision: component(id).revision,
  children: Object.entries(children).map(([componentId, action]) => ({
    componentId,
    revision: component(componentId).revision,
    action
  })),
  tasks: Object.entries(tasks).map(([taskId, action]) => ({ taskId, revision: revision(taskId), action })),
  ...more
})
/** Every stored row, to prove that nothing changed. */
const stored = () =>
  s.db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .map(({ name }) => [name, s.db.all(`SELECT * FROM ${name}`)])
const unchangedBy = (work: () => void) => {
  const before = stored()
  const announced = s.changes.length
  work()
  expect(stored()).toEqual(before)
  expect(s.changes).toHaveLength(announced)
}

/** Undoes a completion, canceling the next occurrence as it is right now. */
const undoWithSuccessor = (id: string) => {
  const successor = s.schedules.outstanding(s.tasks.get(id).definitionId!)
  return s.tasks.undo(id, s.tasks.get(id).revision, {
    successor: successor ? { taskId: successor.id, revision: successor.revision } : undefined
  })
}

describe('restarts', () => {
  beforeEach(boatOnDisk)

  it('D22: pending work keeps its ID and due point', () => {
    const { id, taskId } = pendingOil()
    const before = task(taskId)
    restart()
    s.enable()
    expect(onlyTask(id)).toEqual(before)
  })

  it('D11: a suspended schedule resumes after a restart, and the restored work survives another', () => {
    const { id, taskId } = pendingOil()
    cancel(taskId, 'suspend')
    restart()
    s.enable()
    expect(active(id)).toEqual([])
    s.tasks.resume(id, definition(id).revision)
    const restored = onlyTask(id)
    expect(restored.due!.usage).toBe(hours(1000))
    restart()
    s.enable()
    expect(onlyTask(id)).toEqual(restored)
  })

  it('D11: resumed with generation off, then restarted, enabling restores work due at 1,000 h', () => {
    const { id, taskId } = pendingOil()
    cancel(taskId, 'suspend')
    restart()
    s.tasks.resume(id, definition(id).revision)
    restart()
    expect(active(id)).toEqual([])
    s.enable()
    expect(onlyTask(id).due!.usage).toBe(hours(1000))
  })

  it('D11: a skip holds after a restart', () => {
    const { id, meterId, taskId } = pendingOil()
    cancel(taskId, 'skip')
    restart()
    s.enable()
    expect(active(id)).toEqual([])
    expect(due(id)).toBe(1100)
    read(meterId, 1100)
    expect(onlyTask(id).due!.usage).toBe(hours(1100))
  })

  it('D24: a returned task reactivates once, across restarts before and after', () => {
    const { id, meterId } = oil({ usageLead: hours(50) })
    s.enable()
    read(meterId, 960)
    const { id: taskId } = onlyTask(id)
    s.tasks.returnToForecast(taskId, revision(taskId))
    restart()
    s.enable()
    expect(active(id)).toEqual([])
    read(meterId, 1000)
    expect(onlyTask(id).id).toBe(taskId)
    restart()
    s.enable()
    expect(onlyTask(id).id).toBe(taskId)
  })

  it('D25: an open review keeps pausing the schedule', () => {
    const { id, meterId, taskId } = underReview()
    const before = review(id)
    restart()
    s.enable()
    read(meterId, 1200)
    expect(review(id)).toEqual(before)
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1000) } })
  })

  it.each([
    ['reschedule', 'pending'],
    ['cancelObsolete', 'canceled'],
    ['completeExisting', 'completed']
  ] as const)('D25: %s works after a restart and holds after another', (resolution, state) => {
    const { id, taskId } = underReview()
    restart()
    resolve(id, resolution)
    restart()
    s.enable()
    expect(task(taskId).state).toBe(state)
    expect(review(id)).toBeNull()
    expect(due(id)).toBe(1075)
    expect(completed(id)).toHaveLength(2)
  })
})

describe('retries after a lost response (D01, D44)', () => {
  /** Each operation with its input, ready to send more than once. */
  const operations = {
    completion() {
      const { id, meterId, taskId } = pendingOil()
      const expected = revision(taskId)
      const { currentObservationId } = s.meters.get(meterId)
      const input = { serviceDate: '2027-01-15', dateQuality: 'actual' as const, observationId: currentObservationId }
      return { input, work: () => s.tasks.complete(ann, taskId, expected, input), check: () => expect(due(id)).toBe(1100) }
    },
    backfill() {
      const { id } = oil()
      const input = { definitionId: id, completion: service(id, '2026-12-01', 950) }
      return { input, work: () => s.tasks.backfill(ann, input), check: () => expect(completed(id)).toHaveLength(2) }
    },
    cancellation() {
      const { id, taskId } = pendingOil()
      const expected = revision(taskId)
      const input = { action: 'skip' as const, reason: 'Laid up' }
      return { input, work: () => s.tasks.cancel(taskId, expected, input), check: () => expect(due(id)).toBe(1100) }
    },
    'conflict resolution'() {
      const { id, taskId } = underReview()
      const { revision: expected } = definition(id)
      const input = { resolution: 'reschedule' as const, taskRevision: revision(taskId) }
      return {
        input,
        work: () => s.tasks.resolveConflict(id, expected, input),
        check: () => expect([due(id), completed(id).length]).toEqual([1075, 2])
      }
    },
    replacement() {
      const engine = unit('Port Engine')
      const input = decisions(engine, {}, {}, { replacement: {} })
      return {
        input,
        work: () => s.lifecycle.retire(engine, input),
        check: () => expect(s.catalog.components.list()).toHaveLength(2)
      }
    }
  }
  const names = Object.keys(operations) as Array<keyof typeof operations>

  it.each(names)('D44: repeating a %s returns the same result and changes nothing', (name) => {
    const { input, work, check } = operations[name]()
    const requestId = s.id()
    const send = () => s.core.once<object>(ann, name, requestId, input, work)
    const first = send()
    unchangedBy(() => expect(send()).toEqual(first))
    check()
  })

  it.each(names)('D44: refuses a different %s under the same request ID', (name) => {
    const { input, work, check } = operations[name]()
    const requestId = s.id()
    s.core.once<object>(ann, name, requestId, input, work)
    unchangedBy(() => {
      expect(() => s.core.once<object>(ann, name, requestId, { ...input, notes: 'Changed' }, work)).toThrow(
        refusal('requestIdReused')
      )
    })
    check()
  })

  it('D30, D44: a receipt survives a restart', () => {
    boatOnDisk()
    const { input, work, check } = operations.completion()
    const requestId = s.id()
    const first = s.core.once<object>(ann, 'complete', requestId, input, work)
    restart()
    expect(s.core.once<object>(ann, 'complete', requestId, input, work)).toEqual(first)
    check()
  })

  it('D44: a failed request can be corrected under the same request ID', () => {
    const { taskId } = pendingOil()
    const requestId = s.id()
    const send = (input: CompletionInput) =>
      s.core.once(ann, 'complete', requestId, input, () => s.tasks.complete(ann, taskId, revision(taskId), input))
    expect(() => send({ serviceDate: '2027-02-30', dateQuality: 'actual' })).toThrow(refusal('invalidInput'))
    send({ serviceDate: '2027-01-15', dateQuality: 'actual' })
    expect(task(taskId).state).toBe('completed')
  })
})

describe('failures partway', () => {
  const missingDocument = '00000000-0000-4000-8000-000000000000'

  it('D43, D65: a completion with a missing document leaves the meter and the task alone', () => {
    const { id, meterId, taskId } = pendingOil()
    later()
    unchangedBy(() => {
      expect(() =>
        s.tasks.complete(ann, taskId, revision(taskId), {
          serviceDate: '2027-01-15',
          dateQuality: 'actual',
          reading: { ...reading(id, 1005), observedAt: clock },
          updateCurrentMeter: true,
          documentIds: [missingDocument]
        })
      ).toThrow(refusal('notFound'))
    })
    expect(s.meters.get(meterId).physicalReading).toBe(hours(1000))
  })

  it('D43: past work with a missing document is not recorded', () => {
    const { id } = oil()
    unchangedBy(() => {
      expect(() =>
        s.tasks.backfill(ann, {
          definitionId: id,
          completion: service(id, '2026-12-01', 950, { documentIds: [missingDocument] })
        })
      ).toThrow(refusal('notFound'))
    })
  })

  it('D25, D43: late evidence with a missing document opens no review', () => {
    const { id } = pendingOil()
    unchangedBy(() => {
      expect(() =>
        s.tasks.backfill(ann, {
          definitionId: id,
          completion: service(id, '2026-12-20', 975, { documentIds: [missingDocument] })
        })
      ).toThrow(refusal('notFound'))
    })
  })

  it('D26: a correction with a missing document keeps the old details and links', () => {
    const { first } = oil()
    s.catalog.link('task', first, invoice())
    unchangedBy(() => {
      expect(() => correct(first, { notes: 'Changed', documentIds: [missingDocument] })).toThrow(refusal('notFound'))
    })
  })

  it('D25: a resolution without its reason records nothing', () => {
    const { id, taskId } = underReview()
    unchangedBy(() => {
      expect(() =>
        s.tasks.resolveConflict(id, definition(id).revision, { resolution: 'cancelObsolete', taskRevision: revision(taskId) })
      ).toThrow(refusal('invalidInput'))
    })
  })

  it('D06: a replacement that fails on a nested part changes nothing', () => {
    const engine = unit('Port Engine')
    const pump = unit('Pump', { parentComponentId: engine })
    const impeller = unit('Impeller', { parentComponentId: pump, installedOn: '2026-12-01' })
    const repair = oneOff('Fix weep', forUnit(engine))
    const input = decisions(
      engine,
      { [pump]: 'retire', [impeller]: 'retire' },
      { [repair]: 'transfer' },
      { replacement: {}, removedOn: '2026-11-01' }
    )
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(refusal('invalidInput'))
    })
  })

  /** Two recommended schedules with outstanding work. One of the two tasks has an open step elsewhere. */
  const blocked = () => {
    const modelId = s.id()
    s.catalog.models.put(modelId, { manufacturer: 'Acme', modelNumber: 'D100' })
    const template = s.id()
    s.lifecycle.putTemplate(template, { modelId, procedure: terms('Change oil', 100) })
    const engines = ['Port Engine', 'Starboard Engine'].map((name) => {
      const id = unit(name, { modelId })
      const [inherited] = s.schedules.list({ componentId: id })
      s.schedules.setBaseline(inherited!.id, 1, { choice: 'dueNow' })
      return { id, task: s.tasks.createNext(inherited!.id).task.id! }
    })
    const step = oneOff('Order filter', { parentTaskId: engines[1]!.task })
    return { modelId, template, engines, step }
  }

  it('D10, D80: removing a recommendation cannot close a job with an open step, nor cancel half the work', () => {
    const { template, engines } = blocked()
    unchangedBy(() => {
      expect(() =>
        s.lifecycle.removeTemplate(template, {
          expectedRevision: 1,
          tasks: engines.map((e) => ({ taskId: e.task, revision: revision(e.task), action: 'cancel' as const }))
        })
      ).toThrow(refusal('openChildren'))
    })
  })

  it('D10, D80: changing a model cannot close a job with an open step', () => {
    const { engines } = blocked()
    const { id, task: taskId } = engines[1]!
    unchangedBy(() => {
      expect(() =>
        s.lifecycle.changeModel(id, {
          expectedRevision: component(id).revision,
          modelId: null,
          tasks: [{ taskId, revision: revision(taskId), action: 'cancel' }]
        })
      ).toThrow(refusal('openChildren'))
    })
  })

  it('D44: the write after a failure announces only its own changes', () => {
    const { id } = pendingOil()
    s.changes.length = 0
    expect(() => s.tasks.put(s.id(), { title: ' ', target: vessel })).toThrow(refusal('invalidInput'))
    expect(() =>
      s.core.write(() => {
        oneOff('Never saved')
        throw new Error('stop')
      })
    ).toThrow('stop')
    const saved = oneOff('Saved')
    expect(s.changes.map((c) => c.id)).toEqual([saved])
    expect(active(id)).toHaveLength(1)
  })
})

describe('stale plans', () => {
  const stale = refusal('staleRevision')
  const edited = (id: string) => {
    const old = revision(id)
    s.tasks.put(id, { revision: old, notes: 'Changed by someone else' })
    return old
  }

  it('D03, D44: of two people completing the same task, the second is refused', () => {
    const { id, meterId, taskId } = pendingOil()
    const seen = revision(taskId)
    const input = { serviceDate: '2027-01-15', dateQuality: 'actual' as const, observationId: s.meters.get(meterId).currentObservationId }
    s.tasks.complete(ann, taskId, seen, input)
    unchangedBy(() => {
      expect(() => s.tasks.complete(bob, taskId, seen, input)).toThrow(stale)
    })
    expect(completed(id)).toHaveLength(2)
  })

  it.each([
    ['complete', (id: string, old: number) => s.tasks.complete(ann, id, old, { dateQuality: 'unknown' })],
    ['cancel', (id: string, old: number) => s.tasks.cancel(id, old, { action: 'skip', reason: 'Laid up' })],
    ['return', (id: string, old: number) => s.tasks.returnToForecast(id, old)]
  ])('D44: refuses to %s pending work from an old revision', (_, act) => {
    const { taskId } = pendingOil()
    const old = edited(taskId)
    unchangedBy(() => {
      expect(() => act(taskId, old)).toThrow(stale)
    })
  })

  it.each([
    ['correct', (id: string, old: number) => s.tasks.correct(ann, id, old, { notes: 'New' })],
    ['undo', (id: string, old: number) => s.tasks.undo(id, old)],
    ['delete', (id: string, old: number) => s.tasks.deleteEntry(id, old)]
  ])('D44: refuses to %s a service from an old revision', (_, act) => {
    const { first } = oil()
    const old = edited(first)
    unchangedBy(() => {
      expect(() => act(first, old)).toThrow(stale)
    })
  })

  it('D25: refuses to resolve when the reviewed task has changed', () => {
    const { id, taskId } = underReview()
    const old = edited(taskId)
    unchangedBy(() => {
      expect(() =>
        s.tasks.resolveConflict(id, definition(id).revision, { resolution: 'reschedule', taskRevision: old })
      ).toThrow(stale)
    })
  })

  it('D25: refuses to resolve from an old revision of the schedule', () => {
    const { id, taskId } = underReview()
    const old = definition(id).revision
    s.schedules.put(id, { revision: old, priority: 'high' })
    unchangedBy(() => {
      expect(() =>
        s.tasks.resolveConflict(id, old, { resolution: 'reschedule', taskRevision: revision(taskId) })
      ).toThrow(stale)
    })
  })

  it('D06: refuses a replacement planned before the engine was edited', () => {
    const engine = unit('Port Engine')
    const input = decisions(engine, {}, {}, { replacement: {} })
    s.catalog.components.put(engine, { revision: 1, serialNumber: 'N-1' })
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(stale)
    })
  })

  it('D06: refuses a replacement planned before a part was added', () => {
    const engine = unit('Port Engine')
    const input = decisions(engine, {}, {}, { replacement: {} })
    unit('Alternator', { parentComponentId: engine })
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(refusal('reviewOutdated'))
    })
  })

  it('D07: refuses a retirement planned before new work appeared', () => {
    const engine = unit('Port Engine')
    const input = decisions(engine, {})
    oneOff('Fix weep', forUnit(engine))
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(refusal('reviewOutdated'))
    })
  })
})

describe('history edited while work is outstanding', () => {
  it('D25, D81: deleting the service behind pending work opens a review', () => {
    const { id, meterId } = oil()
    const latest = past(id, service(id, '2026-12-01', 920))
    s.enable()
    read(meterId, 1020)
    const { id: taskId } = onlyTask(id)
    s.tasks.deleteEntry(latest, revision(latest))
    expect(review(id)).toMatchObject({
      taskId,
      serviceTaskId: null,
      proposedService: null,
      currentDue: { usage: hours(1020) },
      proposedDue: { usage: hours(1000) }
    })
    resolve(id, 'reschedule')
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1000) } })
  })

  it('D25, D81: deleting older history leaves pending work alone', () => {
    const { id, meterId } = oil()
    const older = past(id, service(id, '2026-01-01', 800))
    s.enable()
    read(meterId, 1000)
    const before = onlyTask(id)
    s.tasks.deleteEntry(older, revision(older))
    expect(review(id)).toBeNull()
    expect(onlyTask(id)).toEqual(before)
  })

  it('D25, D81: deleting the only service and canceling the obsolete work leaves nothing due', () => {
    const { id, meterId, first, taskId } = pendingOil()
    s.tasks.deleteEntry(first, revision(first))
    expect(review(id)).toMatchObject({ taskId })
    resolve(id, 'cancelObsolete')
    read(meterId, 1100)
    expect(due(id)).toBeNull()
    expect(active(id)).toEqual([])
  })

  it('D25, D26: a second correction updates the open review', () => {
    const { id, first, taskId } = pendingOil()
    correct(first, { reading: reading(id, 925) })
    correct(first, { reading: reading(id, 930) })
    expect(review(id)).toMatchObject({ currentDue: { usage: hours(1000) }, proposedDue: { usage: hours(1030) } })
    resolve(id, 'reschedule')
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1030) } })
    expect(completed(id)).toEqual([first])
  })

  it('D25, D26: correcting history keeps evidence that is waiting for review', () => {
    const { id, first, taskId } = underReview()
    correct(first, { reading: reading(id, 905) })
    expect(review(id)).toMatchObject({ proposedDue: { usage: hours(1075) } })
    resolve(id, 'reschedule')
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1075) } })
    expect(completed(id)).toHaveLength(2)
  })

  it('D25: work under review cannot be completed, canceled or returned', () => {
    const { id, meterId, taskId } = underReview()
    const open = refusal('conflictUnresolved')
    unchangedBy(() => {
      expect(() => completeNow(taskId, meterId)).toThrow(open)
      expect(() => cancel(taskId, 'skip')).toThrow(open)
      expect(() => s.tasks.returnToForecast(taskId, revision(taskId))).toThrow(open)
    })
    expect(review(id)).not.toBeNull()
  })

  it('D16, D26: confirming an estimate changes only the label on pending work', () => {
    const meterId = meter()
    const id = recurring(terms('Change oil', 100), { meterId })
    const estimated = past(id, service(id, '2026-06-01', 920, { reading: reading(id, 920, 'estimated') }))
    s.enable()
    read(meterId, 1020)
    const { id: taskId } = onlyTask(id)
    correct(estimated, { reading: reading(id, 920) })
    expect(review(id)).toBeNull()
    expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1020), usageQuality: 'actual' } })
  })

  it('D24, D25: rescheduling returned work keeps it off the active list until its new due point', () => {
    const { id, meterId } = oil({ usageLead: hours(50) })
    s.enable()
    read(meterId, 980)
    const { id: taskId } = onlyTask(id)
    s.tasks.returnToForecast(taskId, revision(taskId))
    s.tasks.backfill(ann, { definitionId: id, completion: service(id, '2027-01-10', 975) })
    resolve(id, 'reschedule')
    read(meterId, 1060)
    expect(task(taskId)).toMatchObject({ state: 'returned', due: { usage: hours(1075) } })
    expect(active(id)).toEqual([])
    read(meterId, 1075)
    expect(onlyTask(id).id).toBe(taskId)
  })

  describe('undoing a completion whose successor is already outstanding', () => {
    /** Completed at 1,000 h, with the next already pending at 1,100 h. */
    const succeeded = () => {
      const made = pendingOil()
      completeNow(made.taskId, made.meterId)
      read(made.meterId, 1100)
      return { ...made, successor: onlyTask(made.id).id }
    }
    const undo = (id: string) => undoWithSuccessor(id)

    it('D27: once reconciled, leaves only the original work due at 1,000 h', () => {
      const { id, taskId, successor } = succeeded()
      undo(taskId)
      s.enable()
      expect(onlyTask(id)).toMatchObject({ id: taskId, due: { usage: hours(1000) } })
      expect(task(successor)).toMatchObject({ state: 'canceled', completion: null })
      expect(completed(id)).toHaveLength(1)
    })

    it('D24, D27: a returned successor also needs reconciling', () => {
      const { id, meterId, taskId } = pendingOil({ usageLead: hours(50) })
      completeNow(taskId, meterId)
      read(meterId, 1050)
      const { id: successor } = onlyTask(id)
      s.tasks.returnToForecast(successor, revision(successor))
      unchangedBy(() => {
        expect(() => s.tasks.undo(taskId, revision(taskId))).toThrow(refusal('outstandingDuplicate'))
      })
      undo(taskId)
      expect(onlyTask(id).id).toBe(taskId)
    })

    it('D27: completing again after an undo counts the service once', () => {
      const { id, meterId, taskId } = succeeded()
      undo(taskId)
      completeNow(taskId, meterId)
      expect(completed(id)).toHaveLength(2)
      expect(due(id)).toBe(1200)
    })
  })

  // Evidence the owner has submitted is either still under review or in history.
  describe('evidence waiting for review is not discarded', () => {
    const kept = (definitionId: string, h: number) => {
      const proposal = review(definitionId)?.proposedService
      const recorded = completed(definitionId).some((t) => task(t).completion!.reading?.cumulativeReading === hours(h))
      return Boolean(proposal) || recorded
    }
    const attempt = (work: () => unknown) => {
      try {
        work()
      } catch (error) {
        // Refusing until the review is settled also keeps the evidence.
        expect(error).toMatchObject({ status: 409 })
      }
    }

    it('D25, D27: when an earlier completion is undone', () => {
      const { id, meterId, taskId } = pendingOil()
      completeNow(taskId, meterId)
      read(meterId, 1100)
      s.tasks.backfill(ann, { definitionId: id, completion: service(id, '2027-01-15', 1050) })
      expect(kept(id, 1050)).toBe(true)
      attempt(() => undoWithSuccessor(taskId))
      expect(kept(id, 1050)).toBe(true)
    })

    it('D07, D25: when the component is retired', () => {
      const engine = unit('Port Engine')
      const { id, taskId } = pendingOil(forUnit(engine))
      s.tasks.backfill(ann, { definitionId: id, completion: service(id, '2026-12-20', 975) })
      expect(kept(id, 975)).toBe(true)
      attempt(() => s.lifecycle.retire(engine, decisions(engine, {}, { [taskId]: 'cancel' })))
      expect(kept(id, 975)).toBe(true)
    })

    it.each(['shipkeeperDocuments', 'shipkeeperParties'] as const)(
      'D25: a review can still be settled after an attempt to delete what it cites from %s',
      (type) => {
        const { id } = pendingOil()
        const document = invoice()
        const performerId = s.id()
        s.catalog.parties.put(performerId, { kind: 'organization', displayName: 'North Yard' })
        s.tasks.backfill(ann, {
          definitionId: id,
          completion: service(id, '2026-12-20', 975, { performerId, documentIds: [document] })
        })
        attempt(() => s.catalog.remove(type, type === 'shipkeeperDocuments' ? document : performerId, 1))
        resolve(id, 'reschedule')
        expect(completed(id)).toHaveLength(2)
      }
    )

    it('D25, D80: when the component changes model', () => {
      const modelId = s.id()
      s.catalog.models.put(modelId, { manufacturer: 'Acme', modelNumber: 'D100' })
      s.lifecycle.putTemplate(s.id(), { modelId, procedure: terms('Change oil', 100) })
      const engine = unit('Port Engine', { modelId })
      const { id } = s.schedules.list({ componentId: engine })[0]!
      const meterId = meter()
      s.schedules.put(id, { revision: 1, meterId })
      past(id, service(id, '2026-06-01', 900))
      s.enable()
      read(meterId, 1000)
      const { id: taskId } = onlyTask(id)
      s.tasks.backfill(ann, { definitionId: id, completion: service(id, '2026-12-20', 975) })
      expect(kept(id, 975)).toBe(true)
      attempt(() =>
        s.lifecycle.changeModel(engine, {
          expectedRevision: component(engine).revision,
          modelId: null,
          tasks: [{ taskId, revision: revision(taskId), action: 'cancel' }]
        })
      )
      expect(kept(id, 975)).toBe(true)
    })
  })
})

describe('history edited around skips, suspensions and fixed dates', () => {
  it('D11, D81: deleting a duplicate entry keeps a skip', () => {
    const { id, taskId } = pendingOil()
    cancel(taskId, 'skip')
    const duplicate = past(id, service(id, '2026-06-01', 900))
    s.tasks.deleteEntry(duplicate, revision(duplicate))
    expect(due(id)).toBe(1100)
  })

  it('D11, D26: correcting the service a skip was measured from replaces the skip', () => {
    const { id, first, taskId } = pendingOil()
    cancel(taskId, 'skip')
    correct(first, { reading: reading(id, 950) })
    expect(due(id)).toBe(1050)
  })

  it('D11, D12: service reported after a skip sets the next due point', () => {
    const { id, taskId } = pendingOil()
    cancel(taskId, 'skip')
    past(id, service(id, '2026-12-20', 975))
    expect(due(id)).toBe(1075)
  })

  it('D11, D26: resuming follows a service corrected during the suspension', () => {
    const { id, first, taskId } = pendingOil()
    cancel(taskId, 'suspend')
    correct(first, { reading: reading(id, 950) })
    s.tasks.resume(id, definition(id).revision)
    expect(active(id)).toEqual([])
    expect(due(id)).toBe(1050)
  })

  it('D11, D27: undoing a completion after a skip restores the skipped-to due point', () => {
    const { id, meterId, taskId } = pendingOil()
    cancel(taskId, 'skip')
    read(meterId, 1100)
    const { id: next } = onlyTask(id)
    completeNow(next, meterId)
    expect(due(id)).toBe(1200)
    s.tasks.undo(next, revision(next))
    expect(onlyTask(id)).toMatchObject({ id: next, due: { usage: hours(1100) } })
  })

  it('D11, D14: skipping work that was due now counts the date from the decision', () => {
    const id = recurring(terms('Change oil', 100, { kind: 'elapsed', interval: 1, unit: 'year' }), { meterId: meter() })
    s.schedules.setBaseline(id, 1, { choice: 'dueNow' })
    s.enable()
    cancel(onlyTask(id).id, 'skip')
    expect([due(id), dueDate(id)]).toEqual([null, '2028-01-15'])
    expect(active(id)).toEqual([])
  })

  it('D15: completing without a reading does not raise the same work again', () => {
    const { id, meterId, taskId } = pendingOil()
    s.tasks.complete(ann, taskId, revision(taskId), { serviceDate: '2027-01-15', dateQuality: 'actual' })
    read(meterId, 1010)
    expect(active(id)).toEqual([])
    expect(due(id)).toBeNull()
  })

  it('D14, D42: completing due-now work with nothing known does not raise it again', () => {
    const id = recurring(terms('Change oil', 100), { meterId: meter() })
    s.schedules.setBaseline(id, 1, { choice: 'dueNow' })
    s.enable()
    const { id: taskId } = onlyTask(id)
    s.tasks.complete(ann, taskId, revision(taskId), { dateQuality: 'unknown' })
    s.enable()
    expect(active(id)).toEqual([])
  })

  it('D12, D23: early completion resets the interval from the actual reading', () => {
    const { id, meterId } = oil()
    read(meterId, 950)
    completeNow(s.tasks.createNext(id).task.id!, meterId)
    expect(due(id)).toBe(1050)
  })

  describe('monthly work from January 1, pending on April 10', () => {
    const april = () => {
      on('2027-01-01')
      const id = monthly()
      on('2027-04-10')
      s.enable()
      return { id, taskId: onlyTask(id).id }
    }

    it('D26, D38: moving the service back to February 15 makes March 1 next, with one date missed', () => {
      const { id, taskId } = april()
      completeNow(taskId)
      correct(taskId, { serviceDate: '2027-02-15' })
      expect(task(taskId).completion!.missedCount).toBe(1)
      expect(onlyTask(id).due!.date).toBe('2027-03-01')
    })

    it('D27, D38: undo restores the January 1 occurrence with three more dates missed', () => {
      const { id, taskId } = april()
      completeNow(taskId)
      s.tasks.undo(taskId, revision(taskId))
      expect(onlyTask(id)).toMatchObject({ id: taskId, due: { date: '2027-01-01' } })
      expect(s.schedules.forecast(id).missedCount).toBe(3)
    })

    it.each([
      ['reschedule', 'pending'],
      ['cancelObsolete', 'canceled'],
      ['completeExisting', 'completed']
    ] as const)('D25, D38: service on February 10, settled by %s, makes March 1 next', (resolution, state) => {
      const { id, taskId } = april()
      const result = s.tasks.backfill(ann, {
        definitionId: id,
        completion: { serviceDate: '2027-02-10', dateQuality: 'actual' }
      })
      expect(result.outcome).toBe('reviewRequired')
      resolve(id, resolution)
      expect(task(taskId).state).toBe(state)
      expect(completed(id)).toHaveLength(1)
      expect(onlyTask(id).due!.date).toBe('2027-03-01')
    })
  })

  it('D26, D42: a service whose date becomes unknown no longer satisfies a fixed occurrence', () => {
    on('2026-06-01')
    const id = recurring(terms('Survey', null, { kind: 'fixedAnnual', firstDate: '2026-05-01' }))
    const done = past(id, { serviceDate: '2026-05-12', dateQuality: 'actual' })
    expect(dueDate(id)).toBe('2027-05-01')
    correct(done, { serviceDate: null, dateQuality: 'unknown' })
    expect(dueDate(id)).toBe('2026-05-01')
  })
})

describe('meters updated by a completion (D65)', () => {
  const completeAt = (taskId: string, definitionId: string, h: number) =>
    s.tasks.complete(ann, taskId, revision(taskId), {
      serviceDate: '2027-01-15',
      dateQuality: 'actual',
      reading: { ...reading(definitionId, h), observedAt: clock },
      updateCurrentMeter: true
    })

  it('D17, D22, D65: raises work on another schedule that shares the meter', () => {
    const { id, meterId, taskId } = pendingOil()
    const belt = recurring(terms('Check belt', 105), { meterId })
    past(belt, service(belt, '2026-06-01', 900))
    later()
    completeAt(taskId, id, 1010)
    expect(onlyTask(belt).due!.usage).toBe(hours(1005))
    expect(active(id)).toEqual([])
    expect(due(id)).toBe(1110)
  })

  it('D20, D65: a lower reading is held for review, not shown as current', () => {
    const { id, meterId, taskId } = pendingOil()
    later()
    expect(completeAt(taskId, id, 990).observation).toMatchObject({ status: 'held', current: false })
    expect(s.meters.get(meterId)).toMatchObject({ physicalReading: hours(1000), reviewPending: true })
    expect(task(taskId).state).toBe('completed')
  })
})

describe('nested retirement (D06, D07)', () => {
  const assembly = () => {
    const engine = unit('Port Engine')
    const pump = unit('Pump', { parentComponentId: engine })
    const impeller = unit('Impeller', { parentComponentId: pump })
    const meterId = meter()
    const schedules = [engine, pump, impeller].map((id) => {
      const schedule = recurring(terms('Service', 100), { ...forUnit(id), meterId })
      past(schedule, service(schedule, '2026-06-01', 900))
      return schedule
    })
    s.enable()
    read(meterId, 1000)
    const tasks = schedules.map((id) => onlyTask(id).id)
    return { engine, pump, impeller, meterId, schedules, tasks }
  }

  it('D07: retiring a whole assembly retires every schedule and cancels all of its work', () => {
    const { engine, pump, impeller, meterId, schedules, tasks } = assembly()
    const input = decisions(
      engine,
      { [pump]: 'retire', [impeller]: 'retire' },
      Object.fromEntries(tasks.map((id) => [id, 'cancel' as const]))
    )
    expect(s.lifecycle.retire(engine, input).retired.sort()).toEqual([engine, pump, impeller].sort())
    expect(schedules.map((id) => definition(id).status)).toEqual(['retired', 'retired', 'retired'])
    expect(tasks.map((id) => task(id).cancellation!.reason)).toEqual(Array(3).fill('Component retired'))
    read(meterId, 1200)
    expect(schedules.flatMap(active)).toEqual([])
  })

  it('D07: the review covers the work and schedules of nested parts', () => {
    const { engine, pump, impeller, schedules, tasks } = assembly()
    const found = s.lifecycle.reviewRetirement(engine)
    expect(found.descendants.map((c) => c.id).sort()).toEqual([pump, impeller].sort())
    expect(found.tasks.map((t) => t.taskId).sort()).toEqual([...tasks].sort())
    expect(found.schedules.map((d) => d.definitionId).sort()).toEqual([...schedules].sort())
  })

  it('D06: a part of a retiring part also needs a decision', () => {
    const { engine, pump, tasks } = assembly()
    const input = decisions(engine, { [pump]: 'retire' }, { [tasks[0]!]: 'cancel', [tasks[1]!]: 'cancel' }, { replacement: {} })
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(refusal('reviewOutdated'))
    })
  })

  it('D06: a part can move from a retiring pump straight to the new engine', () => {
    const { engine, pump, impeller, schedules, tasks } = assembly()
    const before = [definition(schedules[2]!), task(tasks[2]!)]
    const { replacementId } = s.lifecycle.retire(
      engine,
      decisions(
        engine,
        { [pump]: 'retire', [impeller]: 'transfer' },
        { [tasks[0]!]: 'cancel', [tasks[1]!]: 'cancel' },
        { replacement: {} }
      )
    )
    expect(component(impeller)).toMatchObject({ status: 'installed', parentComponentId: replacementId })
    expect([definition(schedules[2]!), task(tasks[2]!)]).toEqual(before)
  })

  it('D06, D07: a transferred pump keeps its impeller and all outstanding work', () => {
    const { engine, pump, impeller, tasks } = assembly()
    s.lifecycle.retire(engine, decisions(engine, { [pump]: 'transfer' }, { [tasks[0]!]: 'cancel' }, { replacement: {} }))
    expect(component(impeller)).toMatchObject({ status: 'installed', parentComponentId: pump })
    expect(tasks.map((id) => task(id).state)).toEqual(['canceled', 'pending', 'pending'])
  })

  it('D06, D07: work on a nested retiring part can move to the new engine', () => {
    const { engine, pump, impeller, tasks } = assembly()
    const { replacementId } = s.lifecycle.retire(
      engine,
      decisions(
        engine,
        { [pump]: 'retire', [impeller]: 'retire' },
        { [tasks[0]!]: 'cancel', [tasks[1]!]: 'cancel', [tasks[2]!]: 'transfer' },
        { replacement: {} }
      )
    )
    expect(task(tasks[2]!)).toMatchObject({ state: 'pending', target: { id: replacementId } })
  })

  it('D06: a part retired earlier stays retired and needs no decision', () => {
    const { engine, pump, impeller, tasks } = assembly()
    s.lifecycle.retire(impeller, decisions(impeller, {}, { [tasks[2]!]: 'cancel' }))
    const { replacementId } = s.lifecycle.retire(
      engine,
      decisions(engine, { [pump]: 'transfer' }, { [tasks[0]!]: 'cancel' }, { replacement: {} })
    )
    expect(component(pump).parentComponentId).toBe(replacementId)
    expect(component(impeller).status).toBe('retired')
  })

  it('D07, D26: correcting a retired unit\'s history raises no work', () => {
    const { engine, pump, impeller, schedules, tasks } = assembly()
    const [old] = completed(schedules[0]!)
    s.lifecycle.retire(
      engine,
      decisions(engine, { [pump]: 'detach' }, { [tasks[0]!]: 'cancel' })
    )
    correct(old!, { reading: reading(schedules[0]!, 850) })
    expect(task(old!).completion!.reading!.cumulativeReading).toBe(hours(850))
    expect(active(schedules[0]!)).toEqual([])
    expect(component(impeller).parentComponentId).toBe(pump)
  })
})

describe('jobs spanning several units (D07, D10)', () => {
  const twoUnits = () => ({ engine: unit('Port Engine'), generator: unit('Generator') })

  it('D07, D10: a vessel-wide job stays open when retirement cancels one of its steps', () => {
    const { engine, generator } = twoUnits()
    const job = oneOff('Annual service')
    const onEngine = oneOff('Engine oil', { ...forUnit(engine), parentTaskId: job })
    const onGenerator = oneOff('Generator oil', { ...forUnit(generator), parentTaskId: job })
    s.lifecycle.retire(engine, decisions(engine, {}, { [onEngine]: 'cancel' }))
    expect(task(job)).toMatchObject({ state: 'pending', childCount: 2, canceledChildCount: 1, completedChildCount: 0 })
    completeNow(onGenerator)
    completeNow(job)
    expect(task(job).state).toBe('completed')
  })

  it('D07, D10: refuses to cancel a retiring unit\'s job with an open step on another unit', () => {
    const { engine, generator } = twoUnits()
    const job = oneOff('Engine service', forUnit(engine))
    oneOff('Generator oil', { ...forUnit(generator), parentTaskId: job })
    const input = decisions(engine, {}, { [job]: 'cancel' })
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(refusal('openChildren'))
    })
  })

  it('D07, D10: refuses to cancel a job whose step is transferred', () => {
    const { engine } = twoUnits()
    const job = oneOff('Engine service', forUnit(engine))
    const step = oneOff('Order filter', { ...forUnit(engine), parentTaskId: job })
    const input = decisions(engine, {}, { [job]: 'cancel', [step]: 'transfer' }, { replacement: {} })
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(engine, input)).toThrow(refusal('openChildren'))
    })
  })

  it('D07, D10: a transferred job keeps its canceled step and stays open', () => {
    const { engine } = twoUnits()
    const job = oneOff('Engine service', forUnit(engine))
    const step = oneOff('Order filter', { ...forUnit(engine), parentTaskId: job })
    const { replacementId } = s.lifecycle.retire(
      engine,
      decisions(engine, {}, { [job]: 'transfer', [step]: 'cancel' }, { replacement: {} })
    )
    expect(task(job)).toMatchObject({ state: 'pending', target: { id: replacementId }, canceledChildCount: 1 })
  })

  it('D07, D10: cancels a job and its steps together, at any depth', () => {
    const { engine } = twoUnits()
    const job = oneOff('Engine service', forUnit(engine))
    const step = oneOff('Cooling', { ...forUnit(engine), parentTaskId: job })
    const detail = oneOff('Impeller', { ...forUnit(engine), parentTaskId: step })
    s.lifecycle.retire(engine, decisions(engine, {}, { [job]: 'cancel', [step]: 'cancel', [detail]: 'cancel' }))
    expect([job, step, detail].map((id) => task(id).state)).toEqual(['canceled', 'canceled', 'canceled'])
  })

  it('D10, D25: completing a step from late evidence leaves its job open', () => {
    const { id, meterId } = oil()
    const job = oneOff('Annual service')
    read(meterId, 1000)
    const step = s.tasks.createNext(id, { parentTaskId: job }).task.id!
    s.tasks.backfill(ann, { definitionId: id, completion: service(id, '2026-12-20', 975) })
    resolve(id, 'completeExisting')
    expect(task(step)).toMatchObject({ state: 'completed', parentTaskId: job })
    expect(task(job)).toMatchObject({ state: 'pending', completedChildCount: 1 })
  })
})
