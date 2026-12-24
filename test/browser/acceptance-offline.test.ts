// Acceptance scenarios from REQUIREMENTS.md with nothing outside this computer
// in reach: what the server itself asks for, and a boat set up through MCP that
// looks the same in the webapp (D01, D29, D45 to D48).
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { reach } from '../unit/mcp-agent.js'
import { type App, HOUR, startApp } from './app.js'
import { LIST, block, choose, pick, settles } from './helpers.js'
import { csv, downloaded, region, unzip } from './records.js'

/**
 * Loaded into the server, and into anything it starts. Every way Node has of
 * reaching another computer is refused and written down, names included.
 */
const GUARD = `
const { appendFileSync } = require('node:fs')
const net = require('node:net')
const dns = require('node:dns')
const dgram = require('node:dgram')
const own = new Set(['localhost', require('node:os').hostname()])
const here = (host) => !host || own.has(host) || /^(127\\.|0\\.0\\.0\\.0$|::1$|::$|::ffff:127\\.)/.test(host)
const refuse = (way, to) => {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 100
  const from = new Error().stack.split('\\n').slice(2)
  Error.stackTraceLimit = limit
  appendFileSync(LOG, JSON.stringify({ way, to: String(to), from }) + '\\n')
  return Object.assign(new Error('No internet: ' + to), { code: 'ENETUNREACH' })
}
const { connect } = net.Socket.prototype
net.Socket.prototype.connect = function (...args) {
  const [options] = net._normalizeArgs(Array.isArray(args[0]) ? args[0] : args)
  if (options.path || here(options.host)) return connect.apply(this, args)
  const error = refuse('connect', options.host + ':' + options.port)
  process.nextTick(() => this.destroy(error))
  return this
}
// Caught where it is called, because by the time it connects nothing says who asked.
let ask = globalThis.fetch
const fetchHere = (input, init) => {
  const url = new URL(input.url ?? input)
  return here(url.hostname) ? ask(input, init) : Promise.reject(new TypeError('fetch failed', { cause: refuse('fetch', url.host) }))
}
Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => fetchHere, set: (other) => void (ask = other) })
for (const api of [dns, dns.promises]) {
  for (const way of Object.keys(api).filter((k) => /^(lookup|resolve)/.test(k) && typeof api[k] === 'function')) {
    const look = api[way]
    api[way] = function (name, ...rest) {
      if (here(name)) return look.call(this, name, ...rest)
      const error = refuse('dns', name)
      const done = rest.at(-1)
      if (typeof done !== 'function') return Promise.reject(error)
      process.nextTick(() => done(error))
    }
  }
}
const { send } = dgram.Socket.prototype
dgram.Socket.prototype.send = function (...args) {
  const host = args.find((a, i) => i > 0 && typeof a === 'string')
  if (here(host)) return send.apply(this, args)
  refuse('datagram', host)
}
`

