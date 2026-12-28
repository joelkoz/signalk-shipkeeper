// The release checks in docs/setup-toolkit.md, run through the command line
// against a real sandbox and a separate simulated vessel.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type TestServer, startServer } from './server.js'
import { Api, BIN, HOUR, Workspace, cleanUp, scratch, startProxy } from './toolkit-helpers.js'

let server: TestServer
let vessel: Api
let proxy: Awaited<ReturnType<typeof startProxy>>
beforeAll(async () => {
  server = await startServer()
  vessel = new Api(server.origin, server.token('writer'))
  proxy = await startProxy(server.origin)
})
afterAll(async () => {
  await cleanUp()
  await proxy?.close()
  await server?.dispose()
})
const count = async (api: Api, type: string) => Object.keys(await api.list(type)).length
const sandboxOf = async (w: Workspace) => new Api(new URL((await w.ok('sandbox', 'start')).url).origin)
const isPut = (type: string) => (method: string, path: string) => method === 'PUT' && path.includes(`shipkeeper${type}/`)
const storedFiles = () => readdirSync(join(server.configDir, 'plugin-config-data/signalk-shipkeeper/uploads'))

describe('initial setup', () => {
  let w: Workspace
  let sandbox: Api
  const portName = 'Port Engine'
  beforeAll(async () => {
    w = new Workspace(server.token('writer'), { example: true })
    sandbox = await sandboxOf(w)
  })

  it('starts a private sandbox of its own, with generation off', async () => {
    const status = await w.ok('sandbox', 'status')
    expect(status).toMatchObject({ state: 'running', generation: false })
    expect(status.port).not.toBe(3000)
    expect(status.installationId).not.toBe((await vessel.settings()).installationId)
    const settings = w.read(`.shipkeeper/sandboxes/${status.id}/settings.json`)
    expect(settings).toMatchObject({ mdns: false, pipedProviders: [] })
  })

  it('validates without writing anything', async () => {
    const before = await sandbox.everything()
    expect(await w.ok('validate')).toEqual({ valid: true, problems: [] })
    w.edit((i) => (i.components[0].model = 'nobody'))
    const { code, out } = await w.run('validate')
    expect(code).toBe(1)
    expect(out.problems).toContainEqual({ key: 'engine-port', field: 'model', message: 'There is no models record with the key nobody' })
    expect((await w.run('populate')).code).toBe(1)
    w.edit((i) => (i.components[0].model = 'model-d100'))
    expect(await sandbox.everything()).toEqual(before)
  })

  it('reads a survey as an inventory, without inferring service or current hours', async () => {
    const readings: any[] = []
    w.edit((i) => {
      for (const m of i.meters) {
        readings.push(m.currentReading)
        delete m.currentReading
      }
    })
    expect((await w.ok('populate')).conflicts).toEqual([])
    const units = Object.values(await sandbox.list('Components'))
    const engines = units.filter((u) => u.modelNumber === 'D100')
    expect(engines.map((e) => e.serialNumber).sort()).toEqual(['NL-1001', 'NL-1002'])
    expect(new Set(engines.map((e) => e.modelId)).size).toBe(1)
    const [old, current] = ['TW-88', 'TW-412'].map((s) => units.find((u) => u.serialNumber === s))
    expect(old).toMatchObject({ status: 'retired', removedOn: '2026-06-01' })
    expect(current).toMatchObject({ status: 'installed', replacesId: old.id })
    for (const m of Object.values(await sandbox.list('Meters'))) expect(m).toMatchObject({ physicalReading: null, freshness: 'missing' })
    const history = await sandbox.call('listServiceHistory', { pageSize: '500' })
    expect(history.items.filter((i: any) => i.task.completion.serviceDate?.startsWith('2024'))).toEqual([])
    const { gaps } = await w.ok('gaps')
    expect(gaps).toContainEqual(expect.objectContaining({ kind: 'meter', message: expect.stringContaining('Last seen on 2024-03-14') }))
    expect(gaps).toContainEqual(expect.objectContaining({ kind: 'identification', name: 'Port Alternator', message: 'No model' }))
    expect(Object.values(await sandbox.list('Documents')).map((d) => d.title)).not.toContain('Purchase survey 2024')
    w.edit((i) => i.meters.forEach((m: any, n: number) => (m.currentReading = readings[n])))
    expect((await w.ok('populate')).written).toBe(2)
  })

  it('adds nothing on a rerun, and renames the same unit', async () => {
    const before = await sandbox.everything()
    expect((await w.ok('populate')).written).toBe(0)
    expect(await sandbox.everything()).toEqual(before)
    const { id } = await sandbox.named('Components', portName)
    w.edit((i) => {
      i.components.find((c: any) => c.key === 'engine-port').name = 'Port Main Engine'
      // Leaving a record out says nothing about it.
      i.tasks = []
      for (const incident of i.incidents) delete incident.tasks
    })
    const rerun = await w.ok('populate')
    expect(rerun).toMatchObject({ written: 1, notInInput: [expect.stringContaining('Read the alternator nameplate')] })
    expect((await sandbox.get('Components', id)).displayName).toBe('Port Main Engine')
    for (const type of ['Components', 'Tasks', 'Documents', 'Definitions']) expect(await count(sandbox, type)).toBe(Object.keys(before.records[type]!).length)
  })

  it('rebuilds an equivalent installation in a fresh sandbox', async () => {
    const { tasks, incidents } = JSON.parse(readFileSync(join(__dirname, '../../toolkit/example/setup.json'), 'utf8'))
    w.edit((i) => Object.assign(i, { tasks, incidents }))
    await w.ok('populate')
    const before = await sandbox.meaning()
    const old = await w.ok('sandbox', 'status')
    await w.ok('sandbox', 'rebuild')
    const now = await w.ok('sandbox', 'status')
    expect(now).toMatchObject({ state: 'running', previous: 1 })
    expect((await w.run('sandbox', 'rebuild', '--port', '3000')).code).toBe(1)
    expect(await w.ok('sandbox', 'status')).toEqual(now)
    expect(now.installationId).not.toBe(old.installationId)
    expect(existsSync(old.directory)).toBe(true)
    sandbox = new Api(new URL(now.url).origin)
    expect(await count(sandbox, 'Components')).toBe(0)
    await w.ok('populate')
    expect(await sandbox.meaning()).toEqual(before)
    const invoice = await sandbox.named('Documents', 'Harbor Yard invoice 0117')
    const credited = Object.values(await sandbox.list('Tasks')).filter((t) => t.documentIds.includes(invoice.id))
    expect(credited).toHaveLength(3)
  })

  it('reports an edit made in the webapp and never overwrites it', async () => {
    const owner = await sandbox.named('Parties', 'Sam Example')
    const service = (await sandbox.call('listServiceHistory', { search: 'raw water pump' })).items[0].task
    await sandbox.call('correctService', { taskId: service.id, expectedRevision: service.revision, performerId: owner.id })
    const same = await w.run('populate')
    expect(same.code).toBe(2)
    expect(same.out.conflicts).toEqual([expect.objectContaining({ key: 'svc-pump-replacement-0117', group: 'performer' })])
    w.edit((i) => {
      i.parties.push({ key: 'diver', kind: 'person', name: 'Dee Example' })
      const s = i.services.find((x: any) => x.key === 'svc-pump-replacement-0117')
      Object.assign(s, { performer: 'diver', notes: 'Old pump kept as a spare' })
    })
    const both = await w.run('populate')
    expect(both.code).toBe(2)
    const [conflict] = both.out.conflicts
    expect(conflict).toMatchObject({ key: 'svc-pump-replacement-0117', group: 'performer', vessel: owner.id })
    expect(conflict.shown).toEqual({ original: 'Example Harbor Yard', vessel: 'Sam Example', sandbox: 'Dee Example' })
    expect((await sandbox.get('Tasks', service.id)).completion).toMatchObject({ performerId: owner.id, notes: null })
    w.edit((i) => (i.services.find((x: any) => x.key === 'svc-pump-replacement-0117').performer = 'owner'))
    expect((await w.ok('populate')).conflicts).toEqual([])
    expect((await sandbox.get('Tasks', service.id)).completion).toMatchObject({ performerId: owner.id, notes: 'Old pump kept as a spare' })
  })

  let planId: string
  let installation: string
  it('plans a transfer that writes to neither server', async () => {
    // A trial reading, to see what would come due.
    const meter = await sandbox.named('Meters', 'Starboard engine hours')
    await sandbox.call('recordReading', { meterId: meter.id, physicalReading: 5000 * HOUR, observedAt: new Date().toISOString() })
    const before = [await sandbox.everything(), await vessel.everything()]
    const plan = await w.ok('plan', '--to', proxy.origin)
    expect([await sandbox.everything(), await vessel.everything()]).toEqual(before)
    expect(proxy.writes).toEqual([])
    expect(plan).toMatchObject({ conflicts: [], attachments: { count: 8 } })
    expect(plan.notes).toContainEqual(expect.objectContaining({ kind: 'trialReading', name: 'Starboard engine hours' }))
    planId = plan.id
    installation = plan.destination.id
    const text = readFileSync(plan.path, 'utf8')
    for (const part of ['Nothing has been written', 'Harbor Yard invoice 0117', 'Conflicts to settle', 'Order of writing', installation]) expect(text).toContain(part)
    // What is approved is what is in the records, not only their names.
    for (const part of ['serial number: NL-1001', 'cost: 640.00 USD', '920 h on the counter on Port engine hours', 'every 12 months or every 100 h', 'retired on 2026-06-01']) expect(text).toContain(part)
  })

  it('needs an approval that names this vessel and plan', async () => {
    expect((await w.run('apply', '--to', proxy.origin, '--plan', planId)).code).toBe(1)
    expect((await w.run('apply', '--to', proxy.origin, '--plan', planId, '--confirm', randomUUID())).code).toBe(1)
    expect((await w.run('apply', '--to', proxy.origin, '--confirm', installation)).code).toBe(1)
    const reader = join(scratch('credentials'), 'token')
    writeFileSync(reader, server.token('reader'), { mode: 0o600 })
    const refused = await w.run('apply', '--to', proxy.origin, '--plan', planId, '--confirm', installation, '--token-file', reader)
    expect([refused.code, refused.out.code]).toEqual([1, 'denied'])
    expect(await count(vessel, 'Systems')).toBe(0)
  })

  const applyPlan = () => w.run('apply', '--to', proxy.origin, '--plan', planId, '--confirm', installation)

  it('resumes after being killed following an acknowledged write', async () => {
    // The next request proves that the previous answer was received.
    proxy.once({ match: isPut('Components'), after: () => void proxy.once({ match: () => true, before: () => void w.running!.kill('SIGKILL') }) })
    const killed = await applyPlan()
    expect([killed.code, killed.out]).toEqual([null, null])
    expect(await count(vessel, 'Components')).toBe(1)
  })

  it('resumes after being killed before the answer to a service record arrives', async () => {
    let lost = false
    proxy.once({
      match: (method, path) => method === 'POST' && path.endsWith('/history'),
      after: () => {
        lost = true
        w.running!.kill('SIGKILL')
        return false
      }
    })
    expect((await applyPlan()).code).toBe(null)
    expect(lost).toBe(true)
    expect(await count(vessel, 'Tasks')).toBe(1)
  })

  it('settles lost answers within a run by reading back, then finishes', async () => {
    const drop = () => false
    proxy.once({ match: (method, path) => method === 'POST' && path.endsWith('/history'), after: drop })
    proxy.once({ match: isPut('Tasks'), after: drop })
    const { code, out, text } = await applyPlan()
    expect(text).toBeTruthy()
    expect({ code, problems: out.verification?.problems, failed: out.failed }).toEqual({ code: 0, problems: [], failed: [] })
    expect(proxy.pending()).toBe(0)
  })

  it('leaves the vessel with the same records, history, forecasts and bytes', async () => {
    expect(await vessel.counts()).toEqual(await sandbox.counts())
    const [a, b] = [await sandbox.meaning(), await vessel.meaning()]
    const trial = a.records.Meters!['Meters:Starboard engine hours']
    expect(trial.physicalReading).toBe(5000 * HOUR)
    const live = b.records.Meters!['Meters:Starboard engine hours']
    expect(live.physicalReading).toBe(1025 * HOUR)
    delete a.records.Meters!['Meters:Starboard engine hours']
    delete b.records.Meters!['Meters:Starboard engine hours']
    expect(b).toEqual(a)
    // The performer corrected in the webapp came along.
    const owner = await vessel.named('Parties', 'Sam Example')
    expect((await vessel.call('listServiceHistory', { search: 'raw water pump' })).items[0].task.completion.performerId).toBe(owner.id)
    for (const [title, file] of [['Harbor Yard invoice 0117', 'yard-invoice-0117.pdf'], ['Northlight D100 operator manual', 'engine-manual.pdf']]) {
      const { id, contentDigest } = await vessel.named('Documents', title!)
      const bytes = await vessel.bytes(id)
      expect(bytes.equals(readFileSync(join(w.dir, 'files', file!)))).toBe(true)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(contentDigest)
    }
    expect(storedFiles()).toHaveLength(2)
    expect((await vessel.named('Documents', 'Life raft certificate')).locator).toBe('Blue binder, tab 4')
    // The note about one unit went to that unit, and not to the one before it or to their model (D128).
    const fitting = await vessel.named('Documents', 'Fitting the raw water pump')
    expect(fitting).toMatchObject({ sourceKind: 'memo', readOnly: false })
    expect(Object.values(await vessel.list('Components')).filter((c) => c.documentIds.length).map((c) => [c.serialNumber, c.documentIds])).toEqual([['TW-412', [fitting.id]]])
    expect((await vessel.settings()).enabled).toBe(false)
    expect((await vessel.call('listOutstandingTasks', {})).total).toBe(1)
  })

  it('writes nothing more when repeated', async () => {
    const before = await vessel.everything()
    proxy.writes.length = 0
    const { code, out } = await applyPlan()
    expect([code, out.done]).toEqual([0, 0])
    const plan = await w.ok('plan', '--to', proxy.origin)
    expect(plan).toMatchObject({ changes: 0, conflicts: [] })
    expect(proxy.writes).toEqual([])
    expect(await vessel.everything()).toEqual(before)
  })

  it('keeps the credential out of everything it wrote, and the vessel running without the sandbox', async () => {
    const token = server.token('writer').split('.')[2]!
    for (const file of w.files()) expect(readFileSync(file).includes(token), file).toBe(false)
    expect(await w.ok('sandbox', 'stop')).toEqual({ stopped: true })
    expect((await w.ok('sandbox', 'status')).state).toBe('stopped')
    expect((await vessel.call('getStatus')).running).toBe(true)
    expect((await w.ok('verify', '--to', proxy.origin, '--plan', planId)).ok).toBe(true)
  })
})

