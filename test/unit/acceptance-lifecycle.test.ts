// Acceptance scenarios from REQUIREMENTS.md for equipment, shared meters, model
// recommendations, retirement and replacement. Every expected value is worked
// out from the requirements.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RetirementInput } from '../../src/service/lifecycle.js'
import type { DefinitionInput, ProcedureInput } from '../../src/service/schedules.js'
import { type Services, createServices, hours, unitFor } from './harness.js'

const ann = { principal: 'ann' }
const runtime = { kind: 'runtime' } as const
const refusal = (code: string) => expect.objectContaining({ code })

let s: Services
let clock: string
let system: string
let room: string

const on = (date: string) => {
  clock = `${date}T17:00:00Z`
  s.at(clock)
}
const later = () => {
  clock = new Date(Date.parse(clock) + 60_000).toISOString()
  s.at(clock)
}
beforeEach(() => {
  s = createServices()
  on('2027-01-15')
  system = s.id()
  room = s.id()
  s.catalog.systems.put(system, { name: 'Propulsion' })
  s.catalog.locations.put(room, { name: 'Engine Room' })
})
afterEach(() => {
  try {
    expect(s.errors).toEqual([])
    expect(
      s.db.all(
        `SELECT definition_id, count(*) AS n FROM tasks WHERE state IN ('pending','returned') AND definition_id IS NOT NULL
         GROUP BY definition_id HAVING n > 1`
      )
    ).toEqual([])
  } finally {
    s.close()
  }
})

// Builders

const unit = (displayName: string, more: object = {}) => {
  const id = s.id()
  s.catalog.components.put(id, { displayName, locationId: room, systemIds: [system], ...more })
  return id
}
const model = (modelNumber = 'D100', variant: string | null = null) => {
  const id = s.id()
  s.catalog.models.put(id, { manufacturer: 'Acme', modelNumber, variant })
  return id
}
const terms = (title: string, every: number | null, calendar: ProcedureInput['calendar'] = null): ProcedureInput => ({
  title,
  calendar,
  usage: every === null ? null : { quantity: runtime, interval: hours(every) }
})
const recommend = (modelId: string, procedure: ProcedureInput) => {
  const id = s.id()
  s.lifecycle.putTemplate(id, { modelId, procedure })
  return id
}
const meter = (displayName: string) => {
  const id = s.id()
  s.meters.put(id, { componentId: unitFor(s.db, displayName), displayName, quantity: runtime, sourceMode: 'manual' })
  return id
}
const read = (meterId: string, h: number) => {
  later()
  s.meters.observeManually(ann, meterId, { physicalReading: hours(h), observedAt: clock })
}
const configure = (definitionId: string, change: DefinitionInput) =>
  s.schedules.put(definitionId, { revision: definition(definitionId).revision, ...change })
const recurring = (target: string, procedure: ProcedureInput, more: DefinitionInput = {}) => {
  const id = s.id()
  s.schedules.put(id, { target: { kind: 'component', id: target }, ownProcedure: procedure, ...more })
  return id
}
/** Enters a past service by reading, and returns its task ID. */
const serviced = (definitionId: string, h: number, date = '2026-06-01', quality: 'actual' | 'estimated' = 'actual') => {
  const { meterId } = definition(definitionId)
  const result = s.tasks.backfill(ann, {
    definitionId,
    completion: {
      serviceDate: date,
      dateQuality: quality,
      reading: meterId ? { meterId, quality, physicalReading: hours(h) } : null
    }
  })
  if (result.outcome !== 'recorded') throw new Error('Expected no review')
  return result.task.id!
}
const oneOff = (title: string, target: string) => {
  const id = s.id()
  s.tasks.put(id, { title, target: { kind: 'component', id: target } })
  return id
}
/** An engine with its own meter, bound to the one recommendation of its model. */
const engine = (displayName: string, modelId: string, last?: number) => {
  const id = unit(displayName, { modelId })
  const meterId = meter(`${displayName} hours`)
  const [inherited] = s.schedules.list({ componentId: id })
  configure(inherited!.id, { meterId })
  const service = last === undefined ? null : serviced(inherited!.id, last)
  return { id, meterId, schedule: inherited!.id, service }
}

// Queries

const component = (id: string) => s.catalog.components.get(id)
const definition = (id: string) => s.schedules.get(id)
const task = (id: string) => s.tasks.get(id)
const due = (definitionId: string) => {
  const { usage } = s.schedules.forecast(definitionId).due
  return usage === null ? null : usage / 3600
}
const active = (definitionId: string) =>
  s.db
    .all<{ id: string }>("SELECT id FROM tasks WHERE state = 'pending' AND definition_id = ?", definitionId)
    .map((r) => task(r.id))
