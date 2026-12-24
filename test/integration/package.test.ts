// The package as it would be published: what is in it, and the setup run from an
// installed copy with nothing outside this computer in reach (D04, D45, D49).
// Run `npm run build` first, since it packs what is there.
import { type ChildProcess, execFile, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COLLECTIONS, OPERATIONS } from '../../src/api/operations.js'
import { RUNNERS, everyday } from '../../src/mcp/on-demand.js'
import { TOOLS } from '../../src/mcp/tools.js'
import { jpegOf, letters, pixelsOf, scene, write } from '../unit/image-files.js'
import { pdfOf } from '../unit/pdf-files.js'

const ROOT = resolve(__dirname, '../..')
const PLUGIN = '/plugins/signalk-shipkeeper'
const run = promisify(execFile)

/**
 * macOS can deny a command and everything it starts any connection that leaves
 * this computer, without special rights. `ps` carries its own privileges, which
 * a restricted process may not start, so it alone runs outside.
 */
const PROFILE = `(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*") (remote unix-socket))
(deny process-exec (literal "/bin/ps"))
(allow process-exec (literal "/bin/ps") (with no-sandbox))`
const SANDBOX = '/usr/bin/sandbox-exec'
const blocks = process.platform === 'darwin' && existsSync(SANDBOX)
const confined = (command: string, args: string[]): [string, string[]] => (blocks ? [SANDBOX, ['-p', PROFILE, command, ...args]] : [command, args])

let scratch: string
let installed: string
let bin: string
const workspaces: string[] = []

/** Installs the packed file beside its dependencies, copied from here so that nothing is fetched. */
async function install() {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'shipkeeper-package-')))
  const { stdout } = await run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { cwd: ROOT, maxBuffer: 50_000_000 })
  const [packed] = Object.values<{ filename: string }>(JSON.parse(stdout))
  await run('tar', ['-xzf', join(scratch, packed!.filename), '-C', scratch])
  const modules = join(scratch, 'node_modules')
  installed = join(modules, 'signalk-shipkeeper')
  mkdirSync(modules)
  cpSync(join(scratch, 'package'), installed, { recursive: true })
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')).packages as Record<string, { dev?: boolean; devOptional?: boolean; optional?: boolean }>
  for (const [path, { dev, devOptional, optional }] of Object.entries(lock)) {
    if (!path || dev || devOptional || (optional && !existsSync(join(ROOT, path)))) continue
    mkdirSync(dirname(join(scratch, path)), { recursive: true })
    // Packages nested inside another come with entries of their own.
    cpSync(join(ROOT, path), join(scratch, path), { recursive: true, filter: (from) => !from.slice(join(ROOT, path).length).includes('/node_modules') })
  }
  bin = join(installed, JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).bin['shipkeeper-setup'])
}

const running = new Set<ChildProcess>()
/** Runs a command of the installed toolkit, as `shipkeeper-setup` would. */
async function setup(workspace: string, ...args: string[]): Promise<any> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SHIPKEEPER_|NODE_OPTIONS|NODE_PATH)/.test(k)))
  const child = spawn(...confined(process.execPath, [bin, ...args, '--workspace', workspace, '--json']), {
    cwd: workspace, env: { ...env, SHIPKEEPER_STOP_WITH: String(process.pid) }, stdio: ['ignore', 'pipe', 'pipe']
  })
  running.add(child)
  const [out, text] = [[] as Buffer[], [] as Buffer[]]
  child.stdout.on('data', (d) => out.push(d))
  child.stderr.on('data', (d) => text.push(d))
  const code = await new Promise((done) => child.once('close', done))
  running.delete(child)
  if (code !== 0) throw new Error(`${args.join(' ')} ended with ${code}:\n${Buffer.concat([...text, ...out])}`)
  return JSON.parse(Buffer.concat(out).toString())
}
const workspace = () => {
  const dir = mkdtempSync(join(scratch, 'boat-'))
  workspaces.push(dir)
  return dir
}

