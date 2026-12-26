// Opens the built webapp in Chrome against a real Signal K server of its own.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { type Browser, type BrowserContext, type Page, chromium, expect } from './playwright.js'
import { OPERATIONS } from '../../src/api/operations.js'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { type TestServer, type User, startServer } from '../integration/server.js'

export const SIZES = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1440, height: 900 } } as const
export type Size = keyof typeof SIZES
export const HOUR = 3600

type Fields = Record<string, any>
export interface Api {
  ok(operation: string, args?: Fields, as?: User): Promise<any>
  create(type: string, record: Fields, id?: string): Promise<string>
  read(type: string, id: string): Promise<any>
  list(type: string, query?: Record<string, string>): Promise<Record<string, any>>
  edit(type: string, id: string, change: Fields): Promise<void>
  /** The vessel's date, moved by whole days. */
  day(offset?: number): string
}

export interface App {
  /** Not called `server`: Signal K's plugin check takes `app.server` for a server internal. */
  signalk: TestServer
  api: Api
  /** A fresh browser profile on a device that prefers light. With `dark`, true or false, that theme was chosen in it before. Pages fail the test on script errors and on requests to anywhere else. */
  open(path?: string, options?: { as?: User | null; size?: Size; dark?: boolean; plainHttp?: boolean; timezone?: string; locale?: string }): Promise<Page>
  signIn(context: BrowserContext, as: User | null): Promise<void>
  /** Anything that went wrong on the pages so far. `close` fails the file if there is anything, so no test has to look. */
  problems: string[]
  /** For a file with many tests. A server takes 30 live connections from one address, and a page beyond that hears of no changes. */
  closePages(): Promise<void>
  close(): Promise<void>
}

function apiFor(server: TestServer, today: string): Api {
  let metered: { locationId: string; systemIds: string[] } | undefined
  const api: Api = {
    async ok(id, args = {}, as = 'writer') {
      const operation = OPERATIONS.find((o) => o.id === id)!
      const rest = { ...args }
      const path = operation.path.replace(/\{(\w+)\}/g, (_, name: string) => {
        const value = rest[name]
        delete rest[name]
        return value
      })
      const get = operation.method === 'get'
      const { status, body } = await server.request(PLUGIN_BASE + path + (get ? `?${new URLSearchParams(rest)}` : ''), {
        as,
        method: operation.method.toUpperCase(),
        body: get ? undefined : operation.once ? { requestId: randomUUID(), ...rest } : rest
      })
      if (status !== 200) throw new Error(`${id}: ${status} ${JSON.stringify(body)}`)
      // Services of one day are listed in the order they were entered. Without this, two could be entered within the same millisecond.
      if (id === 'recordService' || id === 'completeTask') await new Promise((done) => setTimeout(done, 2))
      return body
    },
    async create(type, record, id = randomUUID()) {
      // Every meter measures a unit (D17). One that a test adds without saying which gets a unit of its own.
      const r = record as { componentId?: string; revision?: number; displayName?: string }
      if (type === 'shipkeeperMeters' && r.componentId === undefined && r.revision === undefined) {
        metered ??= {
          locationId: await api.create('shipkeeperLocations', { name: 'Metered' }),
          systemIds: [await api.create('shipkeeperSystems', { name: 'Metered' })]
        }
        record = { ...record, componentId: await api.create('shipkeeperComponents', { displayName: `${r.displayName ?? 'Meter'} unit`, ...metered }) }
      }
      const { status } = await server.request(`${RESOURCE_BASE}/${type}/${id}`, { as: 'writer', method: 'PUT', body: record })
      if (status !== 200) throw new Error(`${type}: ${JSON.stringify(await api.ok('validateRecord', { collection: type, id, record }))}`)
      return id
    },
    read: async (type, id) => (await server.request(`${RESOURCE_BASE}/${type}/${id}`, { as: 'reader' })).body,
    list: async (type, query = {}) => (await server.request(`${RESOURCE_BASE}/${type}?${new URLSearchParams(query)}`, { as: 'reader' })).body,
    async edit(type, id, change) {
      const { revision } = await api.read(type, id)
      await api.create(type, { revision, ...change }, id)
    },
    day: (offset = 0) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10)
  }
  return api
}

/** Chrome sometimes never finishes closing, even after showing a blank page. That says nothing about the app. */
async function quit(browser: Browser | undefined, mark: string) {
  if (!browser) return
  const closed = browser.close()
  let timer: NodeJS.Timeout | undefined
  const stuck = new Promise<true>((done) => (timer = setTimeout(() => done(true), 10_000)))
  if (await Promise.race([closed.then(() => false), stuck])) spawnSync('pkill', ['-KILL', '-f', '--', mark])
  clearTimeout(timer)
  await closed
}