const onlyTask = (definitionId: string) => {
  const found = active(definitionId)
  expect(found).toHaveLength(1)
  return found[0]!
}
const completed = () => s.db.all<{ task_id: string }>('SELECT task_id FROM completions').map((r) => r.task_id)
const complete = (id: string, meterId?: string) =>
  s.tasks.complete(ann, id, task(id).revision, {
    serviceDate: s.core.vesselDate(),
    dateQuality: 'actual',
    observationId: meterId ? s.meters.get(meterId).currentObservationId : null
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
/** A retirement request carrying the current revision of everything decided. */
const decisions = (
  id: string,
  children: Record<string, 'transfer' | 'retire' | 'detach'>,
  tasks: Record<string, 'cancel' | 'transfer'> = {},
  replacement?: RetirementInput['replacement']
): RetirementInput => ({
  expectedRevision: component(id).revision,
  children: Object.entries(children).map(([componentId, action]) => ({
    componentId,
    revision: component(componentId).revision,
    action
  })),
  tasks: Object.entries(tasks).map(([taskId, action]) => ({ taskId, revision: task(taskId).revision, action })),
  ...(replacement ? { replacement } : {})
})

describe('physical assemblies (D05)', () => {
  const assembly = () => {
    const port = unit('Port Engine')
    const pump = unit('Raw water pump', { parentComponentId: port })
    const impeller = unit('Impeller', { parentComponentId: pump })
    return { port, pump, impeller }
  }

  it('D05: keeps three distinct units in one chain', () => {
    const { port, pump, impeller } = assembly()
    expect(new Set([port, pump, impeller]).size).toBe(3)
    expect(component(impeller).parentComponentId).toBe(pump)
    expect(component(pump).parentComponentId).toBe(port)
    expect(component(port).parentComponentId).toBeNull()
  })

  it('D05: refuses to put the engine inside its own impeller', () => {
    const { port, impeller } = assembly()
    unchangedBy(() => {
      expect(() => s.catalog.components.put(port, { revision: 1, parentComponentId: impeller })).toThrow(refusal('cycle'))
    })
  })

  it('D05: refuses a missing parent, and a system or location as a parent', () => {
    for (const parentComponentId of [s.id(), system, room]) {
      expect(() => unit('Impeller', { parentComponentId })).toThrow(refusal('missingReference'))
    }
  })

  it('D05: an assembly does not merge the service records of its parts', () => {
    const { port, impeller } = assembly()
    const meterId = meter('Port hours')
    const onEngine = recurring(port, terms('Change oil', 100), { meterId })
    const onImpeller = recurring(impeller, terms('Replace', 500), { meterId })
    serviced(onImpeller, 900)
    expect([due(onEngine), due(onImpeller)]).toEqual([null, 1400])
  })
})

describe('replacement (D06)', () => {
  /** A port engine with an alternator and its belt, a starter and a pump. */
  const port = () => {
    const modelId = model()
    recommend(modelId, terms('Change oil', 100))
    const old = engine('Port Engine', modelId, 900)
    const alternator = unit('Alternator', { parentComponentId: old.id })
    const belt = unit('Belt', { parentComponentId: alternator })
    const starter = unit('Starter', { parentComponentId: old.id })
    const pump = unit('Pump', { parentComponentId: old.id })
    const bearings = recurring(alternator, terms('Inspect bearings', 500), { meterId: old.meterId })
    const service = serviced(bearings, 800)
    return { old, alternator, belt, starter, pump, bearings, service }
  }
  const replace = (p: ReturnType<typeof port>, change: Partial<RetirementInput> = {}) => ({
    ...decisions(p.old.id, { [p.alternator]: 'transfer', [p.starter]: 'retire', [p.pump]: 'detach' }, {}, { serialNumber: 'N-2' }),
    ...change
  })

  it('D06: gives the new engine a fresh identity that names the old one', () => {
    const p = port()
    const { replacementId } = s.lifecycle.retire(p.old.id, replace(p))
    expect(replacementId).not.toBe(p.old.id)
    expect(component(replacementId!)).toMatchObject({ status: 'installed', replacesId: p.old.id, serialNumber: 'N-2' })
    expect(component(p.old.id).status).toBe('retired')
  })

  it('D06: a transferred alternator keeps its ID, schedule and history', () => {
    const p = port()
    const before = definition(p.bearings)
    const { replacementId } = s.lifecycle.retire(p.old.id, replace(p))
    expect(component(p.alternator)).toMatchObject({ status: 'installed', parentComponentId: replacementId })
    expect(definition(p.bearings)).toEqual(before)
    expect(due(p.bearings)).toBe(1300)
    expect(task(p.service)).toMatchObject({ state: 'completed', target: { id: p.alternator } })
  })

  it('D06: a nested part stays with the part it is attached to', () => {
    const p = port()
    const { replacementId } = s.lifecycle.retire(p.old.id, replace(p))
    expect(component(p.belt).parentComponentId).toBe(p.alternator)
    expect(s.catalog.descendants(replacementId!).sort()).toEqual([replacementId!, p.alternator, p.belt].sort())
  })

  it('D06: retires the starter and detaches the pump', () => {
    const p = port()
    s.lifecycle.retire(p.old.id, replace(p))
    expect(component(p.starter).status).toBe('retired')
    expect(component(p.pump)).toMatchObject({ status: 'installed', parentComponentId: null })
  })

  it('D06: the old engine\'s history stays under its original ID', () => {
    const p = port()
    s.lifecycle.retire(p.old.id, replace(p))
    expect(task(p.old.service!)).toMatchObject({ state: 'completed', target: { kind: 'component', id: p.old.id } })
  })

  it('D06: the preview shows the resulting assembly and changes nothing', () => {
    const p = port()
    unchangedBy(() => {
      const { replacementId, components } = s.lifecycle.previewRetirement(p.old.id, replace(p))
      const shown = Object.fromEntries(components.map((c) => [c.id, [c.status, c.parentComponentId]]))
      expect(shown).toMatchObject({
        [replacementId!]: ['installed', null],
        [p.alternator]: ['installed', replacementId],
        [p.belt]: ['installed', p.alternator],
        [p.pump]: ['installed', null]
      })
      expect(shown[p.starter]![0]).toBe('retired')
    })
  })

  it('D110, D119: leaves the notes with the old unit, offers its links for the new one, and says what was left behind', () => {
    const p = port()
    const [hours, circuit] = [{ kind: 'signalkPath' as const, target: 'propulsion.port.runTime', label: 'Hours' }, { kind: 'signalkResource' as const, target: 'wiring/port-start', label: null }]
    const { revision } = component(p.old.id)
    s.catalog.components.put(p.old.id, { revision, notes: 'Runs rich when cold', links: [hours, circuit] })
    const wanted = (replacement: object) => ({ ...replace(p, { replacement }), expectedRevision: component(p.old.id).revision })
    expect(s.lifecycle.reviewRetirement(p.old.id).links).toEqual([hours, circuit])
    // Nothing is copied unasked, and the answer says what is left.
    expect(s.lifecycle.previewRetirement(p.old.id, wanted({})).linksNotTaken).toEqual([hours, circuit])
    expect(s.lifecycle.previewRetirement(p.old.id, { ...wanted({}), replacement: undefined, children: wanted({}).children!.map((c) => ({ ...c, action: 'detach' as const })), tasks: [] })).not.toHaveProperty('linksNotTaken')
    // With words on what to do, for a client that never read the review (D119). None when nothing is left behind.
    expect(s.lifecycle.previewRetirement(p.old.id, wanted({})).aboutLinks).toMatch(/linksNotTaken.*Ask the owner.*replacement\.links/)
    expect(s.lifecycle.previewRetirement(p.old.id, wanted({ links: [hours, circuit] }))).toMatchObject({ linksNotTaken: [] })
    expect(s.lifecycle.previewRetirement(p.old.id, wanted({ links: [hours, circuit] }))).not.toHaveProperty('aboutLinks')
    const { replacementId, linksNotTaken, aboutLinks } = s.lifecycle.retire(p.old.id, wanted({ notes: 'Break-in until 50 h', links: [{ ...hours, label: 'Engine hours' }] }))
    expect(linksNotTaken).toEqual([circuit])
    expect(aboutLinks).toContain('links of the new unit')
    expect(component(replacementId!)).toMatchObject({ notes: 'Break-in until 50 h', links: [{ ...hours, label: 'Engine hours' }] })
    expect(component(p.old.id)).toMatchObject({ status: 'retired', notes: 'Runs rich when cold', links: [hours, circuit] })
  })

  it('D128: leaves its documents with a unit that is replaced or retired, where any of them can be linked to the new one', () => {
    const p = port()
    const [label, sketch] = ['Label', 'Mounting sketch'].map((title) => {
      const id = s.id()
      s.catalog.documents.put(id, { title, type: 'photo', locator: 'Phone' })
      s.catalog.link('component', p.old.id, id)
      return id
    }) as [string, string]
    const both = [label, sketch].sort()
    expect(s.lifecycle.reviewRetirement(p.old.id).component.documentIds).toEqual(both)
    const { replacementId } = s.lifecycle.retire(p.old.id, { ...replace(p), expectedRevision: component(p.old.id).revision })
    expect(component(p.old.id)).toMatchObject({ status: 'retired', documentIds: both })
    expect(component(replacementId!).documentIds).toEqual([])
    s.catalog.link('component', replacementId!, sketch)
    expect(component(replacementId!).documentIds).toEqual([sketch])
    expect(component(p.old.id).documentIds).toEqual(both)
  })

  it('D06: refuses a replacement while a part is undecided', () => {
    const p = port()
    const input = replace(p)
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(p.old.id, { ...input, children: input.children!.slice(1) })).toThrow(refusal('reviewOutdated'))
    })
  })

  it.each([
    ['a blank name', { displayName: ' ' }, 'invalidInput'],
    ['no system', { systemIds: [] as string[] }, 'invalidInput'],
    ['an unknown model', { modelId: '00000000-0000-4000-8000-000000000000' }, 'missingReference']
  ])('D06, D08: a replacement with %s changes nothing', (_, replacement, code) => {
    const p = port()
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(p.old.id, replace(p, { replacement }))).toThrow(refusal(code))
    })
  })
})

