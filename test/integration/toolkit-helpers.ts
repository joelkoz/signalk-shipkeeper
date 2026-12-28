// Runs the toolkit as its users do, through its command line, and puts a proxy
// in front of the vessel that can cut the connection at an exact point.
import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, createServer, request } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { OPERATIONS } from '../../src/api/operations.js'

export const HOUR = 3600
export const ROOT = resolve(__dirname, '../..')
export const BIN = join(ROOT, 'toolkit/bin/shipkeeper-setup.mjs')

export interface Run {
  code: number | null
  out: any
  text: string
}
const temporary: string[] = []
export const scratch = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), `shipkeeper-${name}-`))
  temporary.push(dir)
  return dir
}
const workspaces: Workspace[] = []

export class Workspace {
  readonly dir = scratch('workspace')
  readonly #tokenFile: string | null
  running: ChildProcess | null = null
  /** The sandbox stops when this process is gone, so a test run cut short leaves nothing behind. */
  owner = process.pid
  /** More environment for the command. */
  env: Record<string, string> = {}

  constructor(token: string | null, { example = false } = {}) {
    if (example) cpSync(join(ROOT, 'toolkit/example'), this.dir, { recursive: true })
    this.#tokenFile = token === null ? null : join(scratch('credentials'), 'token')
    if (token !== null) writeFileSync(this.#tokenFile!, `${token}\n`, { mode: 0o600 })
    workspaces.push(this)
  }
  get input(): any {
    return JSON.parse(readFileSync(join(this.dir, 'setup.json'), 'utf8'))
  }
  edit(change: (input: any) => void) {
    const { input } = this
    change(input)
    writeFileSync(join(this.dir, 'setup.json'), JSON.stringify(input, null, 2))
  }
  write = (path: string, value: unknown) => writeFileSync(join(this.dir, path), JSON.stringify(value))
  read = (path: string) => JSON.parse(readFileSync(join(this.dir, path), 'utf8'))
  decide(answers: Record<string, { choose: string; value?: unknown }>) {
    const file = this.read('decisions.json')
    for (const [id, answer] of Object.entries(answers)) {
      if (!file.decisions[id]) throw new Error(`No question ${id}. Asked: ${Object.keys(file.decisions).join(', ')}`)
      Object.assign(file.decisions[id], answer)
    }
    writeFileSync(join(this.dir, 'decisions.json'), JSON.stringify(file))
  }
  /** Runs one command. Commands that reach a vessel read the token from its file. */
  run(...args: string[]): Promise<Run> {
    return this.#spawn([...args, '--json'])
  }
  /** What a person sees. */
  text = async (...args: string[]) => (await this.#spawn(args)).text
  #spawn(args: string[]): Promise<Run> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SHIPKEEPER_')))
    const child = spawn(process.execPath, [BIN, ...args, '--workspace', this.dir], {
      env: { ...env, SHIPKEEPER_STOP_WITH: String(this.owner), ...this.env, ...(this.#tokenFile ? { SHIPKEEPER_TOKEN_FILE: this.#tokenFile } : {}) },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.running = child
    let text = ''
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (text += d))
    return new Promise((done) =>
      child.once('close', (code) => {
        this.running = null
        let parsed: unknown = null
        try {
          parsed = JSON.parse(out)
        } catch {
          // A killed command prints nothing.
        }
        done({ code, out: parsed, text: text + out })
      })
    )
  }
  async ok(...args: string[]): Promise<any> {
    const result = await this.run(...args)
    if (result.code !== 0) throw new Error(`${args.join(' ')} ended with ${result.code}:\n${result.text}`)
    return result.out
  }
  /** Every file the toolkit and its sandbox left behind. */
  *files(dir = this.dir): Generator<string> {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) yield* this.files(path)
      else if (entry.isFile()) yield path
    }
  }
}
export async function cleanUp() {
  await Promise.all(workspaces.map((w) => w.run('sandbox', 'stop')))
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
}

/** An ordinary API client, standing in for the owner's webapp. */
export class Api {
  constructor(
    readonly origin: string,
    private readonly token: string | null = null
  ) {}
  async request(method: string, path: string, body?: unknown) {
    const response = await fetch(this.origin + path, {
      method,
      headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`)
    return JSON.parse(text)
  }
  list = (type: string): Promise<Record<string, any>> => this.request('GET', `${RESOURCE_BASE}/shipkeeper${type}`)
  get = (type: string, id: string) => this.request('GET', `${RESOURCE_BASE}/shipkeeper${type}/${id}`)
  put = (type: string, id: string, record: object) => this.request('PUT', `${RESOURCE_BASE}/shipkeeper${type}/${id}`, record)
  async create(type: string, record: object) {
    const id = randomUUID()
    await this.put(type, id, record)
    return id
  }
  #place?: { locationId: string; systemIds: string[] }
  /** A unit of its own, for a meter whose equipment the test leaves open (D17). */
  async unit(name = 'Metered unit') {
    this.#place ??= { locationId: await this.create('Locations', { name: 'Metered' }), systemIds: [await this.create('Systems', { name: 'Metered' })] }
    return this.create('Components', { displayName: name, ...this.#place })
  }
  async edit(type: string, id: string, change: object) {
    const { revision } = await this.get(type, id)
    await this.put(type, id, { revision, ...change })
  }
  async call(id: string, args: Record<string, any> = {}) {
    const operation = OPERATIONS.find((o) => o.id === id)!
    const rest = { ...args }
    const path = operation.path.replace(/\{(\w+)\}/g, (_, name) => {
      const value = rest[name]
      delete rest[name]
      return value
    })
    if (operation.method === 'get') return this.request('GET', `${PLUGIN_BASE}${path}?${new URLSearchParams(rest)}`)
    return this.request('POST', PLUGIN_BASE + path, operation.once ? { requestId: randomUUID(), ...rest } : rest)
  }
  async named(type: string, name: string) {
    const found = Object.values(await this.list(type)).filter((r) => [r.displayName, r.name, r.title, r.procedure?.title].includes(name))
    if (found.length !== 1) throw new Error(`${found.length} ${type} named ${name}`)
    return found[0]
  }
  async scheduleOf(unit: string, title: string) {
    const { id } = await this.named('Components', unit)
    return Object.values(await this.list('Definitions')).find((d) => d.target.id === id && d.procedure.title === title)
  }
  bytes = async (id: string) =>
    Buffer.from(
      await (await fetch(`${this.origin}${PLUGIN_BASE}/documents/${id}/content`, { headers: this.token ? { authorization: `Bearer ${this.token}` } : {} })).arrayBuffer()
    )
  settings = async () => (await this.call('getGenerationStatus')).settings

  /** Everything stored, for proving that nothing changed. */
  async everything() {
    const types = ['Systems', 'Locations', 'Parties', 'Models', 'Components', 'Templates', 'Documents', 'Meters', 'Definitions', 'Tasks', 'Incidents']
    const { enabled, revision, installationId } = await this.settings()
    const lists = await Promise.all(types.map(async (t) => [t, await this.list(t)] as const))
    const records = Object.fromEntries(lists) as Record<string, Record<string, any>>
    // Each note by itself, with its text and its place among those of its incident.
    const notes = Object.values(records.Incidents!).flatMap((i) => i.notes.map((n: any, place: number) => ({ ...n, incidentId: i.id, place })))
    records.IncidentNotes = Object.fromEntries(await Promise.all(notes.map(async ({ id, title, notedOn, incidentId, place, memoId }: any) => [id, { id, title, notedOn, incidentId, place, text: (await this.call('readMemo', { memoId })).content }])))
    for (const i of Object.values(records.Incidents!)) delete i.notes
    return { records, settings: { enabled, revision, installationId } }
  }
  /** How many records there are of each type. Copies with the same name count here. */
  async counts() {
    const { records } = await this.everything()
    return Object.fromEntries(Object.entries(records).map(([type, all]) => [type, Object.keys(all).length]))
  }
  /**
   * The same content with names in place of IDs, and without what differs
   * between any two installations: revisions, timestamps and recorders. Two
   * records with the same name would hide each other, so that is an error.
   */
  async meaning() {
    const { records } = await this.everything()
    const names = new Map<string, string>()
    const add = (type: string, name: (r: any) => unknown) => {
      const taken = new Set<string>()
      for (const r of Object.values(records[type]!)) {
        const key = `${type}:${name(r)}`
        if (taken.has(key)) throw new Error(`Two records are called ${key}`)
        taken.add(key)
        names.set(r.id, key)
      }
    }
    for (const t of ['Systems', 'Locations']) add(t, (r) => r.name)
    add('Parties', (r) => r.displayName)
    add('Documents', (r) => r.title)
    add('Models', (r) => r.modelNumber)
    add('Meters', (r) => r.displayName)
    add('Templates', (r) => `${r.procedure.title} for ${names.get(r.modelId)}`)
    add('Components', (r) => `${r.displayName} ${r.serialNumber}${r.status === 'retired' ? ' retired' : ''}`)
    add('Definitions', (r) => `${r.procedure.title} on ${names.get(r.target.id)}`)
    add('Tasks', (r) => `${r.title} on ${names.get(r.target.id)}${r.completion ? ` done ${r.completion.serviceDate}` : ''}`)
    add('Incidents', (r) => r.title)
    add('IncidentNotes', (r) => `${r.title} for ${names.get(r.incidentId)}`)
    const local = /^(revision|recordedAt|recorderId|decidedAt|dueNowAt|currentObservationId|observationId|detectedAt|freshness|occurrenceId|openOccurrenceId|lastActivity|memoId)$/
    const plain = (v: any): any => {
      if (typeof v === 'string') return names.get(v) ?? v
      if (Array.isArray(v)) return v.map(plain).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !local.test(k)).map(([k, x]) => [k, plain(x)]))
      return v
    }
    const links = async (kind: string, type: string) => Object.fromEntries(await Promise.all(Object.keys(records[type]!).map(async (id) => [names.get(id)!, plain(await this.call('listDocumentLinks', { ownerKind: kind, ownerId: id }))])))
    const forecasts = Object.fromEntries(
      await Promise.all(Object.values(records.Definitions!).map(async (d) => [names.get(d.id)!, plain((await this.call('getForecast', { definitionId: d.id })).due)]))
    )
    return {
      records: Object.fromEntries(Object.entries(records).map(([t, all]) => [t, Object.fromEntries(Object.values(all).map((r) => [names.get(r.id)!, plain(r)]))])),
      links: { ...(await links('model', 'Models')), ...(await links('template', 'Templates')) },
      forecasts
    }
  }
}

// What a plan lets change aboard, in the API's own terms. Written apart from the
// toolkit's code, so that a mistake there can't excuse itself here.
const DONE = ['state', 'occurrenceId', 'completion.recordedAt', 'completion.recorderId', 'completion.missedCount']
export const FIELDS: Record<string, Record<string, string[]>> = {
  Systems: { name: ['name'], parent: ['parentSystemId'] },
  Locations: { name: ['name'], parent: ['parentLocationId'] },
  Parties: { kind: ['kind'], name: ['displayName'] },
  Documents: { title: ['title'], documentType: ['type'], edition: ['documentRevision'], party: ['partyId'], locator: ['locator'], readOnly: ['readOnly'], text: ['byteLength', 'contentDigest'] },
  Models: { manufacturer: ['manufacturer'], modelNumber: ['modelNumber'], variant: ['variant'], manuals: ['manualIds'] },
  Templates: { title: ['procedure.title'], description: ['procedure.description'], recurrence: ['procedure.calendar', 'procedure.usage'], sources: ['sourceDocumentIds'] },
  Meters: { name: ['displayName'], component: ['componentId'], quantity: ['quantity'], source: ['sourceMode', 'path'], maxAge: ['maxAgeSeconds'], offsets: ['currentOffset', 'cumulativeReading', 'physicalReading'], reading: ['physicalReading', 'cumulativeReading', 'observedAt', 'currentObservationId', 'source'] },
  Components: { name: ['displayName'], model: ['modelId'], parent: ['parentComponentId'], location: ['locationId'], systems: ['systemIds'], serialNumber: ['serialNumber'], installedOn: ['installedOn'], notes: ['notes'], links: ['links'], documents: ['documentIds'], lifecycle: ['status', 'removedOn'] },
  Definitions: { title: ['ownProcedure.title', 'procedure.title'], description: ['ownProcedure.description', 'procedure.description'], recurrence: ['ownProcedure.calendar', 'ownProcedure.usage', 'procedure.calendar', 'procedure.usage'], meter: ['meterId'], calendarLeadDays: ['calendarLeadDays'], usageLead: ['usageLead'], readMeter: ['readingMeterId'], reminder: ['completedByReading'], category: ['category'], severity: ['severity'], priority: ['priority'], start: ['schedule.initial'], paused: ['status'] },
  Tasks: {
    title: ['title'], description: ['description'], target: ['target'], parent: ['parentTaskId'], category: ['category'], severity: ['severity'], priority: ['priority'], assignee: ['assigneeId'], notes: ['notes'], readMeter: ['readingMeterId'], deadline: ['due'],
    lifecycle: [...DONE, 'cancellation'], serviceDate: ['completion.serviceDate', 'completion.dateQuality'], reading: ['completion.reading'], performer: ['completion.performerId'], serviceNotes: ['completion.notes'], cost: ['completion.cost', 'completion.currency'], fixedDate: ['completion.fixedDate', 'completion.missedCount'], evidence: ['documentIds']
  },
  Incidents: { title: ['title'], status: ['status'], start: ['startedOn', 'startedAt'], summary: ['summary'], cause: ['cause', 'causeCertainty'], involved: ['targets'], tasks: ['taskIds'], documents: ['documentIds'] },
  IncidentNotes: { incident: ['incidentId', 'place'], title: ['title'], notedOn: ['notedOn', 'place'], text: ['text'] }
}
const EFFECTS: Record<string, string[]> = {
  cancel: ['state', 'cancellation'], transfer: ['target', 'definitionId', 'occurrenceId', 'parentComponentId', 'due'], detach: ['parentComponentId'], erase: ['completion', 'documentIds', 'state'],
  completeReminder: ['state', 'completion'], retireSchedule: ['status'], returnPaused: ['status'], settleTotal: ['completion.reading'], unbind: ['meterId', 'usageLead'], clearNotice: ['usageLead', 'calendarLeadDays']
}
/** Follows from other records, or from the moment it is read. */
const DERIVED: Record<string, RegExp> = {
  Documents: /^available$/,
  Models: /^templateIds$/,
  Meters: /^(freshness|reviewPending)$/,
  Components: /^(manufacturer|modelNumber|variant)$/,
  Definitions: /^schedule\.(?!initial|conflict)/,
  // Every link is in documentIds.
  Tasks: /^(evidenceIds|childCount|completedChildCount|canceledChildCount)$/,
  Incidents: /^lastActivity$/,
  // Every note that comes before it moves it.
  IncidentNotes: /^place$/
}
type Everything = Awaited<ReturnType<Api['everything']>>
/** A record's fields as paths, down to the values that a plan names. */
export function flat(record: any, type: string): Map<string, string> {
  const fields = new Map<string, string>()
  const open = /^(completion|schedule|procedure|ownProcedure)$/
  const add = (path: string, v: any) => {
    const unknown = path === 'completion.reading' && v?.quality === 'unknown'
    if (v === null || v === undefined || unknown || (path === 'completion.dateQuality' && v === 'unknown')) return
    if (open.test(path)) for (const [k, x] of Object.entries(v)) add(`${path}.${k}`, x)
    else if (!DERIVED[type]?.test(path)) fields.set(path, JSON.stringify(v))
  }
  for (const [k, v] of Object.entries(record)) if (k !== 'revision') add(k, v)
  return fields
}

/**
 * Everything that changed aboard without being in the plan. `meanwhile` names
 * what the crew did in the same time, as type and ID.
 */
export function surprises(before: Everything, after: Everything, plan: any, meanwhile: string[] = []): string[] {
  const may = new Set(meanwhile)
  const whole = (type: string, id: string) => may.has(`${type}/${id}`)
  const short = (type: string) => type.replace('shipkeeper', '')
  const allow = (type: string, id: string, fields: string[] = []) => fields.forEach((f) => may.add(`${type}/${id}/${f}`))
  const isAllowed = (type: string, id: string, path: string) => [...may].some((m) => m.startsWith(`${type}/${id}/`) && (path === m.slice(type.length + id.length + 2) || path.startsWith(`${m.slice(type.length + id.length + 2)}.`)))
  const actual = (type: string, id: string) => {
    const [kind, unit, template] = id.split(':')
    if (kind !== 'inherited') return id
    return Object.values({ ...before.records[type], ...after.records[type] }).find((d) => d.target.id === unit && d.templateId === template)?.id ?? id
  }
  const opens = new Set<string>()
  for (const c of plan.changes) {
    const type = short(c.type)
    const id = actual(type, c.id)
    if (c.add) may.add(`${type}/${id}`)
    if (c.add && type === 'Tasks' && c.values.lifecycle?.to.state !== 'completed') opens.add(c.name)
    for (const group of [...Object.keys(c.values), ...Object.keys(c.sets)]) allow(type, id, FIELDS[type]![group])
    for (const e of c.effects) allow(short(e.type), actual(short(e.type), e.id), EFFECTS[e.action])
    // A waiting reading that fits the new counter becomes the current one.
    if (c.effects.some((e: any) => ['countReading', 'settleFeed'].includes(e.action))) allow(type, id, ['currentObservationId', 'observedAt', 'source'])
    // A unit takes its schedules with it, and brings those of its model.
    const gone = c.values.lifecycle?.to.status === 'retired'
    if (type === 'Components' || type === 'Templates') {
      for (const d of Object.values(after.records.Definitions!)) {
        const unit = d.target.id === id
        if (unit && gone) allow('Definitions', d.id, ['status'])
        if (d.templateId && ((unit && (c.add || c.values.model)) || (type === 'Templates' && d.templateId === id && c.add))) may.add(`Definitions/${d.id}`)
        if (type === 'Templates' && d.templateId === id) allow('Definitions', d.id, ['procedure'])
      }
    }
  }
  for (const c of plan.conflicts.filter((x: any) => x.decision && x.decision.choose !== 'vessel')) {
    // Evidence waits for its review until the same plan settles it.
    if (c.group === 'outstanding') allow('Definitions', actual('Definitions', c.recordId), ['schedule.conflict'])
    for (const t of [c.vessel, ...(c.vessel?.tasks ?? []), ...(Array.isArray(c.vessel) ? c.vessel : [])]) {
      if (t?.task) allow('Tasks', t.task, ['state', 'due', 'cancellation', 'title', 'description', ...(c.decision.choose === 'completeExisting' ? ['completion', 'documentIds'] : [])])
    }
  }
  const found: string[] = []
  if (JSON.stringify(before.settings) !== JSON.stringify(after.settings)) found.push('settings')
  for (const [type, all] of Object.entries(after.records)) {
    for (const id of Object.keys(before.records[type]!)) if (!all[id] && !whole(type, id)) found.push(`${type}/${id} is gone`)
    for (const [id, record] of Object.entries(all)) {
      if (whole(type, id)) continue
      const old = before.records[type]![id]
      if (!old) {
        // Work the vessel numbers, or makes, itself.
        const scheduled = type === 'Tasks' && record.occurrenceId && (after.settings.enabled || opens.size > 0)
        if (!scheduled) found.push(`${type}/${id} is new`)
        continue
      }
      const [a, b] = [flat(old, type), flat(record, type)]
      for (const path of new Set([...a.keys(), ...b.keys()])) {
        if (a.get(path) !== b.get(path) && !isAllowed(type, id, path)) found.push(`${type}/${id}/${path}: ${a.get(path) ?? 'none'} became ${b.get(path) ?? 'none'}`)
      }
    }
  }
  return found
}

type Match = (method: string, path: string) => boolean
interface Rule {
  match: Match
  /** Runs when a matching request arrives, before the vessel sees it. It never does if this returns false. */
  before?: () => unknown
  /** Runs once the vessel has answered. The answer is withheld if this returns false. */
  after?: () => boolean | void
}
/** A network between the toolkit and the vessel, with faults on request. */
export async function startProxy(target: string, tls?: { key: string; cert: string }) {
  let rules: Rule[] = []
  let broken: { match: Match; status: number } | null = null
  const writes: string[] = []
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = req.url!
    const isWrite = req.method === 'PUT' || (req.method === 'POST' && !/\/(validate|review|preview)/.test(path))
    const rule = rules.find((r) => r.match(req.method!, path))
    if (rule) rules = rules.filter((r) => r !== rule)
    if ((await rule?.before?.()) === false || res.destroyed) return void req.socket.destroy()
    if (broken?.match(req.method!, path)) {
      req.resume()
      return void res.writeHead(broken.status, { 'content-type': 'application/json' }).end('{"message":"Out of order"}')
    }
    if (isWrite) writes.push(`${req.method} ${path}`)
    const upstream = request(target + path, { method: req.method, headers: req.headers }, (answer) => {
      const chunks: Buffer[] = []
      answer.on('data', (c) => chunks.push(c))
      answer.on('end', () => {
        if (rule?.after?.() === false) return void res.destroy()
        res.writeHead(answer.statusCode!, answer.headers)
        res.end(Buffer.concat(chunks))
      })
    })
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  }
  const server = tls ? createSecureServer(tls, handle) : createServer(handle)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    origin: `${tls ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}`,
    writes,
    once: (rule: Rule) => void rules.push(rule),
    /** Answers every matching request with an error, until called with null. */
    fail: (match: Match | null, status = 500) => void (broken = match && { match, status }),
    pending: () => rules.length,
    clear: () => void (rules = []),
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(done)))
  }
}