beforeAll(async () => {
  for (const built of ['dist/index.js', 'public/index.html']) if (!existsSync(join(ROOT, built))) throw new Error(`${built} is missing. Run npm run build first.`)
  await install()
}, 120_000)
afterAll(async () => {
  for (const child of running) child.kill()
  for (const dir of workspaces) await setup(dir, 'sandbox', 'stop').catch(() => {})
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

describe('the package', () => {
  const read = (path: string) => readFileSync(join(installed, path), 'utf8')

  it('holds the app, provider, references, MCP adapter, skill and toolkit', () => {
    for (const file of ['dist/index.js', 'dist/mcp/server.js', 'dist/files/pdf-worker.mjs', 'dist/files/pdfjs/pdf.worker.min.mjs', 'dist/files/pdfjs/LICENSE', 'docs/reference/rest.md', 'docs/reference/mcp.md', 'skills/shipkeeper-setup/SKILL.md', 'skills/shipkeeper-troubleshooting/SKILL.md', 'toolkit/README.md', 'toolkit/setup.schema.json', 'fonts/DejaVuSans.ttf', 'assets/icon.svg', 'README.md', 'LICENSE']) {
      expect(existsSync(join(installed, file)), file).toBe(true)
    }
    const contract = JSON.parse(read('docs/reference/openapi.json'))
    const described = Object.values<Record<string, { operationId: string }>>(contract.paths).flatMap((methods) => Object.values(methods).map((o) => o.operationId))
    for (const { id } of OPERATIONS) expect(described, id).toContain(id)
    for (const { name } of TOOLS) expect(read('docs/reference/mcp.md'), name).toContain(name)
    // Every script, style and font the app's page starts with is in the package.
    const assets = [...read('public/index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!)
    expect(assets.length).toBeGreaterThan(1)
    for (const asset of assets) {
      const { origin, pathname } = new URL(asset, 'http://boat/signalk-shipkeeper/')
      expect([origin, pathname.startsWith('/signalk-shipkeeper/')], asset).toEqual(['http://boat', true])
      expect(existsSync(join(installed, 'public', pathname.replace('/signalk-shipkeeper/', ''))), asset).toBe(true)
    }
  })

  it('leaves out source code, tests and local files', () => {
    const found = readdirSync(installed).sort()
    for (const name of ['src', 'test', 'web', 'scripts', 'node_modules', 'private', 'REQUIREMENTS.md', 'AGENTS.md']) expect(found).not.toContain(name)
    const files = readdirSync(installed, { recursive: true }).map(String)
    expect(files.filter((f) => /\.(test\.[jt]s|sqlite|log|tgz|env)$/.test(f))).toEqual([])
  })

  it('offers nothing that was left for later', () => {
    const later = /\btrips?\b|departure|checklist|inventor|replenish|extract|\bocr\b/i
    const words = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_/{}-]/g, ' ')
    const names = [...Object.keys(COLLECTIONS), ...OPERATIONS.flatMap((o) => [o.id, o.path]), ...TOOLS.map((t) => t.name)].map(words)
    expect(names.filter((n) => later.test(n))).toEqual([])
  })
})

describe('setup from the installed package, with no internet', () => {
  it.runIf(blocks)('cannot reach anything outside this computer', async () => {
    // 192.0.2.1 is reserved for documentation, so nothing would answer there anyway.
    const attempt = `require('node:net').connect(9, '192.0.2.1').on('error', (e) => console.log(e.code)).on('connect', () => console.log('connected'))`
    const { stdout } = await run(...confined(process.execPath, ['-e', attempt]), { timeout: 10_000 })
    expect(stdout.trim()).toBe('EPERM')
  })

  it('populates a sandbox from the example and transfers it to another installation', async () => {
    const [boat, aboard] = [workspace(), workspace()]
    cpSync(join(installed, 'toolkit/example'), boat, { recursive: true })
    const sandbox = await setup(boat, 'sandbox', 'start')
    const vessel = await setup(aboard, 'sandbox', 'start')
    const origin = new URL(vessel.url).origin
    expect(sandbox).toMatchObject({ state: 'running', generation: false })
    expect(await setup(boat, 'validate')).toEqual({ valid: true, problems: [] })
    const populated = await setup(boat, 'populate')
    expect(populated).toMatchObject({ failed: [], conflicts: [] })
    expect(populated.written).toBeGreaterThan(20)
    expect((await setup(boat, 'populate')).written).toBe(0)
    expect((await setup(boat, 'gaps')).gaps).toContainEqual(expect.objectContaining({ kind: 'identification', name: 'Port Alternator' }))

    const plan = await setup(boat, 'plan', '--to', origin)
    expect(plan).toMatchObject({ conflicts: [], destination: { id: vessel.installationId } })
    const applied = await setup(boat, 'apply', '--to', origin, '--plan', plan.id, '--confirm', vessel.installationId)
    expect(applied).toMatchObject({ failed: [], verification: { ok: true, problems: [], generation: false } })
    expect(applied.verification.counts.vessel).toEqual(applied.verification.counts.sandbox)

    // What the installed copy serves is the installed copy.
    const page = await (await fetch(`${origin}/signalk-shipkeeper/`)).text()
    expect(page).toBe(readFileSync(join(installed, 'public/index.html'), 'utf8'))
    const client = new Client({ name: 'package-test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}${PLUGIN}/mcp`)))
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([...everyday(true).map((t) => t.name), 'describe_tools', ...RUNNERS].sort())
    const history: any = await client.callTool({ name: 'list_service_history', arguments: {} })
    expect(JSON.parse(history.content[0].text).total).toBeGreaterThan(0)
    // It reads PDFs with the parts of PDF.js that it brings along. Nothing else here has any.
    expect(existsSync(join(scratch, 'node_modules/pdfjs-dist'))).toBe(false)
    const documentId = randomUUID()
    const contentBase64 = (await pdfOf(['Contents', 'Replace the impeller every 500 hours.'])).toString('base64')
    const uploaded = await client.callTool({ name: 'upload_document', arguments: { documentId, title: 'Manual', type: 'manual', originalFilename: 'manual.pdf', mediaType: 'application/pdf', contentBase64 } })
    expect(uploaded.isError).toBeFalsy()
    const found: any = await client.callTool({ name: 'find_in_document', arguments: { documentId, search: 'impeller hours' } })
    expect(JSON.parse(found.content[0].text)).toMatchObject({ total: 1, pageCount: 2, matches: [{ page: 2 }] })
    // And it shows pictures with the decoders that it brings along.
    expect(existsSync(join(scratch, 'node_modules/@jsquash'))).toBe(false)
    const photo = randomUUID()
    const picture = (await jpegOf(write(scene(2400, 1600), 'SN-4096-KX', 300, 400, 8))).toString('base64')
    await client.callTool({ name: 'upload_document', arguments: { documentId: photo, title: 'Nameplate', type: 'photo', originalFilename: 'plate.jpg', mediaType: 'image/jpeg', contentBase64: picture } })
    const seen: any = await client.callTool({ name: 'view_document', arguments: { documentId: photo } })
    expect(letters(await pixelsOf(Buffer.from(seen.content[1].data, 'base64')), 10, 300 * (1568 / 2400), 400 * (1568 / 2400), 8 * (1568 / 2400))).toBe('SN-4096-KX')
    await client.close()

    if (blocks) return
    // Elsewhere only open connections can be checked. At startup Signal K itself
    // fetches the App Store's plugin list, and drops that connection seconds later.
    for (const dir of [boat, aboard]) {
      const { pid } = JSON.parse(readFileSync(join(dir, '.shipkeeper/sandbox.json'), 'utf8')).current
      const outside = () => {
        // lsof exits with 1 and prints nothing when there are no connections at all.
        const open = spawnSync('lsof', ['-w', '-a', '-p', String(pid), '-iTCP', '-sTCP:ESTABLISHED', '-Fn', '-nP'], { encoding: 'utf8' })
        expect({ error: open.error, stderr: open.stderr }).toEqual({ error: undefined, stderr: '' })
        return open.stdout.split('\n').filter((l) => l.startsWith('n') && !/->(127\.0\.0\.1|\[::1\]):/.test(l))
      }
      await expect.poll(outside, { timeout: 20_000, interval: 500 }).toEqual([])
    }
  }, 180_000)
})