describe('retirement and outstanding work (D07)', () => {
  /** An engine with a completed inspection, an overdue oil change and a pending repair. */
  const worn = () => {
    const modelId = model()
    recommend(modelId, terms('Change oil', 100))
    const old = engine('Port Engine', modelId, 900)
    const inspection = oneOff('Inspect mounts', old.id)
    complete(inspection)
    const repair = oneOff('Fix weep', old.id)
    s.enable()
    read(old.meterId, 1050)
    return { old, inspection, repair, oil: onlyTask(old.schedule).id }
  }
  const replaced = () => {
    const w = worn()
    const input = decisions(w.old.id, {}, { [w.oil]: 'cancel', [w.repair]: 'transfer' }, {})
    return { ...w, next: s.lifecycle.retire(w.old.id, input).replacementId! }
  }

  it('D07: the review lists both open tasks and every affected schedule', () => {
    const { old, repair, oil } = worn()
    const review = s.lifecycle.reviewRetirement(old.id)
    expect(review.tasks.map((t) => t.taskId).sort()).toEqual([oil, repair].sort())
    expect(review.schedules).toMatchObject([{ definitionId: old.schedule, componentId: old.id }])
  })

  it('D07: refuses to retire while outstanding work is undecided', () => {
    const { old, repair } = worn()
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(old.id, decisions(old.id, {}, { [repair]: 'transfer' }, {}))).toThrow(refusal('reviewOutdated'))
    })
  })

  it('D07: the original schedules are inactive and create no more work', () => {
    const { old } = replaced()
    expect(definition(old.schedule).status).toBe('retired')
    read(old.meterId, 1300)
    s.enable()
    expect(active(old.schedule)).toEqual([])
  })

  it('D07: the inspection stays completed on the old engine', () => {
    const { old, inspection } = replaced()
    expect(task(inspection)).toMatchObject({ state: 'completed', target: { id: old.id } })
  })

  it('D07: the canceled oil change stays searchable and advances nothing', () => {
    const { old, oil } = replaced()
    expect(task(oil)).toMatchObject({ state: 'canceled', cancellation: { reason: 'Component retired', action: 'retirement' } })
    expect(definition(old.schedule).schedule).toMatchObject({ usageAfterSkip: null, calendarAfterSkip: null })
  })

  it('D07: only the repair moves, still pending', () => {
    const { repair, next } = replaced()
    expect(s.db.all('SELECT id FROM tasks WHERE target_component_id = ?', next)).toEqual([{ id: repair }])
    expect(task(repair).state).toBe('pending')
  })

  it('D07: the new engine has the model\'s schedules without a baseline', () => {
    const { old, next } = replaced()
    const inherited = s.schedules.list({ componentId: next })
    expect(inherited).toMatchObject([
      {
        templateId: definition(old.schedule).templateId,
        status: 'active',
        schedule: { initial: { choice: 'unresolved' }, usageServiceId: null, calendarServiceId: null }
      }
    ])
    expect(due(inherited[0]!.id)).toBeNull()
  })

  it('D07: transferred recurring work gives the new schedule no credit when completed', () => {
    const w = worn()
    const { replacementId } = s.lifecycle.retire(w.old.id, decisions(w.old.id, {}, { [w.oil]: 'transfer', [w.repair]: 'cancel' }, {}))
    complete(w.oil)
    expect(task(w.oil)).toMatchObject({ state: 'completed', target: { id: replacementId } })
    const [inherited] = s.schedules.list({ componentId: replacementId! })
    expect(due(inherited!.id)).toBeNull()
  })

  it('D07: without a replacement, work can only be canceled', () => {
    const { old, repair, oil } = worn()
    unchangedBy(() => {
      expect(() => s.lifecycle.retire(old.id, decisions(old.id, {}, { [oil]: 'cancel', [repair]: 'transfer' }))).toThrow(
        refusal('invalidInput')
      )
    })
    s.lifecycle.retire(old.id, decisions(old.id, {}, { [oil]: 'cancel', [repair]: 'cancel' }))
    expect([task(oil).state, task(repair).state]).toEqual(['canceled', 'canceled'])
  })

  it('D07, D24: the review includes returned work, and retirement does not reactivate it', () => {
    const modelId = model()
    recommend(modelId, terms('Change oil', 100))
    const old = engine('Port Engine', modelId, 900)
    read(old.meterId, 950)
    const returned = s.tasks.createNext(old.schedule).task.id!
    s.tasks.returnToForecast(returned, task(returned).revision)
    expect(s.lifecycle.reviewRetirement(old.id).tasks).toMatchObject([{ taskId: returned, state: 'returned' }])
    s.lifecycle.retire(old.id, decisions(old.id, {}, { [returned]: 'cancel' }))
    s.enable()
    read(old.meterId, 1100)
    expect(task(returned).state).toBe('canceled')
    expect(active(old.schedule)).toEqual([])
  })
})

describe('minimum equipment record (D08)', () => {
  const pump = (change: object = {}) => unit('Freshwater pump', change)

  it('D08: accepts a pump with a name, a location and a system', () => {
    expect(component(pump())).toMatchObject({ displayName: 'Freshwater pump', locationId: room, systemIds: [system], modelId: null })
  })

  it.each([
    ['a blank name', { displayName: '  ' }],
    ['no location', { locationId: null }],
    ['no system', { systemIds: [] }]
  ])('D08: refuses a registration with %s', (_, change) => {
    unchangedBy(() => {
      expect(() => pump(change)).toThrow(refusal('invalidInput'))
    })
  })

  it('D08: refuses to remove the last system membership', () => {
    const id = pump()
    unchangedBy(() => {
      expect(() => s.catalog.components.put(id, { revision: 1, systemIds: [] })).toThrow(refusal('invalidInput'))
    })
  })

  it('D08: a parent\'s systems do not cover its part', () => {
    const parentComponentId = pump()
    expect(() => unit('Impeller', { parentComponentId, systemIds: [] })).toThrow(refusal('invalidInput'))
  })

  it('D08: refuses to delete a location in use', () => {
    pump()
    unchangedBy(() => {
      expect(() => s.catalog.remove('shipkeeperLocations', room, 1)).toThrow(refusal('inUse'))
    })
  })

  it('D08: allows a reassignment and a deletion in one transaction', () => {
    const id = pump()
    const lazarette = s.id()
    s.core.write(() => {
      s.catalog.locations.put(lazarette, { name: 'Lazarette' })
      s.catalog.components.put(id, { revision: 1, locationId: lazarette })
      s.catalog.remove('shipkeeperLocations', room, 1)
    })
    expect(component(id).locationId).toBe(lazarette)
  })

  it('D08, D32: adding the model later keeps the ID and tasks and adds its schedules', () => {
    const id = pump()
    const repair = oneOff('Fix weep', id)
    const before = task(repair)
    const modelId = model()
    recommend(modelId, terms('Replace impeller', 500))
    s.catalog.components.put(id, { revision: 1, modelId })
    expect(component(id)).toMatchObject({ id, modelId })
    expect(task(repair)).toEqual(before)
    expect(s.schedules.list({ componentId: id })).toHaveLength(1)
  })
})

describe('shared meters (D17)', () => {
  /** Oil last changed at 900 h (100 h), pump last serviced at 850 h (200 h). */
  const shared = () => {
    const port = unit('Port Engine')
    const meterId = meter('Port Engine Hours')
    const oil = recurring(port, terms('Change oil', 100), { meterId })
    const pump = recurring(unit('Raw water pump', { parentComponentId: port }), terms('Service pump', 200), { meterId })
    serviced(oil, 900)
    serviced(pump, 850)
    return { meterId, oil, pump }
  }

  it('D17: at 1,000 h the oil is due and the pump waits for 1,050 h', () => {
    const { meterId, oil, pump } = shared()
    read(meterId, 1000)
    expect(s.schedules.forecast(oil)).toMatchObject({ usageStatus: 'due', remainingUsage: 0, due: { usage: hours(1000) } })
    expect(s.schedules.forecast(pump)).toMatchObject({ usageStatus: 'upcoming', due: { usage: hours(1050) } })
  })

  it('D17: completing the oil change moves only the oil', () => {
    const { meterId, oil, pump } = shared()
    s.enable()
    read(meterId, 1000)
    complete(onlyTask(oil).id, meterId)
    expect([due(oil), due(pump)]).toEqual([1100, 1050])
  })

  it('D17: one reading raises work on every schedule it reaches', () => {
    const { meterId, oil, pump } = shared()
    s.enable()
    read(meterId, 1050)
    expect([onlyTask(oil).due!.usage, onlyTask(pump).due!.usage]).toEqual([hours(1000), hours(1050)])
  })

  it('D17: later readings leave the reading at service alone', () => {
    const { meterId, oil } = shared()
    read(meterId, 1000)
    const id = s.tasks.createNext(oil).task.id!
    complete(id, meterId)
    read(meterId, 1080)
    expect(task(id).completion!.reading).toMatchObject({ meterId, cumulativeReading: hours(1000) })
  })

  it('D17: renaming the meter keeps every reference', () => {
    const { meterId, oil, pump } = shared()
    s.meters.put(meterId, { revision: s.meters.get(meterId).revision, displayName: 'Port hours' })
    expect([definition(oil).meterId, definition(pump).meterId]).toEqual([meterId, meterId])
    expect([due(oil), due(pump)]).toEqual([1000, 1050])
  })

  it('D17: refuses to delete a meter in use', () => {
    const { meterId } = shared()
    unchangedBy(() => {
      expect(() => s.meters.remove(meterId, s.meters.get(meterId).revision)).toThrow(refusal('inUse'))
    })
  })

  it('D12, D17: with port at 920 h and starboard at 960 h, port service at 1,020 h advances only port', () => {
    const modelId = model()
    recommend(modelId, terms('Change oil', 100))
    const port = engine('Port Engine', modelId, 920)
    const starboard = engine('Starboard Engine', modelId, 960)
    expect([due(port.schedule), due(starboard.schedule)]).toEqual([1020, 1060])
    s.enable()
    read(port.meterId, 1020)
    complete(onlyTask(port.schedule).id, port.meterId)
    expect([due(port.schedule), due(starboard.schedule)]).toEqual([1120, 1060])
  })
})