describe('reaching the vessel over https', () => {
  it('trusts the certificate it was given, and no other', async () => {
    // Made the way Signal K makes its own, so it is for "localhost" only.
    const { generate } = createRequire(join(process.env.SIGNALK_SERVER_DIR!, 'package.json'))('selfsigned')
    const make = () => generate([{ name: 'commonName', value: 'localhost' }], { days: 3650, keySize: 2048 })
    const [own, other] = await Promise.all([make(), make()])
    const dir = scratch('certificates')
    const [ownFile, otherFile] = [join(dir, 'own.pem'), join(dir, 'other.pem')]
    writeFileSync(ownFile, own.cert)
    writeFileSync(otherFile, other.cert)
    const secure = await startProxy(server.origin, { key: own.private, cert: own.cert })
    let reached = 0
    secure.once({ match: () => true, before: () => void reached++ })
    const w = new Workspace(server.token('writer'))
    try {
      const pull = (...more: string[]) => w.run('pull', '--from', secure.origin, ...more)
      const unknown = await pull()
      expect([unknown.code, unknown.out.error]).toEqual([1, expect.stringContaining('--ca-file')])
      expect(unknown.out.error).not.toMatch(/NODE_TLS|reject|insecure/i)
      expect((await pull('--ca-file', otherFile)).out.error).toContain('other than the one in --ca-file')
      expect((await pull('--ca-file', join(dir, 'none.pem'))).out.error).toContain('no certificate file')
      // Often set for servers with their own certificate. It must not open the door to any other.
      w.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
      expect((await pull()).code).toBe(1)
      expect((await pull('--ca-file', otherFile)).code).toBe(1)
      delete w.env.NODE_TLS_REJECT_UNAUTHORIZED
      expect(reached).toBe(0)
      expect((await pull('--ca-file', ownFile)).code).toBe(0)
    } finally {
      await secure.close()
    }
  })
})

