// Made-up equipment for the equipment, schedule and meter views.
import type { Page } from './playwright.js'
import { type Api, type App, HOUR, type Size } from './app.js'

/** The page at a size, or at 320 px, the narrowest supported width. */
export async function openAt(app: App, path: string, size: Size | 'narrow', dark?: boolean): Promise<Page> {
  const page = await app.open(path, { size: size === 'narrow' ? 'phone' : size, dark })
  if (size === 'narrow') await page.setViewportSize({ width: 320, height: 640 })
  await page.getByRole('heading', { level: 1 }).waitFor()
  return page
}
/** Chooses from a field that only offers a list. */
export async function select(page: Page, label: string, option: string) {
  await page.getByRole('textbox', { name: label }).or(page.getByRole('combobox', { name: label })).first().click()
  await page.getByRole('option', { name: option, exact: true }).click()
}
export const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()
export const every = (hours: number | null, months: number | null = null, title = 'Service') => ({
  title,
  calendar: months === null ? null : { kind: 'elapsed', interval: months, unit: 'month' },
  usage: hours === null ? null : { quantity: { kind: 'runtime' }, interval: hours * HOUR }
})
/** Records a past service. */
export const serviced = (api: Api, definitionId: string, date: string | null, meterId: string | null, hours: number | null, more: object = {}) =>
  api.ok('recordService', {
    definitionId,
    completion: {
      dateQuality: date ? 'actual' : 'unknown',
      ...(date ? { serviceDate: date } : {}),
      ...(meterId && hours !== null ? { reading: { meterId, quality: 'actual', physicalReading: hours * HOUR } } : {}),
      ...more
    }
  })
export const meter = async (api: Api, displayName: string, hours: number | null, more: object = {}) => {
  const id = await api.create('shipkeeperMeters', { displayName, quantity: { kind: 'runtime' }, sourceMode: 'manual', ...more })
  if (hours !== null) await api.ok('recordReading', { meterId: id, physicalReading: hours * HOUR, observedAt: ago(1) })
  return id
}
/** The schedule a unit inherited from a recommendation. */
export async function inherited(api: Api, componentId: string, templateId: string): Promise<any> {
  return Object.values<any>(await api.list('shipkeeperDefinitions', { componentId })).find((d) => d.templateId === templateId)
}
export const bind = (api: Api, definitionId: string, meterId: string) => api.edit('shipkeeperDefinitions', definitionId, { meterId })

/** Two engines, a generator and an electrical system, with some history. */
export async function equip(api: Api) {
  const { create } = api
  const system = (name: string, parentSystemId: string | null = null) => create('shipkeeperSystems', { name, parentSystemId })
  const place = (name: string, parentLocationId: string | null = null) => create('shipkeeperLocations', { name, parentLocationId })
  const electrical = await system('Electrical')
  const ac = await system('AC', electrical)
  const dc = await system('DC', electrical)
  const propulsion = await system('Propulsion')
  const engineRoom = await place('Engine Room')
  const forward = await place('Forward', engineRoom)
  const salon = await place('Salon')
  const unit = (displayName: string, locationId: string, systemIds: string[], more: object = {}) =>
    create('shipkeeperComponents', { displayName, locationId, systemIds, ...more })

  const diesel = await create('shipkeeperModels', { manufacturer: 'Northwind Marine', modelNumber: 'D6-300', variant: 'Heat exchanger' })
  const oil = await create('shipkeeperTemplates', { modelId: diesel, procedure: { ...every(100, 12, 'Change engine oil'), description: 'Replace the oil filter too.' } })
  const impeller = await create('shipkeeperTemplates', { modelId: diesel, procedure: every(300, null, 'Replace impeller') })
  const port = await unit('Port engine', engineRoom, [propulsion], { modelId: diesel, serialNumber: 'PE-1001', installedOn: '2019-04-12' })
  const starboard = await unit('Starboard engine', engineRoom, [propulsion], { modelId: diesel, serialNumber: 'SE-1002', installedOn: '2019-04-12' })
  const pump = await unit('Raw water pump', engineRoom, [propulsion], { parentComponentId: port, serialNumber: 'RP-55' })
  const pumpImpeller = await unit('Impeller', engineRoom, [propulsion], { parentComponentId: pump, serialNumber: 'IM-7' })
  const alternator = await unit('Alternator', engineRoom, [propulsion, dc], { parentComponentId: port, serialNumber: 'AL-9' })
  const starter = await unit('Starter motor', engineRoom, [propulsion], { parentComponentId: port, serialNumber: 'ST-3' })
  const inverters = [await unit('Inverter', salon, [ac, dc], { serialNumber: 'INV-1' }), await unit('Inverter', salon, [ac, dc], { serialNumber: 'INV-2' })]
  const converters = [await unit('DC converter', forward, [dc], { serialNumber: 'CON-1' }), await unit('DC converter', forward, [dc], { serialNumber: 'CON-2' })]
  const batteries = [await unit('House battery', engineRoom, [dc], { serialNumber: 'BAT-1' }), await unit('House battery', engineRoom, [dc], { serialNumber: 'BAT-2' })]

  // Each engine's own meter, which its schedules find themselves (D84).
  const portHours = await meter(api, 'Port engine hours', 1010, { componentId: port })
  const starboardHours = await meter(api, 'Starboard engine hours', 990, { componentId: starboard })
  const portOil = await inherited(api, port, oil)
  const starboardOil = await inherited(api, starboard, oil)
  const portImpeller = await inherited(api, port, impeller)
  const starboardImpeller = await inherited(api, starboard, impeller)
  await bind(api, portOil.id, portHours)
  await bind(api, starboardOil.id, starboardHours)
  await bind(api, portImpeller.id, portHours)
  return {
    systems: { electrical, ac, dc, propulsion }, locations: { engineRoom, forward, salon }, diesel, templates: { oil, impeller },
    port, starboard, pump, pumpImpeller, alternator, starter, inverters, converters, batteries, portHours, starboardHours,
    portOil: portOil.id as string, starboardOil: starboardOil.id as string, portImpeller: portImpeller.id as string,
    starboardImpeller: starboardImpeller.id as string
  }
}