describe('meters measure equipment (D17, D84)', () => {
  const measuring = (displayName: string, componentId: string, quantity: object = runtime) => {
    const id = s.id()
    s.meters.put(id, { displayName, componentId, quantity: quantity as never, sourceMode: 'manual' })
    return id
  }
  /** Port and starboard engines of one model, with a raw-water pump part on the port engine. */
  const twin = () => {
    const engines = model('3406E')
    recommend(engines, terms('Change oil', 250))
    const pumps = model('RW-1')
    recommend(pumps, terms('Replace impeller', 500))
    const port = unit('Port Engine', { modelId: engines })
    const starboard = unit('Starboard Engine', { modelId: engines })
    const pump = unit('Raw water pump', { modelId: pumps, parentComponentId: port })
    const [oil] = s.schedules.list({ componentId: port })
    const [impeller] = s.schedules.list({ componentId: pump })
    const [other] = s.schedules.list({ componentId: starboard })
    return { port, starboard, pump, oil: oil!.id, impeller: impeller!.id, other: other!.id }
  }

  it('D84: a meter linked to an engine binds its schedules and those of its parts', () => {
    const { port, oil, impeller, other } = twin()
    expect([definition(oil).meterId, definition(impeller).meterId, definition(other).meterId]).toEqual([null, null, null])
    const hoursId = measuring('Port Engine Hours', port)
    expect([definition(oil).meterId, definition(impeller).meterId]).toEqual([hoursId, hoursId])
    expect(definition(other).meterId).toBeNull()
  })

  it('D84: a schedule added later finds the meter at once', () => {
    const port = unit('Port Engine')
    const hoursId = measuring('Port Engine Hours', port)
    const belts = recurring(port, terms('Check belts', 100))
    expect(definition(belts)).toMatchObject({ meterId: hoursId, revision: 1 })
    const pump = unit('Raw water pump', { parentComponentId: port })
    expect(definition(recurring(pump, terms('Service pump', 200))).meterId).toBe(hoursId)
  })

  it("D84: a part's own meter comes before its parent's, even when it is added later, while nothing is counted", () => {
    const port = unit('Port Engine')
    const engineHours = measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { parentComponentId: port })
    const early = recurring(maker, terms('Flush membrane', 50))
    const counted = recurring(maker, terms('Clean strainer', 25))
    expect([definition(early).meterId, definition(counted).meterId]).toEqual([engineHours, engineHours])
    serviced(counted, 400)
    const makerHours = measuring('Watermaker Hours', maker)
    // The one with a service on the engine's hours keeps counting them.
    expect([definition(early).meterId, definition(counted).meterId]).toEqual([makerHours, engineHours])
    expect(definition(recurring(maker, terms('Replace filters', 100))).meterId).toBe(makerHours)
  })

  it('D84: a part moved to another engine, or taken off, leaves the old meter while nothing is counted on it', () => {
    const port = unit('Port Engine')
    const starboard = unit('Starboard Engine')
    const [portHours, starboardHours] = [measuring('Port Engine Hours', port), measuring('Starboard Engine Hours', starboard)]
    const pump = unit('Raw water pump', { parentComponentId: port })
    const fresh = recurring(pump, terms('Service pump', 200))
    const counted = recurring(pump, terms('Replace impeller', 500))
    serviced(counted, 900)
    s.catalog.components.put(pump, { revision: component(pump).revision, parentComponentId: starboard })
    expect([definition(fresh).meterId, definition(counted).meterId]).toEqual([starboardHours, portHours])
    s.catalog.components.put(pump, { revision: component(pump).revision, parentComponentId: null })
    expect([definition(fresh).meterId, definition(counted).meterId]).toEqual([null, portHours])
  })

  it('D84: a meter the owner chose stays, and choosing none goes back to the closest', () => {
    const port = unit('Port Engine')
    const engineHours = measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { parentComponentId: port })
    const makerHours = measuring('Watermaker Hours', maker)
    const flush = recurring(maker, terms('Flush membrane', 50), { meterId: engineHours })
    expect(definition(flush).meterId).toBe(engineHours)
    configure(flush, { priority: 'high' })
    s.catalog.components.put(maker, { revision: component(maker).revision, displayName: 'Watermaker (aft)' })
    expect(definition(flush).meterId).toBe(engineHours)
    configure(flush, { meterId: null })
    expect(definition(flush).meterId).toBe(makerHours)
  })

  const chosenFlag = (id: string) => s.db.get<{ c: number }>('SELECT meter_chosen AS c FROM definitions WHERE id = ?', id)!.c

  it('D84: a starting reading counts, so the schedule keeps its meter', () => {
    const port = unit('Port Engine')
    const engineHours = measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { parentComponentId: port })
    const flush = recurring(maker, terms('Flush membrane', 50))
    s.schedules.setBaseline(flush, definition(flush).revision, { choice: 'baseline', cumulativeReading: hours(300), usageQuality: 'actual' })
    measuring('Watermaker Hours', maker)
    expect(definition(flush).meterId).toBe(engineHours)
  })

  it('D84: a starting point that counts nothing returns the final revision', () => {
    const port = unit('Port Engine')
    measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { parentComponentId: port })
    const flush = recurring(maker, terms('Flush membrane', 50))
    s.schedules.setBaseline(flush, definition(flush).revision, { choice: 'baseline', cumulativeReading: hours(300), usageQuality: 'actual' })
    const makerHours = measuring('Watermaker Hours', maker)
    const result = s.schedules.setBaseline(flush, definition(flush).revision, { choice: 'dueNow' })
    expect(definition(flush)).toMatchObject({ meterId: makerHours, revision: result.revision })
  })

  it('D84: choosing the closest meter, or deleting the chosen one, hands the choice back', () => {
    const port = unit('Port Engine')
    const engineHours = measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { parentComponentId: port })
    const makerHours = measuring('Watermaker Hours', maker)
    const flush = recurring(maker, terms('Flush membrane', 50), { meterId: engineHours })
    expect(chosenFlag(flush)).toBe(1)
    configure(flush, { meterId: makerHours })
    expect(chosenFlag(flush)).toBe(0)
    configure(flush, { meterId: engineHours })
    s.meters.remove(engineHours, s.meters.get(engineHours).revision)
    expect(definition(flush).meterId).toBe(makerHours)
    expect(chosenFlag(flush)).toBe(0)
  })

  it('D34, D84: terms that count something else clear a chosen meter', () => {
    const engines = model('3406E')
    const template = recommend(engines, terms('Service gear', 250))
    const port = unit('Port Engine', { modelId: engines })
    const other = measuring('Generator Hours', unit('Generator'))
    const cyclesId = measuring('Port Engine Starts', port, { kind: 'cycles' })
    const [schedule] = s.schedules.list({ componentId: port })
    configure(schedule!.id, { meterId: other })
    expect(chosenFlag(schedule!.id)).toBe(1)
    const starts: ProcedureInput = { title: 'Service gear', calendar: null, usage: { quantity: { kind: 'cycles' } as never, interval: 500 } }
    s.lifecycle.changeProcedure({ templateId: template }, { expectedRevision: s.lifecycle.template(template).revision, procedure: starts, tasks: [] })
    expect(definition(schedule!.id).meterId).toBe(cyclesId)
    expect(chosenFlag(schedule!.id)).toBe(0)
  })

  it('D80, D84: a new model carries over a chosen meter and its starting reading, as the review shows', () => {
    const [a, b] = [model('WM-1'), model('WM-2')]
    const [from, to] = [recommend(a, terms('Flush membrane', 50)), recommend(b, terms('Flush membrane', 60))]
    const port = unit('Port Engine')
    measuring('Port Engine Hours', port)
    const generatorHours = measuring('Generator Hours', unit('Generator'))
    const maker = unit('Watermaker', { modelId: a, parentComponentId: port })
    const [old] = s.schedules.list({ componentId: maker })
    configure(old!.id, { meterId: generatorHours })
    s.schedules.setBaseline(old!.id, definition(old!.id).revision, { choice: 'baseline', cumulativeReading: hours(300), usageQuality: 'actual' })
    const review = s.lifecycle.reviewModelChange(maker, b)
    const promised = review.retiring[0]!.matches[0]!
    expect(promised).toMatchObject({ cumulativeReading: hours(300), due: { meterId: generatorHours } })
    s.lifecycle.changeModel(maker, { expectedRevision: component(maker).revision, modelId: b, matches: [{ definitionId: old!.id, templateId: to }] })
    const next = s.schedules.list({ componentId: maker }).find((d) => d.templateId === to)!
    expect(next.meterId).toBe(generatorHours)
    expect(chosenFlag(next.id)).toBe(1)
    expect(s.schedules.forecast(next.id).due).toEqual(promised.due)
    void from
  })

  it('D84: open work taken off its engine is left with no meter', () => {
    const port = unit('Port Engine')
    const engineHours = measuring('Port Engine Hours', port)
    const pump = unit('Raw water pump', { parentComponentId: port })
    const service = recurring(pump, terms('Service pump', 200))
    s.schedules.setBaseline(service, definition(service).revision, { choice: 'dueNow' })
    const open = s.tasks.createNext(service).task.id!
    expect(task(open).due!.meterId).toBe(engineHours)
    s.catalog.components.put(pump, { revision: component(pump).revision, parentComponentId: null })
    expect(definition(service).meterId).toBeNull()
    expect(task(open).due!.meterId).toBeNull()
  })

  it('D84: open work moves with a meter on which nothing is counted', () => {
    const port = unit('Port Engine')
    const engineHours = measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { parentComponentId: port })
    const flush = recurring(maker, terms('Flush membrane', 50))
    s.schedules.setBaseline(flush, definition(flush).revision, { choice: 'dueNow' })
    const open = s.tasks.createNext(flush).task.id!
    expect(task(open).due).toMatchObject({ meterId: engineHours, usage: null })
    const makerHours = measuring('Watermaker Hours', maker)
    expect(definition(flush).meterId).toBe(makerHours)
    expect(task(open).due).toMatchObject({ meterId: makerHours, usage: null })
    // The engine's meter no longer holds a due point, so it can be deleted.
    s.meters.remove(engineHours, s.meters.get(engineHours).revision)
  })

  it('D84: moving a part under a metered unit binds it', () => {
    const port = unit('Port Engine')
    const hoursId = measuring('Port Engine Hours', port)
    const pump = unit('Raw water pump')
    const service = recurring(pump, terms('Service pump', 200))
    expect(definition(service).meterId).toBeNull()
    s.catalog.components.put(pump, { revision: component(pump).revision, parentComponentId: port })
    expect(definition(service).meterId).toBe(hoursId)
  })

  it('D17, D84: a meter added to the wrong unit is deleted and added again, and the schedules follow', () => {
    const { port, starboard, oil, other } = twin()
    const wrong = measuring('Port Engine Hours', starboard)
    expect(definition(other).meterId).toBe(wrong)
    unchangedBy(() => {
      expect(() => s.meters.put(wrong, { revision: s.meters.get(wrong).revision, componentId: port })).toThrow(refusal('meterStaysWithEquipment'))
    })
    s.meters.remove(wrong, s.meters.get(wrong).revision)
    expect(definition(other).meterId).toBeNull()
    const right = measuring('Port Engine Hours', port)
    expect([definition(oil).meterId, definition(other).meterId]).toEqual([right, null])
  })

  it('D17: a meter whose readings a starting point holds cannot be deleted', () => {
    const { port, oil } = twin()
    const hoursId = measuring('Port Engine Hours', port)
    s.schedules.setBaseline(oil, definition(oil).revision, { choice: 'baseline', cumulativeReading: hours(500), usageQuality: 'actual' })
    unchangedBy(() => {
      expect(() => s.meters.remove(hoursId, s.meters.get(hoursId).revision)).toThrow(refusal('inUse'))
    })
  })

  it('D84: schedules for a system, a location or the vessel are bound only by hand', () => {
    const port = unit('Port Engine')
    measuring('Port Engine Hours', port)
    measuring('Log', unit('Speed log'), { kind: 'distance' })
    const id = s.id()
    s.schedules.put(id, { target: { kind: 'system', id: system }, ownProcedure: terms('Check mounts', 100) })
    const voyage = s.id()
    s.schedules.put(voyage, { target: { kind: 'vessel' }, ownProcedure: terms('Survey', 100) })
    expect([definition(id).meterId, definition(voyage).meterId]).toEqual([null, null])
  })

  it('D17: every meter measures a piece of equipment', () => {
    unchangedBy(() => {
      expect(() => s.meters.put(s.id(), { displayName: 'Log', quantity: { kind: 'distance' }, sourceMode: 'manual' })).toThrow(refusal('invalidInput'))
    })
  })

  it('D17: a unit has at most one meter of each kind', () => {
    const maker = unit('Watermaker')
    measuring('Watermaker Hours', maker)
    measuring('Watermaker Output', maker, { kind: 'volume' })
    unchangedBy(() => {
      expect(() => measuring('Second hours', maker)).toThrow(refusal('meterKindTaken'))
    })
    const other = meter('Spare hours')
    expect(() => s.meters.put(other, { revision: s.meters.get(other).revision, componentId: maker })).toThrow(refusal('meterStaysWithEquipment'))

  })

  it("D17: a replaced unit's meters move to the replacement, whose schedules find them", () => {
    const engines = model('3406E')
    recommend(engines, terms('Change oil', 250))
    const old = unit('Generator', { modelId: engines })
    const hoursId = measuring('Generator hours', old)
    const { replacementId } = s.lifecycle.retire(old, decisions(old, {}, {}, { serialNumber: 'G-2' }))
    expect(s.meters.get(hoursId).componentId).toBe(replacementId)
    const [oil] = s.schedules.list({ componentId: replacementId! })
    expect(oil!.meterId).toBe(hoursId)
    // Retiring without a replacement leaves them where they were.
    const spare = unit('Spare pump')
    const spareHours = measuring('Spare pump hours', spare)
    s.lifecycle.retire(spare, decisions(spare, {}))
    expect(s.meters.get(spareHours).componentId).toBe(spare)
  })

  it('D17: a unit with a meter cannot be deleted until the meter is', () => {
    const pump = unit('Bilge pump')
    const cycles = measuring('Bilge pump cycles', pump, { kind: 'cycles' })
    unchangedBy(() => {
      expect(() => s.catalog.remove('shipkeeperComponents', pump, component(pump).revision)).toThrow(refusal('inUse'))
    })
    s.meters.remove(cycles, s.meters.get(cycles).revision)
    s.catalog.remove('shipkeeperComponents', pump, component(pump).revision)
  })

  it("D84: a replaced part's schedules take its own meter, not its parent's", () => {
    const makers = model('WM-1')
    recommend(makers, terms('Replace filters', 100))
    const port = unit('Port Engine')
    measuring('Port Engine Hours', port)
    const maker = unit('Watermaker', { modelId: makers, parentComponentId: port })
    const own = measuring('Watermaker Hours', maker)
    const { replacementId } = s.lifecycle.retire(maker, decisions(maker, {}, {}, { serialNumber: 'WM-2' }))
    const [filters] = s.schedules.list({ componentId: replacementId! })
    expect(filters!.meterId).toBe(own)
  })

  it('D34, D84: the review shows the meter that new usage terms will bind', () => {
    const engines = model('3406E')
    const template = recommend(engines, terms('Inspect mounts', null, { kind: 'elapsed', interval: 1, unit: 'year' }))
    const port = unit('Port Engine', { modelId: engines })
    const hoursId = measuring('Port Engine Hours', port)
    const [schedule] = s.schedules.list({ componentId: port })
    expect(schedule!.meterId).toBeNull()
    const [impact] = s.lifecycle.reviewProcedure({ templateId: template }, terms('Inspect mounts', 250))
    expect(impact!.proposedDue.meterId).toBe(hoursId)
  })

  it('D34, D84: an open task given usage terms counts the meter the same save binds', () => {
    const engines = model('3406E')
    const template = recommend(engines, terms('Inspect mounts', null, { kind: 'elapsed', interval: 1, unit: 'year' }))
    const port = unit('Port Engine', { modelId: engines })
    const hoursId = measuring('Port Engine Hours', port)
    read(hoursId, 100)
    const [schedule] = s.schedules.list({ componentId: port })
    s.tasks.backfill(ann, { definitionId: schedule!.id, completion: { serviceDate: '2025-06-01', dateQuality: 'actual', reading: { meterId: hoursId, quality: 'actual', physicalReading: hours(100) } } })
    const open = s.tasks.createNext(schedule!.id).task.id!
    const procedure = terms('Inspect mounts', 250, { kind: 'elapsed', interval: 1, unit: 'year' })
    const [impact] = s.lifecycle.reviewProcedure({ templateId: template }, procedure)
    expect(impact).toMatchObject({ losesMeter: false, proposedDue: { meterId: hoursId } })
    s.lifecycle.changeProcedure(
      { templateId: template },
      { expectedRevision: s.lifecycle.template(template).revision, procedure, tasks: [{ taskId: open, revision: task(open).revision, action: 'apply' }] }
    )
    expect(definition(schedule!.id).meterId).toBe(hoursId)
    expect(task(open).due).toMatchObject({ meterId: hoursId, usage: impact!.proposedDue.usage })
    expect(task(open).due!.usage).not.toBeNull()
  })

  it('D34, D84: terms that count something else take the equipment\'s meter of that kind', () => {
    const engines = model('3406E')
    const template = recommend(engines, terms('Service gear', 250))
    const port = unit('Port Engine', { modelId: engines })
    const hoursId = measuring('Port Engine Hours', port)
    const cyclesId = measuring('Port Engine Starts', port, { kind: 'cycles' })
    const [schedule] = s.schedules.list({ componentId: port })
    expect(definition(schedule!.id).meterId).toBe(hoursId)
    const starts: ProcedureInput = { title: 'Service gear', calendar: null, usage: { quantity: { kind: 'cycles' } as never, interval: 500 } }
    const [impact] = s.lifecycle.reviewProcedure({ templateId: template }, starts)
    expect(impact).toMatchObject({ losesMeter: false, proposedDue: { meterId: cyclesId } })
    s.lifecycle.putTemplate(template, { revision: s.lifecycle.template(template).revision, procedure: starts })
    expect(definition(schedule!.id).meterId).toBe(cyclesId)
  })

  it('D84: a hose replaced as one-off work records the engine hours and moves no schedule', () => {
    const { port, oil, impeller } = twin()
    const hoursId = measuring('Port Engine Hours', port)
    serviced(oil, 1000)
    serviced(impeller, 900)
    read(hoursId, 1234)
    const hose = oneOff('Replace leaking hose', port)
    s.tasks.complete(ann, hose, task(hose).revision, {
      serviceDate: s.core.vesselDate(),
      dateQuality: 'actual',
      observationId: s.meters.get(hoursId).currentObservationId
    })
    expect(task(hose).completion!.reading).toMatchObject({ meterId: hoursId, cumulativeReading: hours(1234), quality: 'actual' })
    expect([due(oil), due(impeller)]).toEqual([1250, 1400])
  })
})

