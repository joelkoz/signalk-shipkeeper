import { afterEach, beforeEach, expect, it } from 'vitest'
import { listQuery } from '../../src/api/validate.js'
import { Briefs } from '../../src/service/briefs.js'
import { Boat, vessel } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => void (boat = new Boat('2027-01-15T12:00:00Z')))
afterEach(() => boat.dispose())
const names = (type: Parameters<Boat['services']['list']>[0], query: object = {}) =>
  boat.services.list(type, query as never).map((r: any) => r.displayName ?? r.name ?? r.title ?? r.modelNumber ?? r.procedure.title)

it('D102: narrows the record lists, which stay complete without a filter', () => {
  const { create, services } = Object.assign(boat, { create: boat.create.bind(boat) })
  const model = create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
  create('shipkeeperModels', { manufacturer: 'Tidewell', modelNumber: 'P20' })
  const yard = create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  create('shipkeeperParties', { kind: 'person', displayName: 'Sam Rivera' })
  const engine = boat.component('Port Engine', { modelId: model, serialNumber: 'SN-1' })
  const pump = boat.component('Raw Water Pump', { parentComponentId: engine })
  const old = boat.component('Old Pump')
  services.lifecycle.retire(old, { expectedRevision: services.catalog.components.get(old).revision })
  const manual = create('shipkeeperDocuments', { title: 'Service manual', type: 'Manual', sourceKind: 'external', locator: 'Shelf' })
  services.catalog.link('model', model, manual)
  const invoice = create('shipkeeperDocuments', { title: 'Invoice 7', type: 'invoice', partyId: yard, sourceKind: 'external', locator: 'Binder' })
  boat.past({ dateQuality: 'unknown', documentIds: [invoice] }, { title: 'Replace seal', target: { kind: 'component', id: pump } })
  create('shipkeeperTasks', { title: 'Wash', target: vessel })
  boat.meter({ componentId: engine, displayName: 'Engine hours' })
  boat.schedule({ title: 'Renew registration', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })

  expect(names('shipkeeperComponents')).toEqual(['Old Pump', 'Port Engine', 'Raw Water Pump'])
  expect(names('shipkeeperComponents', { search: 'pump' })).toEqual(['Old Pump', 'Raw Water Pump'])
  expect(names('shipkeeperComponents', { search: 'pump', status: 'retired' })).toEqual(['Old Pump'])
  const { systemIds, locationId } = services.catalog.components.get(engine)
  expect(names('shipkeeperComponents', { systemId: systemIds[0], locationId, status: 'installed' })).toEqual(['Port Engine', 'Raw Water Pump'])
  expect(names('shipkeeperModels', { search: 'p20 tide' })).toEqual(['P20'])
  expect(names('shipkeeperParties', { search: 'yard' })).toEqual(['Harbor Yard'])
  expect(names('shipkeeperSystems', { search: 'propulsion' })).toEqual(['Propulsion'])
  expect(names('shipkeeperLocations', { search: 'salon' })).toEqual([])
  expect(names('shipkeeperDocuments')).toHaveLength(2)
  expect(names('shipkeeperDocuments', { type: ' manual' })).toEqual(['Service manual'])
  expect(names('shipkeeperDocuments', { partyId: yard })).toEqual(['Invoice 7'])
  expect(names('shipkeeperDocuments', { partyId: 'none' })).toEqual(['Service manual'])
  expect(names('shipkeeperDocuments', { componentId: engine }).sort()).toEqual(['Invoice 7', 'Service manual'])
  expect(names('shipkeeperDocuments', { componentId: pump })).toEqual(['Invoice 7'])
  expect(names('shipkeeperDocuments', { search: 'binder 7' })).toEqual(['Invoice 7'])
  expect(names('shipkeeperTasks', { componentId: pump })).toEqual(['Replace seal'])
  expect(names('shipkeeperTasks', { componentId: engine })).toEqual([])
  expect(names('shipkeeperMeters', { componentId: engine })).toEqual(['Engine hours'])
  expect(names('shipkeeperMeters', { componentId: pump })).toEqual([])
  expect(names('shipkeeperDefinitions', { search: 'vessel renew' })).toEqual(['Renew registration'])
})

it('D107: lists schedules by severity, also those that nobody has assessed yet, and shows it in a short row', () => {
  const calendar = { kind: 'elapsed' as const, interval: 1, unit: 'year' as const }
  const [pump, wax] = [boat.schedule({ title: 'Test the bilge pump', calendar }), boat.schedule({ title: 'Wax the hull', calendar })]
  boat.schedule({ title: 'Grease the winches', calendar })
  const { schedules } = boat.services
  const set = (id: string, severity: string) => schedules.put(id, { revision: schedules.get(id).revision, severity } as never)
  set(pump, 'critical')
  set(wax, 'cosmetic')
  expect(names('shipkeeperDefinitions', { severity: 'none' })).toEqual(['Grease the winches'])
  expect(names('shipkeeperDefinitions', { severity: 'critical', status: 'active' })).toEqual(['Test the bilge pump'])
  expect(names('shipkeeperDefinitions', { severity: 'major' })).toEqual([])
  expect(names('shipkeeperDefinitions', { severity: 'none', search: 'hull' })).toEqual([])
  expect(new Briefs(boat.services).schedule(schedules.get(pump))).toMatchObject({ severity: 'critical' })
  expect(new Briefs(boat.services).schedule(schedules.list().find((s) => s.severity === null)!)).not.toHaveProperty('severity')
  expect(listQuery('shipkeeperDefinitions', { severity: 'none' })).toEqual({ severity: 'none' })
  expect(() => listQuery('shipkeeperDefinitions', { severity: 'awful' })).toThrow(/not valid/)
})

it('D102: passes over what is no filter in the address of a resource list, and refuses a filter that does not fit', () => {
  expect(listQuery('shipkeeperComponents', { provider: 'x', search: 'pump', status: '' })).toEqual({ search: 'pump' })
  for (const query of [{ status: 'all' }, { search: ['a', 'b'] }, { systemId: 'x' }]) expect(() => listQuery('shipkeeperComponents', query)).toThrow(/not valid/)
  expect(() => listQuery('shipkeeperDocuments', { type: ['manual', 'invoice'] })).toThrow(/not valid/)
})