/** `scrollBars` shows them as Windows and Linux do, taking room. Playwright hides them otherwise. */
export async function startApp({ secure = true, env, scrollBars = false }: { secure?: boolean; env?: Record<string, string>; scrollBars?: boolean } = {}): Promise<App> {
  const server = await startServer({ secure, env })
  let browser: Browser | undefined
  const mark = `--shipkeeper-test=${randomUUID()}`
  try {
    browser = await chromium.launch({ channel: 'chrome', args: [mark], ignoreDefaultArgs: scrollBars ? ['--hide-scrollbars'] : [] })
    const { body } = await server.request(`${PLUGIN_BASE}/generation`, { as: 'admin' })
    const problems: string[] = []
    const remembers = (theme: string) => ({ cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'mantine-color-scheme-value', value: theme }] }] })
    const app: App = {
      signalk: server,
      api: apiFor(server, body.settings.vesselDate),
      problems,
      async signIn(context, as) {
        await context.clearCookies()
        if (!as) return
        await context.addCookies([
          { name: 'JAUTHENTICATION', value: server.token(as), url: server.origin, httpOnly: true, sameSite: 'Strict' },
          { name: 'skLoginInfo', value: encodeURIComponent(JSON.stringify({ status: 'loggedIn', user: as })), url: server.origin, sameSite: 'Strict' }
        ])
      },
      async open(path = '#/', { as = 'writer', size = 'desktop', dark, plainHttp = false, timezone, locale = 'en-US' } = {}) {
        const context = await browser!.newContext({ viewport: SIZES[size], colorScheme: 'light', storageState: dark === undefined ? undefined : remembers(dark ? 'dark' : 'light'), locale, reducedMotion: 'reduce', timezoneId: timezone, hasTouch: size === 'phone' })
        context.setDefaultTimeout(10_000)
        // A page that asks for something as it closes would otherwise fail the run, although every test passed.
        const close = context.close.bind(context)
        context.close = async (options) => {
          await Promise.all(context.pages().map((page) => page.unrouteAll({ behavior: 'ignoreErrors' })))
          await close(options)
        }
        if (secure) await app.signIn(context, as)
        // The oldest supported browsers have no AbortSignal.any.
        await context.addInitScript(() => void delete (AbortSignal as { any?: unknown }).any)
        // Over plain HTTP on a boat's network, browsers leave this out.
        if (plainHttp) await context.addInitScript(() => void delete (Crypto.prototype as { randomUUID?: unknown }).randomUUID)
        const page = await context.newPage()
        page.on('pageerror', (error) => problems.push(`script error: ${error.message}`))
        page.on('console', (message) => {
          // The browser logs refused and dropped requests itself.
          if (message.type() === 'error' && !/Failed to load resource|WebSocket connection/.test(message.text())) problems.push(`console: ${message.text()}`)
        })
        page.on('request', (request) => {
          const url = new URL(request.url())
          if (url.protocol.startsWith('http') && url.origin !== server.origin) problems.push(`outside request: ${request.url()}`)
        })
        page.on('websocket', (socket) => {
          if (new URL(socket.url()).host !== new URL(server.origin).host) problems.push(`outside socket: ${socket.url()}`)
        })
        await page.goto(`${server.origin}/signalk-shipkeeper/${path}`)
        return page
      },
      async closePages() {
        await Promise.all(browser!.contexts().map((context) => context.close()))
      },
      async close() {
        // Before closing, which breaks connections on purpose.
        const found = [...problems]
        await quit(browser, mark)
        await server.dispose()
        if (found.length) throw new Error(`The pages had problems:\n${found.join('\n')}`)
      }
    }
    return app
  } catch (error) {
    await quit(browser, mark)
    await server.dispose()
    throw error
  }
}