describe('inherited recommendations (D32)', () => {
  const fifteen = () => {
    const modelId = model()
    for (let n = 1; n <= 15; n++) recommend(modelId, terms(`Job ${n}`, n * 50))
    return { modelId, port: unit('Port Engine', { modelId }), starboard: unit('Starboard Engine', { modelId }) }
  }
  const ids = () => s.schedules.list().map((d) => d.id)

  it('D32: two engines of a model with 15 recommendations get 30 schedules and no work', () => {
    const { modelId, port, starboard } = fifteen()
    expect(s.lifecycle.templates(modelId)).toHaveLength(15)
    expect(s.schedules.list({ componentId: port })).toHaveLength(15)
    expect(s.schedules.list({ componentId: starboard })).toHaveLength(15)
    s.enable()
    expect(s.db.all('SELECT id FROM tasks')).toEqual([])
  })

  it('D32: retrying inheritance keeps the same 30 schedules', () => {
    const { port, starboard } = fifteen()
    const before = ids()
    s.core.write(() => {
      s.lifecycle.inherit(port)
      s.lifecycle.inherit(starboard)
    })
    expect(ids()).toEqual(before)
    expect(before).toHaveLength(30)
  })

  it('D32: a sixteenth recommendation makes 32', () => {
    const { modelId } = fifteen()
    recommend(modelId, terms('Job 16', 800))
    expect(ids()).toHaveLength(32)
  })

  it('D32: servicing one engine leaves the other\'s schedule alone', () => {
    const { port, starboard } = fifteen()
    const job = (id: string) => s.schedules.list({ componentId: id }).find((d) => d.procedure.title === 'Job 2')!
    const other = job(starboard)
    const { id } = job(port)
    configure(id, { meterId: meter('Port hours') })
    s.schedules.setBaseline(id, definition(id).revision, { choice: 'baseline', cumulativeReading: hours(500) })
    serviced(id, 600)
    expect(due(id)).toBe(700)
    expect(definition(other.id)).toEqual(other)
  })

  it('D32: a retired unit gains no schedule from a new recommendation', () => {
    const { modelId, port } = fifteen()
    s.lifecycle.retire(port, decisions(port, {}))
    recommend(modelId, terms('Job 16', 800))
    expect(s.schedules.list({ componentId: port })).toHaveLength(15)
  })
})