describe('the sandbox process', () => {
  it('is reachable from this computer only, leaves the fixed ports alone, and goes when its run is gone', async () => {
    const owner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    const w = new Workspace(null)
    const { port } = await w.ok('sandbox', 'start')
    const { pid } = w.read('.shipkeeper/sandbox.json').current
    const listening = execFileSync('lsof', ['-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-Fn', '-nP'], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('n'))
    expect(listening).toContain(`n127.0.0.1:${port}`)
    expect(listening.filter((l) => !l.startsWith('n127.0.0.1:') || /:(8375|10110)$/.test(l))).toEqual([])
    await w.ok('sandbox', 'stop')

    // A port in use on another address is in use.
    const taken = createServer()
    await new Promise<void>((ready) => taken.listen(0, '::', ready))
    const busy = await w.run('sandbox', 'start', '--port', String((taken.address() as AddressInfo).port))
    expect([busy.code, busy.out.error]).toEqual([1, expect.stringContaining('in use')])
    await new Promise((closed) => taken.close(closed))

    w.owner = owner.pid!
    await w.ok('sandbox', 'start')
    const { pid: owned } = w.read('.shipkeeper/sandbox.json').current
    owner.kill('SIGKILL')
    const deadline = Date.now() + 15_000
    while ((await w.ok('sandbox', 'status')).state !== 'stopped') if (Date.now() > deadline) throw new Error(`${owned} outlived its owner`)
  })

  it('is only stopped if it really is the sandbox', async () => {
    const w = new Workspace(null)
    await w.ok('sandbox', 'start')
    const file = join(w.dir, '.shipkeeper/sandbox.json')
    const record = JSON.parse(readFileSync(file, 'utf8'))
    // As if the sandbox had died and its process ID had been given to this test.
    writeFileSync(file, JSON.stringify({ ...record, current: { ...record.current, pid: process.pid } }))
    expect(await w.ok('sandbox', 'stop')).toEqual({ stopped: false })
    expect((await w.run('populate')).code).toBe(1)
    writeFileSync(file, JSON.stringify(record))
    expect(await w.ok('sandbox', 'stop')).toEqual({ stopped: true })
  })
})

