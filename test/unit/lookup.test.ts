import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OPERATIONS } from '../../src/api/operations.js'
import { checkResponse } from '../../src/api/validate.js'
import { Boat, HOUR, ann, runtime, vessel } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => void (boat = new Boat('2027-01-15T12:00:00Z')))
afterEach(() => {
  expect(boat.errors).toEqual([])
  boat.dispose()
})
const on = (id: string) => ({ kind: 'component' as const, id })
/** Runs an operation as a client does, and checks the answer against the contract. */
const ask = (id: string, args: object): any => {
  const operation = OPERATIONS.find((o) => o.id === id)!
  const answer = operation.run({ services: boat.services, caller: ann }, args)
  checkResponse(operation, answer)
  return answer
}
const titles = (section: any) => section.items.map((i: any) => i.title ?? i.displayName)

describe('everything about one unit (D103)', () => {
  const fit = () => {
    const room = boat.create('shipkeeperLocations', { name: 'Engine Room' })
    const aft = boat.create('shipkeeperLocations', { name: 'Aft', parentLocationId: room })
    const propulsion = boat.create('shipkeeperSystems', { name: 'Propulsion' })
    const water = boat.create('shipkeeperSystems', { name: 'Raw Water', parentSystemId: propulsion })
    const model = boat.create('shipkeeperModels', { manufacturer: 'Tidewell', modelNumber: 'P20' })
    const manual = boat.create('shipkeeperDocuments', { title: 'P20 manual', type: 'manual', sourceKind: 'external', locator: 'Shelf' })
    boat.services.catalog.link('model', model, manual)
    boat.create('shipkeeperTemplates', { modelId: model, procedure: { title: 'Replace impeller', usage: { quantity: runtime, interval: 100 * HOUR } } })
    const engine = boat.create('shipkeeperComponents', { displayName: 'Port Engine', locationId: room, systemIds: [propulsion] })
    const pump = boat.create('shipkeeperComponents', { displayName: 'Raw Water Pump', modelId: model, parentComponentId: engine, locationId: aft, systemIds: [water], serialNumber: 'P-7', installedOn: '2020-05-01' })
    const impeller = boat.create('shipkeeperComponents', { displayName: 'Impeller', parentComponentId: pump, locationId: aft, systemIds: [water] })
    const meter = boat.meter({ componentId: engine, displayName: 'Engine hours', sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    return { engine, pump, impeller, meter, model }
  }

  it('gathers its place, parts, work, meters and documents', () => {
    const { engine, pump, impeller, meter } = fit()
    const invoice = boat.create('shipkeeperDocuments', { title: 'Invoice 7', type: 'invoice', sourceKind: 'external', locator: 'Binder' })
    boat.past({ serviceDate: '2026-05-01', dateQuality: 'actual', documentIds: [invoice] }, { title: 'New shaft seal', target: on(pump) })
    boat.past({ serviceDate: '2026-06-01', dateQuality: 'actual' }, { title: 'New vanes', target: on(impeller) })
    boat.create('shipkeeperTasks', { title: 'Trace the drip', target: on(pump) })
    boat.create('shipkeeperTasks', { title: 'Paint the block', target: on(engine) })
    const all = ask('getEquipmentOverview', { componentId: pump })
    expect(all.unit).toMatchObject({ displayName: 'Raw Water Pump', serialNumber: 'P-7', manufacturer: 'Tidewell', location: 'Engine Room > Aft', systems: ['Propulsion > Raw Water'], installedOn: '2020-05-01', status: 'installed' })
    expect(all.partOf.map((u: any) => u.displayName)).toEqual(['Port Engine'])
    expect(all.parts).toMatchObject({ total: 1, items: [{ id: impeller }] })
    expect(titles(all.openTasks)).toEqual(['Trace the drip'])
    expect(titles(all.services)).toEqual(['New vanes', 'New shaft seal'])
    expect(titles(all.comingUp)).toEqual(['Replace impeller'])
    // The pump has no meter of its own. Its schedule counts by that of the engine.
    expect(all.meters).toMatchObject([{ id: meter, componentName: 'Port Engine', path: 'propulsion.port.runTime' }])
    expect(titles(all.documents)).toEqual(['P20 manual', 'Invoice 7'])
    expect(all).not.toHaveProperty('replaced')
    expect(titles(ask('getEquipmentOverview', { componentId: pump, includeSubcomponents: false }).services)).toEqual(['New shaft seal'])
  })

  it('D106: shows open work on its systems and on the units it is part of, and keeps it apart from its own', () => {
    const { engine, pump, impeller } = fit()
    const { catalog, lifecycle } = boat.services
    const [water] = catalog.components.get(pump).systemIds
    const { parentSystemId } = catalog.systems.get(water!)
    const other = boat.create('shipkeeperSystems', { name: 'Fresh Water' })
    boat.create('shipkeeperTasks', { title: 'Trace the drip', target: on(pump) })
    boat.create('shipkeeperTasks', { title: 'Trim the vanes', target: on(impeller) })
    boat.create('shipkeeperTasks', { title: 'Fit the new pump', target: { kind: 'system', id: water }, due: { date: '2027-01-10' } })
    boat.create('shipkeeperTasks', { title: 'Paint the block', target: on(engine), due: { date: '2027-01-15' } })
    boat.create('shipkeeperTasks', { title: 'Align the shaft', target: { kind: 'system', id: parentSystemId } })
    boat.create('shipkeeperTasks', { title: 'Flush the tank', target: { kind: 'system', id: other } })
    boat.create('shipkeeperTasks', { title: 'Wash the deck', target: vessel })
    const all = ask('getEquipmentOverview', { componentId: pump })
    expect([all.openTasks.total, all.relatedOpenTasks.total]).toEqual([2, 3])
    expect(titles(all.openTasks).sort()).toEqual(['Trace the drip', 'Trim the vanes'])
    expect(titles(all.relatedOpenTasks)).toEqual(['Fit the new pump', 'Paint the block', 'Align the shaft'])
    expect(all.relatedOpenTasks.about).toContain('Not on this unit itself')
    expect(all.relatedOpenTasks.items[0]).toMatchObject({ targetKind: 'system', targetId: water, targetName: 'Raw Water' })
    expect(ask('getEquipmentOverview', { componentId: pump, limit: 1 }).relatedOpenTasks).toMatchObject({ total: 3, items: [{ title: 'Fit the new pump' }] })
    // The unit is gone, and the task to fit its replacement is still open.
    const tasks = boat.services.queries.work({ target: on(pump) as never }).items.map(({ task }) => ({ taskId: task.id, revision: task.revision, action: 'cancel' }))
    lifecycle.retire(pump, {
      expectedRevision: catalog.components.get(pump).revision, tasks,
      children: [{ componentId: impeller, revision: catalog.components.get(impeller).revision, action: 'retire' }]
    } as never)
    const gone = ask('getEquipmentOverview', { componentId: pump })
    expect(gone).toMatchObject({ unit: { status: 'retired' }, openTasks: { total: 0 } })
    expect(gone.relatedOpenTasks.total).toBe(3)
    expect(titles(gone.relatedOpenTasks)).toEqual(['Fit the new pump', 'Paint the block', 'Align the shaft'])
  })

  it('caps every section and says how many there are', () => {
    const { pump } = fit()
    for (let i = 0; i < 15; i++) boat.past({ serviceDate: `2026-05-${10 + i}`, dateQuality: 'actual' }, { title: `Service ${i}`, target: on(pump) })
    const { services } = ask('getEquipmentOverview', { componentId: pump })
    expect([services.total, services.items.length, services.items[0].title]).toEqual([15, 10, 'Service 14'])
    expect(ask('getEquipmentOverview', { componentId: pump, limit: 2 }).services.items).toHaveLength(2)
  })

  it('works for a retired unit, and leads to the one that replaced it and back', () => {
    const { pump, impeller } = fit()
    const { catalog, lifecycle } = boat.services
    boat.past({ serviceDate: '2026-05-01', dateQuality: 'actual' }, { title: 'New shaft seal', target: on(pump) })
    lifecycle.retire(pump, {
      expectedRevision: catalog.components.get(pump).revision, removedOn: '2026-12-01',
      children: [{ componentId: impeller, revision: catalog.components.get(impeller).revision, action: 'transfer' }],
      replacement: { displayName: 'New Pump' }
    } as never)
    const old = ask('getEquipmentOverview', { componentId: pump })
    expect(old).toMatchObject({ unit: { status: 'retired', removedOn: '2026-12-01' }, replacedBy: { displayName: 'New Pump', status: 'installed' }, services: { total: 1 }, comingUp: { total: 0 } })
    const now = ask('getEquipmentOverview', { componentId: old.replacedBy.id })
    expect(now).toMatchObject({ replaced: { id: pump, displayName: 'Raw Water Pump' }, services: { total: 0 }, parts: { total: 1 } })
    expect(() => ask('getEquipmentOverview', { componentId: '00000000-0000-4000-8000-000000000000' })).toThrow(/No /)
  })
})

describe('one search over everything (D103)', () => {
  it('looks at every kind of record in every state', async () => {
    const pump = boat.component('Bilge Pump')
    const old = boat.component('Old Bilge Pump')
    boat.services.lifecycle.retire(old, { expectedRevision: boat.services.catalog.components.get(old).revision })
    boat.create('shipkeeperTasks', { title: 'Check the float', target: on(pump), notes: 'Sticks when cold' })
    boat.past({ dateQuality: 'unknown', notes: 'The pump ran dry' }, { title: 'New hose', target: vessel })
    const paint = boat.create('shipkeeperTasks', { title: 'Paint', target: on(pump) })
    boat.services.tasks.cancel(paint, boat.task(paint).revision, { reason: 'Pump is plastic' })
    boat.create('shipkeeperDocuments', { title: 'Pump leaflet', type: 'manual', sourceKind: 'external', locator: 'Shelf' })
    const flush = boat.schedule({ title: 'Flush the pump', description: 'Use vinegar', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })
    boat.services.schedules.setBaseline(flush, 1, { choice: 'dueNow' } as never)
    const all = ask('searchEverything', { search: 'PUMP' })
    expect(titles(all.equipment)).toEqual(['Bilge Pump', 'Old Bilge Pump'])
    expect(titles(all.openTasks)).toEqual(['Check the float'])
    expect(all.services.items).toMatchObject([{ title: 'New hose', foundIn: [{ field: 'completion.notes', text: 'The pump ran dry' }] }])
    expect(titles(all.canceledTasks)).toEqual(['Paint'])
    expect(titles(all.schedules)).toEqual(['Flush the pump'])
    expect(ask('searchEverything', { search: 'pump vinegar' }).schedules.items).toMatchObject([{ id: flush, foundIn: [{ field: 'description', text: 'Use vinegar' }] }])
    expect(titles(all.documents)).toEqual(['Pump leaflet'])
    expect(all.total).toBe(7)
    expect(all).not.toHaveProperty('words')
  })

  it('finds a task that went back to the forecast, which no list of tasks shows', async () => {
    const schedule = boat.schedule({ title: 'Renew the raft', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })
    boat.services.schedules.setBaseline(schedule, 1, { choice: 'baseline', date: '2026-10-01' } as never)
    await boat.enable()
    const { id } = boat.services.tasks.createNext(schedule, {}).task as { id: string }
    boat.services.tasks.returnToForecast(id, boat.task(id).revision)
    expect(ask('searchEverything', { search: 'raft' }).returnedTasks).toMatchObject({ total: 1, items: [{ id, state: 'returned' }] })
  })

  it('keeps to the limit, and says which word finds nothing', () => {
    for (let i = 0; i < 12; i++) boat.create('shipkeeperTasks', { title: `Zinc ${i}`, target: vessel })
    expect(ask('searchEverything', { search: 'zinc', limit: 3 }).openTasks).toMatchObject({ total: 12, items: [{}, {}, {}] })
    expect(ask('searchEverything', { search: 'zinc gremlin' })).toMatchObject({ total: 0, words: [{ word: 'zinc', total: 12 }, { word: 'gremlin', total: 0 }] })
    expect(() => ask('searchEverything', { search: '  ' })).toThrow(/at least one word/)
    expect(() => ask('searchEverything', { search: 'a b c d e f g h i' })).toThrow(/at most 8 words/)
  })
})