describe('strict inheritance (D33)', () => {
  /** Two engines last serviced at 920 h and 960 h on an inherited 250 h procedure. */
  const pair = () => {
    const modelId = model()
    const template = recommend(modelId, terms('Change oil', 250))
    return { template, port: engine('Port Engine', modelId, 920), starboard: engine('Starboard Engine', modelId, 960) }
  }
  const change = (template: string, every: number) =>
    s.lifecycle.putTemplate(template, { revision: s.lifecycle.template(template).revision, procedure: terms('Change oil', every) })

  it('D33: refuses a port-only interval and keeps 1,170 h and 1,210 h', () => {
    const { port, starboard } = pair()
    unchangedBy(() => {
      expect(() => configure(port.schedule, { ownProcedure: terms('Change oil', 200) })).toThrow(refusal('inheritedProcedure'))
    })
    expect([due(port.schedule), due(starboard.schedule)]).toEqual([1170, 1210])
  })

  it('D33: a 200 h model interval forecasts 1,120 h and 1,160 h', () => {
    const { template, port, starboard } = pair()
    change(template, 200)
    expect([due(port.schedule), due(starboard.schedule)]).toEqual([1120, 1160])
  })

  it('D33: the model edit keeps schedule IDs, meter bindings and service records', () => {
    const { template, port } = pair()
    const service = task(port.service!)
    change(template, 200)
    expect(s.schedules.list({ componentId: port.id })).toMatchObject([{ id: port.schedule, meterId: port.meterId }])
    expect(task(port.service!)).toEqual(service)
  })

  it('D33: an owner-authored schedule on the same unit keeps its own editable terms', () => {
    const { template, port } = pair()
    const own = recurring(port.id, terms('Wipe down', 50), { meterId: port.meterId })
    serviced(own, 920)
    change(template, 200)
    expect(due(own)).toBe(970)
    configure(own, { ownProcedure: terms('Wipe down', 60) })
    expect(due(own)).toBe(980)
  })
})