describe('the commands it prints', () => {
  it('can be run as they are, with the options that were needed', async () => {
    const w = new Workspace(server.token('writer'))
    const tokenFile = join(scratch('it\'s private'), 'token')
    writeFileSync(tokenFile, server.token('writer'), { mode: 0o600 })
    await w.ok('pull', '--from', proxy.origin)
    const sandbox = await sandboxOf(w)
    await w.ok('populate', '--baseline')
    const yard = await sandbox.named('Parties', 'Example Harbor Yard')
    await sandbox.edit('Parties', yard.id, { displayName: 'Example Yard' })
    const said = await w.text('plan', '--to', proxy.origin, '--token-file', tokenFile, '--trusted-network')
    const printed = /To approve it: shipkeeper-setup (.+)/.exec(said)![1]!
    expect(printed).toContain('--trusted-network')
    const { stdout: ran } = await promisify(execFile)('/bin/sh', ['-c', `"${process.execPath}" "${BIN}" ${printed}`], { cwd: scratch('elsewhere') })
    expect(ran).toContain('Verified')
    await vessel.edit('Parties', yard.id, { displayName: 'Example Harbor Yard' })
    // Verifying needs no plan to be named.
    expect((await w.run('verify', '--to', proxy.origin)).out.plan).toMatch(/^\d{4}-/)
  })

  it('leave out nothing about unfinished business', async () => {
    const w = new Workspace(server.token('writer'))
    expect((await w.run('verify', '--to', proxy.origin)).out.error).toContain('No plan has been applied')
  })
})