/** Nothing is wider than the screen. */
export async function expectNoSideScroll(page: Page) {
  const [content, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
  expect(content, `The page is ${content}px wide on a ${screen}px screen`).toBeLessThanOrEqual(screen!)
}

/** A boat with a bit of everything. Returns the IDs by name. */
export async function seedBoat(api: Api) {
  const ids: Record<string, string> = {}
  const { create, ok, day } = api
  const now = () => new Date().toISOString()
  ids.propulsion = await create('shipkeeperSystems', { name: 'Propulsion' })
  ids.electrical = await create('shipkeeperSystems', { name: 'Electrical' })
  ids.engineRoom = await create('shipkeeperLocations', { name: 'Engine Room' })
  ids.forward = await create('shipkeeperLocations', { name: 'Forward', parentLocationId: ids.engineRoom })
  ids.model = await create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
  ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.sam = await create('shipkeeperParties', { kind: 'person', displayName: 'Sam Rivera' })
  ids.invoice = await create('shipkeeperDocuments', { title: 'Yard invoice 1042', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
  ids.oil = await create('shipkeeperTemplates', { modelId: ids.model, procedure: { title: 'Change engine oil and filter', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  for (const [side, name] of [['port', 'Port Engine'], ['starboard', 'Starboard Engine']] as const) {
    ids[side] = await create('shipkeeperComponents', { displayName: name, modelId: ids.model, locationId: ids.engineRoom, systemIds: [ids.propulsion], serialNumber: side === 'port' ? 'D100-7781' : 'D100-7782' })
    ids[`${side}Meter`] = await create('shipkeeperMeters', { componentId: ids[side], displayName: `${name} hours`, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const [schedule] = Object.values<any>(await api.list('shipkeeperDefinitions', { componentId: ids[side]! }))
    ids[`${side}Oil`] = schedule.id
    await api.edit('shipkeeperDefinitions', schedule.id, { meterId: ids[`${side}Meter`] })
    await ok('recordService', {
      definitionId: schedule.id,
      completion: {
        serviceDate: day(-200), dateQuality: 'actual', performerId: ids.yard, documentIds: [ids.invoice], cost: side === 'port' ? '300.00' : '310.50', currency: 'USD',
        reading: { meterId: ids[`${side}Meter`], quality: 'actual', physicalReading: (side === 'port' ? 800 : 860) * HOUR }
      }
    })
    await ok('recordReading', { meterId: ids[`${side}Meter`], physicalReading: 920 * HOUR, observedAt: now() })
  }
  ids.windlass = await create('shipkeeperComponents', { displayName: 'Anchor Windlass', locationId: ids.forward, systemIds: [ids.electrical] })
  ids.extinguishers = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, category: 'inspection', severity: 'major', ownProcedure: { title: 'Inspect fire extinguishers', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  await ok('setScheduleBaseline', { definitionId: ids.extinguishers, expectedRevision: 1, choice: 'baseline', date: day(-330) })
  ids.greaseWindlass = await create('shipkeeperDefinitions', { target: { kind: 'component', id: ids.windlass }, ownProcedure: { title: 'Grease the windlass', calendar: { kind: 'elapsed', interval: 6, unit: 'month' } } })

  const { settings } = await ok('getGenerationStatus')
  await ok('updateGenerationSettings', { expectedRevision: settings.revision, enabled: true })

  ids.leak = await create('shipkeeperTasks', { title: 'Stop the leak at the starboard shaft seal', target: { kind: 'component', id: ids.starboard }, category: 'repair', severity: 'critical', priority: 'urgent', due: { date: day(-3) }, assigneeId: ids.yard, notes: 'Two drips a minute at rest.' })
  ids.bilge = await create('shipkeeperTasks', { title: 'Replace the forward bilge pump float switch', target: { kind: 'location', id: ids.forward }, category: 'repair', severity: 'critical', priority: 'high' })
  ids.registration = await create('shipkeeperTasks', { title: 'Renew the vessel registration', target: { kind: 'vessel' }, category: 'administrative', due: { date: day() }, assigneeId: ids.sam })
  ids.job = await create('shipkeeperTasks', { title: 'Annual engine service', target: { kind: 'system', id: ids.propulsion }, category: 'maintenance', due: { date: day(40) } })
  ids.belts = await create('shipkeeperTasks', { title: 'Check belts and hoses', target: { kind: 'component', id: ids.port }, parentTaskId: ids.job, severity: 'minor', due: { date: day(-1) } })
  ids.zincs = await create('shipkeeperTasks', { title: 'Replace engine zincs', target: { kind: 'component', id: ids.port }, parentTaskId: ids.job })
  ids.coolant = await create('shipkeeperTasks', { title: 'Test the coolant', target: { kind: 'component', id: ids.starboard }, parentTaskId: ids.job })
  const done = await api.read('shipkeeperTasks', ids.coolant)
  await ok('completeTask', { taskId: ids.coolant, expectedRevision: done.revision, completion: { serviceDate: day(), dateQuality: 'actual', performerId: ids.sam } })
  await ok('recordService', { title: 'Rebuild the windlass motor', target: { kind: 'component', id: ids.windlass }, category: 'repair', completion: { dateQuality: 'unknown', performerId: ids.yard } })
  return ids
}