describe('model change review (D34)', () => {
  /** A shared 100 h interval. Port has assigned work due at 1,000 h. Starboard, last serviced at 960 h, has none. */
  const shared = () => {
    const modelId = model()
    const template = recommend(modelId, terms('Change oil', 100))
    const port = engine('Port Engine', modelId, 900)
    const starboard = engine('Starboard Engine', modelId, 960)
    s.enable()
    read(starboard.meterId, 970)
    read(port.meterId, 1000)
    const assigneeId = s.id()
    s.catalog.parties.put(assigneeId, { kind: 'person', displayName: 'Cora' })
    const { id: oil, revision } = onlyTask(port.schedule)
    s.tasks.put(oil, { revision, assigneeId, notes: 'Buy filter' })
    return { template, port, starboard, oil, assigneeId }
  }
  const to = (every: number) => terms('Change oil', every)
  const confirm = (template: string, oil: string, action: 'apply' | 'keep') =>
    s.lifecycle.changeProcedure(
      { templateId: template },
      {
        expectedRevision: s.lifecycle.template(template).revision,
        procedure: to(150),
        tasks: [{ taskId: oil, revision: task(oil).revision, action }]
      }
    )

  it('D34: previews 1,050 h for port and 1,110 h for starboard, then changes nothing', () => {
    const { template, port, starboard, oil, assigneeId } = shared()
    unchangedBy(() => {
      const review = s.lifecycle.reviewProcedure({ templateId: template }, to(150))
      const by = Object.fromEntries(review.map((i) => [i.definitionId, i]))
      expect(by[port.schedule]).toMatchObject({
        target: { id: port.id },
        currentDue: { usage: hours(1000) },
        proposedDue: { usage: hours(1050) },
        wouldBeDue: false,
        task: { taskId: oil, state: 'pending', assigneeId, notes: 'Buy filter' }
      })
      expect(by[starboard.schedule]).toMatchObject({
        currentDue: { usage: hours(1060) },
        proposedDue: { usage: hours(1110) },
        task: null
      })
    })
  })

  it('D34: highlights work the new terms would make due at once', () => {
    const { template, port, starboard } = shared()
    const review = s.lifecycle.reviewProcedure({ templateId: template }, to(50))
    const by = Object.fromEntries(review.map((i) => [i.definitionId, i.wouldBeDue]))
    expect(by).toEqual({ [port.schedule]: true, [starboard.schedule]: false })
  })

  it('D34: marks work that is due now under the current terms as well as the new ones', () => {
    const { template, port, starboard } = shared()
    const review = s.lifecycle.reviewProcedure({ templateId: template }, to(50))
    const by = Object.fromEntries(review.map((i) => [i.definitionId, [i.isDue, i.wouldBeDue]]))
    expect(by).toEqual({ [port.schedule]: [true, true], [starboard.schedule]: [false, false] })
  })

  it('D34: new wording alone saves without a review, and reaches open work with the old wording', () => {
    const { template, port, oil } = shared()
    const due = task(oil).due
    const reworded = { ...to(100), title: 'Change oil and filter', description: 'Warm the engine first.' }
    s.lifecycle.putTemplate(template, { revision: s.lifecycle.template(template).revision, procedure: reworded })
    expect(task(oil)).toMatchObject({ title: 'Change oil and filter', description: 'Warm the engine first.', due, notes: 'Buy filter' })
    expect(due!.usage).toBe(hours(1000))
    // Through the review operation too, with no decisions to give.
    s.lifecycle.changeProcedure({ templateId: template }, { expectedRevision: s.lifecycle.template(template).revision, procedure: { ...reworded, title: 'Oil and filter' } })
    expect(task(oil).title).toBe('Oil and filter')
    expect(definition(port.schedule).procedure.title).toBe('Oil and filter')
  })

  it('D34: refuses to save without a decision for the affected work', () => {
    const { template } = shared()
    const { revision } = s.lifecycle.template(template)
    unchangedBy(() => {
      expect(() => s.lifecycle.putTemplate(template, { revision, procedure: to(150) })).toThrow(refusal('needsImpactReview'))
      expect(() =>
        s.lifecycle.changeProcedure({ templateId: template }, { expectedRevision: revision, procedure: to(150) })
      ).toThrow(refusal('reviewOutdated'))
    })
  })

  it('D34: asks for a new review when someone changed the work meanwhile', () => {
    const { template, oil } = shared()
    const reviewed = task(oil).revision
    s.tasks.put(oil, { revision: reviewed, notes: 'Filter bought' })
    unchangedBy(() => {
      expect(() =>
        s.lifecycle.changeProcedure(
          { templateId: template },
          {
            expectedRevision: s.lifecycle.template(template).revision,
            procedure: to(150),
            tasks: [{ taskId: oil, revision: reviewed, action: 'apply' }]
          }
        )
      ).toThrow(refusal('reviewOutdated'))
    })
  })

  it.each([
    ['keep', 1000],
    ['apply', 1050]
  ] as const)('D34: %s leaves the same assigned port task due at %i h', (action, expected) => {
    const { template, port, starboard, oil, assigneeId } = shared()
    confirm(template, oil, action)
    expect(onlyTask(port.schedule)).toMatchObject({ id: oil, assigneeId, notes: 'Buy filter', due: { usage: hours(expected) } })
    expect(due(starboard.schedule)).toBe(1110)
  })

  it.each(['keep', 'apply'] as const)('D34: after %s, completing port at 1,010 h forecasts 1,160 h', (action) => {
    const { template, port, oil } = shared()
    confirm(template, oil, action)
    read(port.meterId, 1010)
    complete(oil, port.meterId)
    expect(due(port.schedule)).toBe(1160)
  })

  it('D11, D34: skipping a kept occurrence uses the revised interval for the next cycle', () => {
    const { template, port, oil } = shared()
    confirm(template, oil, 'keep')
    s.tasks.cancel(oil, task(oil).revision, { action: 'skip', reason: 'Laid up' })
    expect(due(port.schedule)).toBe(1150)
  })

  it('D34: raises work at once when shorter terms make it due', () => {
    const modelId = model()
    const template = recommend(modelId, to(100))
    const port = engine('Port Engine', modelId, 900)
    s.enable()
    read(port.meterId, 960)
    expect(active(port.schedule)).toEqual([])
    s.lifecycle.putTemplate(template, { revision: 1, procedure: to(50) })
    expect(onlyTask(port.schedule).due!.usage).toBe(hours(950))
  })

  it('D34: never changes completed work', () => {
    const { template, port, oil } = shared()
    complete(oil, port.meterId)
    const before = task(oil)
    s.lifecycle.putTemplate(template, {
      revision: s.lifecycle.template(template).revision,
      procedure: { ...to(150), title: 'Change oil and filter' }
    })
    expect(task(oil)).toEqual(before)
    expect(due(port.schedule)).toBe(1150)
  })
})

describe('model variants (D35)', () => {
  const variants = () => {
    const make = (variant: string, every: number, name: string) => {
      const modelId = model('D100', variant)
      const manual = s.id()
      s.catalog.documents.put(manual, { title: `${variant} manual`, type: 'manual', sourceKind: 'external', locator: variant })
      s.catalog.link('model', modelId, manual)
      const template = recommend(modelId, terms('Change oil', every))
      return { modelId, manual, template, unit: engine(name, modelId, 900) }
    }
    return { a: make('Keel cooled', 100, 'Port Engine'), b: make('Raw water', 200, 'Starboard Engine') }
  }

  it('D35: each variant has its own manual and interval', () => {
    const { a, b } = variants()
    expect([due(a.unit.schedule), due(b.unit.schedule)]).toEqual([1000, 1100])
    expect(s.catalog.models.get(a.modelId)).toMatchObject({ modelNumber: 'D100', variant: 'Keel cooled', manualIds: [a.manual] })
    expect(s.catalog.models.get(b.modelId)).toMatchObject({ modelNumber: 'D100', variant: 'Raw water', manualIds: [b.manual] })
  })

  it('D35: changing the first variant\'s interval leaves the second alone', () => {
    const { a, b } = variants()
    const before = [s.catalog.models.get(b.modelId), s.lifecycle.template(b.template), definition(b.unit.schedule)]
    s.lifecycle.putTemplate(a.template, { revision: 1, procedure: terms('Change oil', 150) })
    expect(due(a.unit.schedule)).toBe(1050)
    expect([s.catalog.models.get(b.modelId), s.lifecycle.template(b.template), definition(b.unit.schedule)]).toEqual(before)
    expect(due(b.unit.schedule)).toBe(1100)
  })

  it('D35: a new recommendation on one variant is not copied to the other', () => {
    const { a, b } = variants()
    recommend(a.modelId, terms('Check zincs', 50))
    expect(s.schedules.list({ componentId: a.unit.id })).toHaveLength(2)
    expect(s.schedules.list({ componentId: b.unit.id })).toHaveLength(1)
  })

  it('D35: one document can be linked to both variants', () => {
    const { a, b } = variants()
    s.catalog.link('model', b.modelId, a.manual)
    expect(s.catalog.models.get(a.modelId).manualIds).toEqual([a.manual])
    expect(s.catalog.models.get(b.modelId).manualIds.sort()).toEqual([a.manual, b.manual].sort())
  })
})