let app: App
let dir: string
let log: string
let env: Record<string, string>
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'shipkeeper-offline-'))
  log = join(dir, 'attempts.log')
  const guard = join(dir, 'guard.cjs')
  writeFileSync(guard, `const LOG = ${JSON.stringify(log)}${GUARD}`)
  const loopback = resolve(__dirname, '../../toolkit/lib/loopback.cjs')
  env = { NODE_OPTIONS: [loopback, guard].map((file) => `--require ${JSON.stringify(file)}`).join(' ') }
  app = await startApp({ env })
  // Starting up counts as well.
  expect(attempts()).toEqual([])
})
afterAll(async () => {
  try {
    expect(app?.problems ?? []).toEqual([])
  } finally {
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
beforeEach(() => {
  // Each test answers for its own attempts.
  rmSync(log, { force: true })
})
interface Attempt {
  way: string
  to: string
  from: string[]
}
const recorded = (): Attempt[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
/** ShipKeeper's code and its dependencies. */
const SHIPKEEPER = `${resolve(__dirname, '../..')}/`
/**
 * Attempts by ShipKeeper, and any that no file can be named for. Signal K asks
 * for its App Store index, and other plugins in its directory ask for theirs.
 */
const attempts = () =>
  recorded().filter(({ from }) => {
    const files = from.filter((line) => line.includes('/') && !line.includes('node:') && !line.includes(dir))
    return files.length === 0 || files.some((line) => line.includes(SHIPKEEPER))
  })

it('has a guard that would notice', async () => {
  const reach = `
    const outcome = (p) => p.then(() => 'reached', (e) => (e.cause ?? e).code)
    const request = (url) => new Promise((done, fail) => require('node:http').get(url, done).on('error', fail))
    Promise.all([outcome(fetch('http://192.0.2.1/')), outcome(request('http://192.0.2.2/')), outcome(request('http://one.example/')), outcome(require('node:dns').promises.resolve('two.example'))]).then((r) => console.log(JSON.stringify(r)))`
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', reach], { env: { ...process.env, ...env } })
  expect(JSON.parse(stdout)).toEqual(Array(4).fill('ENETUNREACH'))
  expect(attempts().map((a) => `${a.way} ${a.to}`).sort()).toEqual(['connect 192.0.2.2:80', 'connect one.example:80', 'dns two.example', 'fetch 192.0.2.1'])
})

it('enters a service, opens its manual and exports it without the server asking anyone else (D01, D29)', async () => {
  const { api } = app
  const page = await app.open('#/documents')
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name: 'pump_manual.txt', mimeType: 'text/plain', buffer: Buffer.from('Grease yearly.') })
  await page.getByRole('textbox', { name: 'Type' }).or(page.getByRole('combobox', { name: 'Type' })).first().fill('Manual')
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByRole('heading', { name: 'pump manual', level: 1 }).waitFor()
  const manual = /documents\/([0-9a-f-]{36})/.exec(page.url())![1]!
  const invoice = await api.create('shipkeeperDocuments', { title: 'Pump invoice', type: 'invoice', sourceKind: 'external', locator: 'https://yard.example/1042' })

  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history/new`)
  await choose(page, 'Kind of service', 'Other task')
  await page.getByLabel('Task done').fill('Service the bilge pump')
  await pick(page, 'For', 'vessel', 'Vessel')
  for (const title of ['pump manual', 'Pump invoice']) await pick(page, 'Documents', title)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()

  // Another client on the boat finds it, with both documents.
  const other = await app.open('#/history?search=bilge+pump', { as: 'second', size: 'phone' })
  await other.getByRole('link', { name: /Service the bilge pump/ }).click()
  await other.getByText('https://yard.example/1042').waitFor()
  const [file] = await Promise.all([other.waitForEvent('popup'), other.getByRole('link', { name: /^Open file/ }).click()])
  await file.waitForLoadState()
  expect(await file.locator('body').textContent()).toBe('Grease yearly.')
  await file.close()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents`)
  for (const [search, id] of [['pump manual', manual], ['pump invoice', invoice]]) {
    await page.getByRole('searchbox').fill(search!)
    await page.getByText('1 document', { exact: true }).waitFor()
    await page.locator(`${LIST} a[href*="${id}"]`).waitFor()
  }

  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history?search=bilge+pump`)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Export service history' })
  await dialog.getByLabel('Include supporting documents (ZIP)').check()
  await dialog.getByRole('list', { name: 'Documents to include' }).getByText('Pump invoice').waitFor()
  const { content } = await downloaded(page, () => dialog.getByRole('button', { name: /^Download/ }).click())
  const index = csv((await unzip(content)).get('index.csv')!)
  expect(index.find((r) => r['Document ID'] === invoice)).toMatchObject({ Status: 'Reference only', Location: 'https://yard.example/1042' })
  await other.context().close()
  await page.context().close()
  expect(attempts()).toEqual([])
})

it('shows a boat set up through MCP with the same records, links and forecasts as MCP and REST (D45 to D48)', async () => {
  const { api, signalk: server } = app
  const client = new Client({ name: 'acceptance', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${server.origin}${PLUGIN_BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${server.token('writer')}` } } })
  )
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const result: any = await client.callTool(reach(name, args))
    expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const put = async (kind: string, record: object) => {
    const id = randomUUID()
    await call(`put_${kind}`, { id, record })
    return id
  }
  const system = await put('system', { name: 'Propulsion' })
  const room = await put('location', { name: 'Engine Room' })
  const model = await put('model', { manufacturer: 'Acme', modelNumber: 'D100' })
  const manual = randomUUID()
  await call('upload_document', {
    documentId: manual, title: 'D100 manual', type: 'manual', originalFilename: 'd100.txt', mediaType: 'text/plain',
    contentBase64: Buffer.from('Change oil every 100 hours.').toString('base64')
  })
  await call('link_document', { requestId: randomUUID(), ownerKind: 'model', ownerId: model, documentId: manual })
  await put('recommendation', { modelId: model, procedure: { title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  const invoice = await put('document', { title: 'Yard invoice', type: 'invoice', sourceKind: 'external', locator: 'Binder 1' })
  const engines = [{ name: 'Port Engine', at: 920, text: 'Due at 1,020 h · 5 h overdue' }, { name: 'Starboard Engine', at: 960, text: 'Due at 1,060 h · 35 h remaining' }]
  const made = []
  for (const { name, at, text } of engines) {
    const unit = await put('component', { displayName: name, modelId: model, locationId: room, systemIds: [system] })
    const meterId = await put('meter', { componentId: unit, displayName: `${name} hours`, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const { items } = await call('list_schedules', { componentId: unit })
    expect(items).toHaveLength(1)
    const schedule = items[0].id as string
    // The engine's meter is found without binding it by hand (D84).
    expect(items[0].meterId).toBe(meterId)
    const reading = { meterId, quality: 'actual', physicalReading: at * HOUR }
    const { task } = await call('record_service', { requestId: randomUUID(), definitionId: schedule, completion: { serviceDate: '2026-06-01', dateQuality: 'actual', documentIds: [invoice], reading } })
    await call('record_reading', { requestId: randomUUID(), meterId, physicalReading: 1025 * HOUR, observedAt: new Date().toISOString() })
    made.push({ name, text, unit, schedule, service: task.id as string })
  }

  const page = await app.open('#/equipment?search=D100')
  const list = page.getByRole('list', { name: 'Equipment' })
  for (const { name, text, unit, schedule, service } of made) {
    const forecast = await call('get_forecast', { definitionId: schedule })
    const rest = await api.ok('getForecast', { definitionId: schedule })
    // Each was worked out at its own moment.
    expect({ ...rest, evaluatedAt: null }).toEqual({ ...forecast, evaluatedAt: null })
    expect(await call('get_schedule', { id: schedule })).toEqual(await api.read('shipkeeperDefinitions', schedule))
    expect(await call('list_service_history', { componentId: unit, full: true })).toEqual({ shown: 'All 1.', ...(await api.ok('listServiceHistory', { componentId: unit })) })

    await page.goto(`${server.origin}/signalk-shipkeeper/#/equipment?search=D100`)
    await list.getByRole('link', { name: new RegExp(`^${name} ,`) }).first().click()
    await settles(() => page.url()).toContain(`#/equipment/${unit}`)
    await region(page, /^Documents/).locator(`a[href*="#/documents/${manual}"]`).getByText('D100 manual', { exact: true }).waitFor()
    await block(page, 'Upcoming maintenance').getByText(text).waitFor()
    await page.getByRole('list', { name: 'Upcoming maintenance' }).locator(`a[href*="${schedule}"]`).waitFor()
    await page.getByRole('list', { name: 'Service history' }).locator(`a[href*="${service}"]`).click()
    await page.getByRole('heading', { name: 'Change oil', level: 1 }).waitFor()
    await region(page, /^Documents/).locator(`a[href*="${invoice}"]`).waitFor()
  }
  await page.goto(`${server.origin}/signalk-shipkeeper/#/history?search=Engine`)
  await page.getByText('2 services', { exact: true }).waitFor()
  await page.goto(`${server.origin}/signalk-shipkeeper/#/tasks?all=true`)
  await page.getByText('0 outstanding tasks').waitFor()
  await client.close()
  await page.context().close()
  expect(attempts()).toEqual([])
})