describe('updating a vessel in use', () => {
  let w: Workspace
  let sandbox: Api
  let installation: string
  const plan = () => w.run('plan', '--to', proxy.origin)
  const apply = (id: string, ...more: string[]) => w.run('apply', '--to', proxy.origin, '--plan', id, '--confirm', installation, ...more)
  beforeAll(async () => {
    // A generator with its own meter and history, entered aboard, and generation live.
    const room = await vessel.named('Locations', 'Engine Room')
    const system = await vessel.named('Systems', 'Electrical')
    const generator = await vessel.create('Components', { displayName: 'Generator', locationId: room.id, systemIds: [system.id], serialNumber: 'G-1' })
    const meter = await vessel.create('Meters', { componentId: await vessel.unit(), displayName: 'Generator hours', quantity: { kind: 'runtime' }, sourceMode: 'signalkWithFallback', path: 'electrical.generators.0.runTime', maxAgeSeconds: 86400 })
    await vessel.call('recordReading', { meterId: meter, physicalReading: 700 * HOUR, observedAt: new Date(Date.now() - 60_000).toISOString() })
    const schedule = await vessel.create('Definitions', { target: { kind: 'component', id: generator }, ownProcedure: { title: 'Generator oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }, meterId: meter })
    await vessel.call('recordService', { definitionId: schedule, completion: { serviceDate: '2026-03-01', dateQuality: 'actual', cost: '90.00', currency: 'USD', reading: { meterId: meter, quality: 'actual', physicalReading: 650 * HOUR } } })
    // An adjusted counter, so readings and totals differ.
    const { revision } = await vessel.get('Meters', meter)
    await vessel.call('adjustMeterOffset', { meterId: meter, expectedRevision: revision, offset: 10 * HOUR, reason: 'Hours before the counter was fitted' })
    const settings = await vessel.settings()
    await vessel.call('updateGenerationSettings', { expectedRevision: settings.revision, enabled: true })
    installation = settings.installationId
    w = new Workspace(server.token('writer'))
  })

  it('pulls a consistent copy, and treats an incomplete one as an error', async () => {
    const stranger = new Workspace(null)
    const denied = await stranger.run('pull', '--from', proxy.origin)
    expect([denied.code, denied.out.code]).toEqual([1, 'denied'])
    // One drop is made up for, so this one lasts.
    proxy.fail((_, path) => path.includes('/resources/shipkeeperTasks'), 500)
    expect((await w.run('pull', '--from', proxy.origin)).code).toBe(1)
    proxy.fail(null)
    for (const x of [stranger, w]) expect(existsSync(join(x.dir, '.shipkeeper/baselines'))).toBe(false)
    // Someone edits the vessel halfway through.
    const { id } = await vessel.named('Parties', 'Example Harbor Yard')
    proxy.once({ match: (_, path) => path.includes('/links/'), before: () => vessel.edit('Parties', id, { displayName: 'Example Boatyard' }) })
    const before = proxy.writes.length
    const pulled = await w.ok('pull', '--from', proxy.origin)
    expect(pulled).toMatchObject({ changedWhileReading: true, files: 3 })
    expect(w.read(`.shipkeeper/baselines/${pulled.id}.json`).dataset.records.shipkeeperParties[id].values.name).toBe('Example Boatyard')
    expect(proxy.writes).toHaveLength(before)
  })

  it('recreates the vessel in a sandbox, with generation off there and unchanged aboard', async () => {
    sandbox = await sandboxOf(w)
    const seeded = await w.ok('populate', '--baseline')
    expect({ failed: seeded.failed, differences: seeded.differences }).toEqual({ failed: [], differences: [] })
    expect((await sandbox.settings()).enabled).toBe(false)
    expect((await vessel.settings()).enabled).toBe(true)
    const [aboard, copy] = [await vessel.meaning(), await sandbox.meaning()]
    expect(copy.links).toEqual(aboard.links)
    expect(Object.keys(copy.records.Definitions!).sort()).toEqual(Object.keys(aboard.records.Definitions!).sort())
    expect(copy.records.Meters!['Meters:Generator hours']).toMatchObject({ sourceMode: 'signalkWithFallback', cumulativeReading: 710 * HOUR })
    expect((await plan()).out).toMatchObject({ changes: 0, conflicts: [] })
  })

  it('adds an alternator while the vessel records a generator service, and merges separate edits', async () => {
    const port = await vessel.named('Components', 'Port Main Engine')
    const room = await sandbox.named('Locations', 'Engine Room')
    const system = await sandbox.named('Systems', 'Electrical')
    await sandbox.create('Components', { displayName: 'Starboard Alternator', locationId: room.id, systemIds: [system.id], serialNumber: 'ALT-2' })
    await sandbox.edit('Components', port.id, { installedOn: '2019-05-01' })

    const schedule = await vessel.scheduleOf('Generator', 'Generator oil')
    const { items } = await vessel.call('listOutstandingTasks', {})
    expect(items.some((i: any) => i.task.definitionId === schedule.id)).toBe(false)
    await vessel.call('recordService', { definitionId: schedule.id, completion: { serviceDate: '2026-07-01', dateQuality: 'actual', reading: { meterId: schedule.meterId, quality: 'actual', physicalReading: 690 * HOUR, offsetId: null } } })
    await vessel.edit('Components', port.id, { serialNumber: 'NL-1001-B' })
    const aboard = { due: (await vessel.call('getForecast', { definitionId: schedule.id })).due, settings: await vessel.settings() }

    const { code, out } = await plan()
    expect({ code, conflicts: out.conflicts, changes: out.changes, merged: out.merged }).toEqual({ code: 0, conflicts: [], changes: 2, merged: ['Port Main Engine'] })
    expect(readFileSync(out.path, 'utf8')).toMatch(/Automatic merges\n\n- Port Main Engine/)
    const applied = await apply(out.id)
    expect({ code: applied.code, problems: applied.out.verification?.problems }).toEqual({ code: 0, problems: [] })
    expect(await vessel.get('Components', port.id)).toMatchObject({ serialNumber: 'NL-1001-B', installedOn: '2019-05-01' })
    await vessel.named('Components', 'Starboard Alternator')
    expect((await vessel.call('getForecast', { definitionId: schedule.id })).due).toEqual(aboard.due)
    expect(aboard.due.usage).toBe(790 * HOUR)
    expect(await vessel.settings()).toEqual(aboard.settings)
    const before = await vessel.everything()
    expect((await apply(out.id)).out.done).toBe(0)
    expect(await vessel.everything()).toEqual(before)
  })

  it('shows all three values of a conflict and holds back what depends on it', async () => {
    const starboard = await vessel.named('Components', 'Starboard Engine')
    const pump = (await vessel.call('listServiceHistory', { search: 'raw water pump' })).items[0].task
    const oil = await vessel.scheduleOf('Starboard Engine', 'Change engine oil and filter')
    const oilService = (await vessel.call('listServiceHistory', { componentId: starboard.id })).items.find((i: any) => i.task.definitionId === oil.id).task
    const room = await vessel.named('Locations', 'Engine Room')
    const saloon = await vessel.named('Locations', 'Saloon')
    const spare = await vessel.create('Meters', { componentId: await vessel.unit(), displayName: 'Starboard tachometer', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const task = (await vessel.list('Tasks'))
    const open = Object.values(task).find((t) => t.definitionId === oil.id && t.state === 'pending')
    expect(open).toBeUndefined()

    await sandbox.edit('Components', starboard.id, { serialNumber: 'NL-1002-S' })
    await vessel.edit('Components', starboard.id, { serialNumber: 'NL-1002-V' })
    await sandbox.edit('Locations', saloon.id, { parentLocationId: room.id })
    await vessel.edit('Locations', room.id, { parentLocationId: saloon.id })
    const correct = async (api: Api, id: string, change: object) => api.call('correctService', { taskId: id, expectedRevision: (await api.get('Tasks', id)).revision, ...change })
    await correct(sandbox, pump.id, { cost: '640.00', currency: 'EUR' })
    await correct(vessel, pump.id, { cost: '655.00', currency: 'USD' })
    await correct(sandbox, oilService.id, { reading: { meterId: oil.meterId, quality: 'actual', physicalReading: 965 * HOUR } })
    await vessel.edit('Definitions', oil.id, { meterId: spare })

    const { code, out } = await plan()
    expect(code).toBe(2)
    const find = (id: string) => out.conflicts.find((c: any) => c.id === id)
    expect(find(`shipkeeperComponents/${starboard.id}/serialNumber`)).toMatchObject({ original: 'NL-1002', vessel: 'NL-1002-V', sandbox: 'NL-1002-S' })
    expect(find(`shipkeeperTasks/${pump.id}/cost`)).toMatchObject({ original: { amount: '640.00', currency: 'USD' }, vessel: { amount: '655.00', currency: 'USD' }, sandbox: { amount: '640.00', currency: 'EUR' } })
    expect(find(`shipkeeperTasks/${oilService.id}/reading-meterBinding`)).toMatchObject({ kind: 'meterBinding', vessel: { scheduleMeter: 'Starboard tachometer' }, sandbox: { reading: { physical: 965 * HOUR } } })
    expect(find(`shipkeeperLocations/${saloon.id}/parent-cycle`)).toMatchObject({ kind: 'cycle', sandbox: room.id })
    expect(out.conflicts).toHaveLength(4)
    const text = readFileSync(out.path, 'utf8')
    for (const value of ['NL-1002', 'NL-1002-V', 'NL-1002-S', '655.00 USD', '640.00 EUR', '965 h on the counter']) expect(text).toContain(value)

    const before = await vessel.everything()
    expect((await apply(out.id)).code).toBe(1)
    const rest = await apply(out.id, '--partial')
    expect(rest.out.done).toBe(0)
    expect(await vessel.everything()).toEqual(before)

    w.decide({
      [`shipkeeperComponents/${starboard.id}/serialNumber`]: { choose: 'value', value: 'NL-1002-X' },
      [`shipkeeperTasks/${pump.id}/cost`]: { choose: 'vessel' },
      [`shipkeeperTasks/${oilService.id}/reading-meterBinding`]: { choose: 'sandbox' },
      [`shipkeeperLocations/${saloon.id}/parent-cycle`]: { choose: 'vessel' }
    })
    const settled = await plan()
    expect({ code: settled.code, unresolved: settled.out.unresolved }).toEqual({ code: 0, unresolved: 0 })
    const applied = await apply(settled.out.id)
    expect({ code: applied.code, problems: applied.out.verification?.problems, failed: applied.out.failed }).toEqual({ code: 0, problems: [], failed: [] })
    expect((await vessel.get('Components', starboard.id)).serialNumber).toBe('NL-1002-X')
    expect((await vessel.get('Tasks', pump.id)).completion).toMatchObject({ cost: '655.00', currency: 'USD' })
    expect((await vessel.get('Tasks', oilService.id)).completion.reading.physicalReading).toBe(965 * HOUR)
    expect((await vessel.get('Definitions', oil.id)).meterId).toBe(spare)
    expect((await vessel.get('Locations', saloon.id)).parentLocationId).toBeNull()
  })

  it('never overwrites a change made after the dry run, or during the transfer', async () => {
    const { id } = await vessel.named('Parties', 'Sam Example')
    await sandbox.edit('Parties', id, { displayName: 'Sam Sandbox' })
    const first = await plan()
    expect(first.code).toBe(0)
    await vessel.edit('Parties', id, { displayName: 'Sam Aboard' })
    const stale = await apply(first.out.id)
    expect(stale.code).toBe(2)
    expect(stale.out).toMatchObject({ state: 'replanned', done: 0 })
    expect(stale.out.plan.conflicts.filter((c: any) => !c.decision)).toEqual([expect.objectContaining({ original: 'Sam Example', vessel: 'Sam Aboard', sandbox: 'Sam Sandbox' })])
    expect((await vessel.get('Parties', id)).displayName).toBe('Sam Aboard')

    w.decide({ [`shipkeeperParties/${id}/name`]: { choose: 'sandbox' } })
    const second = await plan()
    expect(second.code).toBe(0)
    // This edit lands after the comparison, while the write is on its way.
    proxy.once({ match: isPut('Parties'), before: () => vessel.edit('Parties', id, { displayName: 'Sam Afloat' }) })
    const raced = await apply(second.out.id)
    expect([raced.code, raced.out.state]).toEqual([2, 'replanned'])
    expect((await vessel.get('Parties', id)).displayName).toBe('Sam Afloat')
    // An edit to something else on the same record does not get in the way.
    w.decide({ [`shipkeeperParties/${id}/name`]: { choose: 'sandbox' } })
    const third = await plan()
    proxy.once({ match: isPut('Parties'), before: () => vessel.edit('Parties', id, { kind: 'organization' }) })
    const merged = await apply(third.out.id)
    expect({ code: merged.code, problems: merged.out.verification?.problems }).toEqual({ code: 0, problems: [] })
    expect(await vessel.get('Parties', id)).toMatchObject({ displayName: 'Sam Sandbox', kind: 'organization' })
  })

  it('continues after an interruption right after an upload, with one file, one record and its links', async () => {
    const id = randomUUID()
    const content = new Uint8Array(400_000).map((_, i) => (i * 7) % 256)
    const query = new URLSearchParams({ title: 'Generator manual', type: 'manual', originalFilename: 'generator.pdf', mediaType: 'application/pdf' })
    const sent = await fetch(`${sandbox.origin}/plugins/signalk-shipkeeper/documents/${id}/content?${query}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: content })
    expect(sent.status).toBe(200)
    const model = Object.values(await sandbox.list('Models')).find((m) => m.modelNumber === 'P20')
    await sandbox.call('linkDocument', { ownerKind: 'model', ownerId: model.id, documentId: id })
    const files = storedFiles().length
    const { out } = await plan()
    expect(out.attachments).toMatchObject({ count: 1, bytes: content.length })
    proxy.once({ match: (method, path) => method === 'POST' && path.includes(`/documents/${id}/content`), after: () => void proxy.once({ match: () => true, before: () => void w.running!.kill('SIGKILL') }) })
    expect((await apply(out.id)).code).toBe(null)
    expect(storedFiles()).toHaveLength(files + 1)

    const other = await startServer()
    try {
      const elsewhere = new Api(other.origin, other.token('writer'))
      const before = await elsewhere.everything()
      const refused = await w.run('apply', '--to', other.origin, '--plan', out.id, '--confirm', installation)
      expect(refused.code).toBe(1)
      expect(await elsewhere.everything()).toEqual(before)
    } finally {
      await other.dispose()
    }

    const resumed = await apply(out.id)
    expect({ code: resumed.code, problems: resumed.out.verification?.problems }).toEqual({ code: 0, problems: [] })
    expect(storedFiles()).toHaveLength(files + 1)
    expect(Object.values(await vessel.list('Documents')).filter((d) => d.title === 'Generator manual')).toHaveLength(1)
    expect((await vessel.get('Models', model.id)).manualIds).toEqual([id])
    expect((await vessel.bytes(id)).equals(Buffer.from(content))).toBe(true)
  })

  it('never takes a record missing from the sandbox as a deletion', async () => {
    const { id, revision } = await sandbox.named('Components', 'Starboard Alternator')
    await sandbox.call('removeRecord', { type: 'components', id, expectedRevision: revision })
    const { code, out } = await plan()
    expect([code, out.changes]).toEqual([0, 0])
    expect(out.notes).toContainEqual(expect.objectContaining({ kind: 'missingFromSource', name: 'Starboard Alternator' }))
    await vessel.named('Components', 'Starboard Alternator')
  })
})