describe('changing a model (D80)', () => {
  /** An engine serviced at 920 h on a 100 h recommendation, and a variant recommending 150 h. */
  const misidentified = () => {
    const wrong = model('D100', 'A')
    const right = model('D100', 'B')
    const wrongTemplate = recommend(wrong, terms('Change oil', 100))
    const rightTemplate = recommend(right, terms('Change oil', 150))
    return { wrong, right, wrongTemplate, rightTemplate, port: engine('Port Engine', wrong, 920) }
  }
  type Case = ReturnType<typeof misidentified>
  const change = (c: Case, modelId: string | null, matches: Array<{ definitionId: string; templateId: string }> = []) => {
    const review = s.lifecycle.reviewModelChange(c.port.id, modelId)
    s.lifecycle.changeModel(c.port.id, {
      expectedRevision: review.revision,
      modelId,
      matches,
      tasks: review.retiring.flatMap((r) =>
        r.task ? [{ taskId: r.task.taskId, revision: r.task.revision, action: 'cancel' as const }] : []
      )
    })
  }
  const toRight = (c: Case, matched = true) =>
    change(c, c.right, matched ? [{ definitionId: c.port.schedule, templateId: c.rightTemplate }] : [])
  const from = (c: Case, templateId: string) =>
    s.schedules.list({ componentId: c.port.id }).find((d) => d.templateId === templateId)!

  it('D80: the review shows what retires and what the new model supplies', () => {
    const c = misidentified()
    unchangedBy(() => {
      expect(s.lifecycle.reviewModelChange(c.port.id, c.right)).toMatchObject({
        retiring: [{ definitionId: c.port.schedule, cumulativeReading: hours(920), task: null }],
        incoming: [{ templateId: c.rightTemplate, reactivates: null }]
      })
    })
  })

  it('D80: the old schedule is retired with its service intact', () => {
    const c = misidentified()
    const service = task(c.port.service!)
    toRight(c)
    expect(definition(c.port.schedule)).toMatchObject({ status: 'retired', templateId: c.wrongTemplate })
    expect(task(c.port.service!)).toEqual(service)
    expect(component(c.port.id).modelId).toBe(c.right)
  })

  it('D80: matched, the new schedule forecasts 1,070 h from an explicit baseline', () => {
    const c = misidentified()
    toRight(c)
    const next = from(c, c.rightTemplate)
    expect(due(next.id)).toBe(1070)
    expect(next).toMatchObject({
      meterId: c.port.meterId,
      schedule: { initial: { choice: 'baseline', cumulativeReading: hours(920), usageQuality: 'actual' }, usageServiceId: null }
    })
  })

  it('D80: unmatched, the new schedule is unresolved', () => {
    const c = misidentified()
    toRight(c, false)
    const next = from(c, c.rightTemplate)
    expect(due(next.id)).toBeNull()
    expect(next.schedule.initial.choice).toBe('unresolved')
  })

  it.each([true, false])('D80: history counts one service when matched is %s', (matched) => {
    const c = misidentified()
    toRight(c, matched)
    expect(completed()).toEqual([c.port.service])
  })

  it('D80: a match carries the date, the reading and their estimated quality', () => {
    const both = (every: number) => terms('Change oil', every, { kind: 'elapsed', interval: 1, unit: 'year' })
    const right = model('D100', 'B')
    const template = recommend(right, both(150))
    const wrong = model('D100', 'A')
    recommend(wrong, both(100))
    const port = engine('Port Engine', wrong)
    serviced(port.schedule, 920, '2026-06-01', 'estimated')
    s.lifecycle.changeModel(port.id, {
      expectedRevision: component(port.id).revision,
      modelId: right,
      matches: [{ definitionId: port.schedule, templateId: template }]
    })
    const next = s.schedules.list({ componentId: port.id }).find((d) => d.templateId === template)!
    expect(s.schedules.forecast(next.id).due).toMatchObject({
      date: '2027-06-01',
      dateQuality: 'estimated',
      usage: hours(1070),
      usageQuality: 'estimated'
    })
  })

  it('D80: a reading does not carry over to a schedule that measures something else', () => {
    const c = misidentified()
    const other = model('D100', 'C')
    const template = recommend(other, {
      title: 'Change oil',
      usage: { quantity: { kind: 'cycles' }, interval: 100 }
    })
    change(c, other, [{ definitionId: c.port.schedule, templateId: template }])
    expect(from(c, template)).toMatchObject({ meterId: null, schedule: { initial: { cumulativeReading: null } } })
    expect(due(from(c, template).id)).toBeNull()
  })

  it('D80: outstanding work is canceled only with confirmation', () => {
    const c = misidentified()
    s.enable()
    read(c.port.meterId, 1020)
    const { id: oil } = onlyTask(c.port.schedule)
    unchangedBy(() => {
      expect(() =>
        s.lifecycle.changeModel(c.port.id, { expectedRevision: component(c.port.id).revision, modelId: c.right })
      ).toThrow(refusal('reviewOutdated'))
    })
    toRight(c)
    expect(task(oil)).toMatchObject({ state: 'canceled', definitionId: c.port.schedule, completion: null })
    expect(active(c.port.schedule)).toEqual([])
  })

  it('D80: returning to the first model reactivates its schedule, history and settings', () => {
    const c = misidentified()
    configure(c.port.schedule, { usageLead: hours(20), priority: 'high' })
    toRight(c, false)
    change(c, c.wrong)
    expect(from(c, c.wrongTemplate)).toMatchObject({
      id: c.port.schedule,
      status: 'active',
      meterId: c.port.meterId,
      usageLead: hours(20),
      priority: 'high'
    })
    expect(due(c.port.schedule)).toBe(1020)
    expect(from(c, c.rightTemplate).status).toBe('retired')
    expect(s.schedules.list({ componentId: c.port.id })).toHaveLength(2)
  })

  it('D80: returning with a match uses service done in between', () => {
    const c = misidentified()
    toRight(c)
    const between = from(c, c.rightTemplate).id
    serviced(between, 1060, '2026-12-01')
    expect(due(between)).toBe(1210)
    change(c, c.wrong, [{ definitionId: between, templateId: c.wrongTemplate }])
    expect(due(c.port.schedule)).toBe(1160)
    expect(completed()).toHaveLength(2)
  })

  it('D80: clearing the model retires its schedules', () => {
    const c = misidentified()
    change(c, null)
    expect(component(c.port.id).modelId).toBeNull()
    expect(s.schedules.list({ componentId: c.port.id })).toMatchObject([{ id: c.port.schedule, status: 'retired' }])
  })

  describe('removing a recommendation', () => {
    it('D80: retires its schedules and keeps their history and reference', () => {
      const c = misidentified()
      s.lifecycle.removeTemplate(c.wrongTemplate, { expectedRevision: 1 })
      expect(s.lifecycle.templates(c.wrong)).toEqual([])
      expect(definition(c.port.schedule)).toMatchObject({
        status: 'retired',
        templateId: c.wrongTemplate,
        procedure: { title: 'Change oil' }
      })
      expect(completed()).toEqual([c.port.service])
    })

    it('D80: cancels outstanding work only with confirmation', () => {
      const c = misidentified()
      s.enable()
      read(c.port.meterId, 1020)
      const { id: oil, revision } = onlyTask(c.port.schedule)
      expect(s.lifecycle.reviewRemoval(c.wrongTemplate)).toMatchObject({
        definitions: [c.port.schedule],
        tasks: [{ taskId: oil }]
      })
      unchangedBy(() => {
        expect(() => s.lifecycle.removeTemplate(c.wrongTemplate, { expectedRevision: 1 })).toThrow(refusal('reviewOutdated'))
      })
      s.lifecycle.removeTemplate(c.wrongTemplate, { expectedRevision: 1, tasks: [{ taskId: oil, revision, action: 'cancel' }] })
      expect(task(oil)).toMatchObject({ state: 'canceled', completion: null })
    })
  })
})
