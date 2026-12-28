import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { directory, load } from './toolkit.js'

let Client: any
let readToken: any
let Workspace: any
let Journal: any
let main: any
beforeAll(async () => {
  ;({ Client } = await load('client'))
  ;({ readToken } = await load('credentials'))
  ;({ Workspace } = await load('workspace'))
  ;({ Journal } = await load('journal'))
  ;({ main } = await load('cli'))
})
const TOKEN = 'aaa.bbb.ccc'

describe('credentials', () => {
  it('never travel over plain HTTP to another computer without consent', () => {
    for (const address of ['http://boat.example', 'http://192.168.1.5:3000', 'http://127.0.0.1.example.com', 'http://localhost.example']) {
      expect(() => new Client(address, { token: TOKEN }), address).toThrow(/plain HTTP/)
      expect(() => new Client(address, { token: TOKEN, trustedNetwork: true })).not.toThrow()
      expect(() => new Client(address)).not.toThrow()
    }
    for (const address of ['https://boat.example', 'http://localhost:3010', 'http://127.0.0.1:3010', 'http://[::1]:3010']) expect(() => new Client(address, { token: TOKEN })).not.toThrow()
    for (const address of ['http://me:secret@localhost', 'ftp://localhost', 'boat']) expect(() => new Client(address)).toThrow()
  })

  it('come only from the environment or a private file outside the workspace', () => {
    const workspace = new Workspace(directory())
    const outside = join(directory('secret'), 'token')
    const inside = join(workspace.root, 'token')
    for (const file of [outside, inside]) writeFileSync(file, `${TOKEN}\n`, { mode: 0o600 })
    expect(readToken(workspace, { tokenFile: outside })).toBe(TOKEN)
    expect(readToken(workspace, { env: { SHIPKEEPER_TOKEN: TOKEN } })).toBe(TOKEN)
    expect(readToken(workspace, { env: {} })).toBeNull()
    expect(() => readToken(workspace, { tokenFile: inside })).toThrow(/outside the workspace/)
    chmodSync(outside, 0o644)
    expect(() => readToken(workspace, { tokenFile: outside })).toThrow(/chmod 600/)
  })

  it('are refused as an argument, without repeating them', async () => {
    const said: string[] = []
    for (const args of [['plan', '--token', TOKEN], [`--token=${TOKEN}`], ['plan', TOKEN]]) {
      expect(await main(args, (t: string) => said.push(t), (t: string) => said.push(t))).toBe(1)
    }
    // Given in place of a file name, too.
    expect(await main(['plan', '--to', 'http://localhost:1', '--workspace', directory(), '--token-file', TOKEN], (t: string) => said.push(t), (t: string) => said.push(t))).toBe(1)
    expect(said.join('\n')).not.toContain(TOKEN)
  })
})

it('never starts a run, and never turns automatic tasks on, which are for the owner to ask for (D70, D124)', () => {
  const lib = join(__dirname, '../../toolkit/lib')
  const code = readdirSync(lib).map((file) => readFileSync(join(lib, file), 'utf8')).join('\n')
  // It reads both of the others.
  expect([...new Set(code.match(/\/generation[\w/]*/g))].sort()).toEqual(['/generation', '/generation/preview'])
})

describe('the workspace', () => {
  it('stays out of the package, is private, and is used by one command at a time', async () => {
    expect(() => new Workspace(join(__dirname, '..'))).toThrow(/outside the ShipKeeper package/)
    const workspace = new Workspace(directory())
    expect(statSync(workspace.state).mode & 0o777).toBe(0o700)
    await workspace.exclusively(async () => {
      await expect(workspace.exclusively(async () => {})).rejects.toThrow(/Another toolkit command/)
    })
    expect(await workspace.exclusively(async () => 'ran')).toBe('ran')
  })

  it('is free again as soon as the command holding it dies', async () => {
    const workspace = new Workspace(directory())
    // However long a command waits, collecting garbage must not release its lock.
    const script = `import(${JSON.stringify(pathToFileURL(join(__dirname, '../../toolkit/lib/workspace.mjs')).href)}).then(async ({ Workspace }) => {
      await new Promise((started) => {
        new Workspace(${JSON.stringify(workspace.root)}).exclusively(() => (started(), new Promise(() => {})))
      })
      for (let i = 0; i < 5; i++) {
        gc()
        await new Promise((next) => setImmediate(next))
      }
      console.log('held')
      setInterval(() => {}, 1000)
    })`
    const child = spawn(process.execPath, ['--expose-gc', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let warned = ''
    child.stderr.on('data', (d) => (warned += d))
    try {
      await new Promise((held) => child.stdout.once('data', held))
      await expect(workspace.exclusively(async () => {})).rejects.toThrow(/Another toolkit command/)
    } finally {
      const gone = new Promise((exit) => child.once('exit', exit))
      child.kill('SIGKILL')
      await gone
    }
    expect(await workspace.exclusively(async () => 'ran')).toBe('ran')
    expect(warned).toBe('')
  })
})

describe('trouble with the files it keeps', () => {
  it('names a lock file that can not be used, instead of another command', async () => {
    const workspace = new Workspace(directory())
    writeFileSync(workspace.path('lock.sqlite'), 'not a database, but long enough to look like one could be here')
    await expect(workspace.exclusively(async () => {})).rejects.toThrow(/lock\.sqlite: .*delete that file/)
  })

  /** Runs a script against the toolkit's modules in a process of its own. */
  const inNode = (script: string, dir: string, shell = 'exec "$NODE" --input-type=module -e "$SCRIPT"') =>
    JSON.parse(
      execFileSync('/bin/sh', ['-c', shell], {
        encoding: 'utf8',
        timeout: 20_000,
        env: { ...process.env, NODE: process.execPath, SCRIPT: script, DIR: dir, LIB: pathToFileURL(join(__dirname, '../../toolkit/lib')).href }
      })
    )

  it('never replaces a file with one it could not write whole', () => {
    const dir = directory('full')
    // With a file size limit the system stores a part of a write, as it does on a full disk.
    const result = inNode(
      `process.on('SIGXFSZ', () => {})
      const { readFileSync } = await import('node:fs')
      const { writeJson } = await import(process.env.LIB + '/util.mjs')
      const file = process.env.DIR + '/keys.json'
      writeJson(file, { good: true })
      let said = null
      try { writeJson(file, { keys: 'x'.repeat(20000) }) } catch (e) { said = e.message }
      console.log(JSON.stringify({ said, text: readFileSync(file, 'utf8') }))`,
      dir,
      'ulimit -f 8 && exec "$NODE" --input-type=module -e "$SCRIPT"'
    )
    expect(result).toEqual({ said: expect.stringContaining('left as it was'), text: '{\n  "good": true\n}\n' })
    expect(readdirSync(dir)).toEqual(['keys.json'])
  })

  it('never continues a journal after half an entry', () => {
    const dir = directory('full')
    const result = inNode(
      `import fs from 'node:fs'
      import { syncBuiltinESMExports } from 'node:module'
      const { Journal } = await import(process.env.LIB + '/journal.mjs')
      const file = process.env.DIR + '/journal.jsonl'
      const round = new Journal(file, 'v').round('r')
      const entry = (slot) => round.write({ slot, state: 'submitted', body: 'y'.repeat(300) })
      entry('a')
      // The disk is full: a part is stored, and only the whole-file call says so.
      const { writeSync, writeFileSync } = fs
      fs.writeSync = (fd, text) => writeSync(fd, text.slice(0, 100))
      fs.writeFileSync = (fd, text) => { writeSync(fd, text.slice(0, 100)); throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }) }
      syncBuiltinESMExports()
      let said = null
      try { entry('b') } catch (e) { said = e.message }
      Object.assign(fs, { writeSync, writeFileSync })
      syncBuiltinESMExports()
      entry('c')
      console.log(JSON.stringify({ said, slots: [...new Journal(file, 'v').round('r').unsettled.keys()] }))`,
      dir
    )
    expect(result).toEqual({ said: expect.stringContaining('nothing more is sent'), slots: ['a', 'c'] })
  })

  it('says how to go on from a damaged journal', () => {
    const path = join(directory('journal'), 'journal.jsonl')
    writeFileSync(path, '{"slot":\n{}\n')
    let error: any
    try {
      new Journal(path, 'vessel')
    } catch (e) {
      error = e
    }
    expect(error.details.join(' ')).toMatch(/Rename the file, then pull/)
  })
})

describe('what a run says it wrote', () => {
  const type = 'shipkeeperSystems'
  const record = (name: string, parent: string | null = null) => ({ type, id: 's', revision: 1, values: { name, parent }, info: {} })
  const step = { key: 'k', op: 'fake', type, id: 's', label: 'Edit system Deck', name: 'Deck', needs: [], intent: { values: { name: 'New' } } }
  const executor = async (act: (e: any) => void) => {
    const { Executor, newTally } = await load('execute')
    const tally = newTally()
    const e = new Executor({ client: { name: 'the vessel' }, journal: { write() {}, units: new Map(), unsettled: new Map() }, dest: { records: { [type]: { s: record('Old') } } }, source: { records: { [type]: { s: record('New') } } }, planId: 'p', tally })
    e.fake = async () => act(e)
    return { e, tally }
  }

  it('names a step that stopped halfway, until a later run finishes it', async () => {
    const { Outdated } = await load('execute')
    const { e, tally } = await executor((x) => {
      x.tally.requests++
      throw new Outdated('changed')
    })
    await expect(e.run([step])).rejects.toThrow('changed')
    expect(tally).toMatchObject({ done: 0, requests: 1, partial: ['Edit system Deck'] })
    e.fake = async () => {}
    await e.run([step])
    expect(tally).toMatchObject({ done: 1, partial: [] })
  })
  it('counts a half step that turned out to need nothing more', async () => {
    const { e, tally } = await executor(() => {})
    tally.partial = ['Edit system Deck']
    await e.run([])
    expect(tally).toMatchObject({ done: 1, partial: [] })
  })
  it.each([
    ['reports a value that its own write changed unasked', 2, 1],
    ['leaves a later change by the crew alone', 3, 0]
  ])('%s', async (_, revision, problems) => {
    const { e, tally } = await executor((x) => {
      x.sentFrom = record('Old')
      x.tally.requests++
      x.returned.set(`${type}/s`, 2)
      x.live.records[type].s = { ...record('New', 'elsewhere'), revision }
    })
    const { failed } = await e.run([step])
    expect(failed.map((f: any) => f.error.message)).toEqual(Array(problems).fill(expect.stringMatching(/also changed .*the plan did not show/)))
    expect(tally).toMatchObject({ done: 1, partial: [] })
  })
})

describe('a typed total', () => {
  const [tasks, meters] = ['shipkeeperTasks', 'shipkeeperMeters']
  const service = { type: tasks, id: 's', revision: 1, values: { lifecycle: { state: 'completed' }, serviceDate: { date: '2026-03-01', quality: 'actual' }, reading: null }, info: { definitionId: null, observation: null, backfilled: true } }
  it.each([
    ['without any counter change', [], 5, 1005, false],
    ['with other counter changes', [{ id: 'p', offset: 1000, effectiveAt: '2026-01-01T00:00:00Z' }], 5, 905, false],
    ['of the counter in use', [{ id: 'p', offset: 1000, effectiveAt: '2026-01-01T00:00:00Z' }], 5, 1005, true]
  ])('is only sent if it fits a known counter: %s', async (_, periods, physical, cumulative, fits) => {
    const { Executor } = await load('execute')
    const sent: any[] = []
    const reading = { meterId: 'm', quality: 'actual', physical, cumulative }
    const types = [tasks, meters, 'shipkeeperDefinitions']
    const records = () => ({ ...Object.fromEntries(types.map((t) => [t, {}])), [tasks]: { s: service }, [meters]: { m: { type: meters, id: 'm', values: { name: 'Hours' }, info: { periods } } } })
    const client = { name: 'the vessel', post: async (_path: string, body: any) => (sent.push(body), {}), read: async () => null }
    const e = new Executor({ client, journal: { write() {}, unsettled: new Map(), units: new Map([['k', { answers: {}, step: { op: 'correct' } }]]) }, dest: { records: records() }, source: { records: records() }, planId: 'p' })
    const { failed } = await e.run([{ key: 'k', op: 'correct', type: tasks, id: 's', label: 'Correct s', name: 's', needs: [], intent: { values: { reading } } }])
    if (fits) expect(sent).toEqual([expect.objectContaining({ reading: expect.objectContaining({ physicalReading: 5, offsetId: 'p' }) })])
    else {
      expect(sent).toEqual([])
      expect(failed[0].error.message).toMatch(/belongs to a counter that the vessel does not know/)
    }
  })
})

describe('a connection', () => {
  /** A server whose answer takes `pieces` times 100 ms, with a byte each time, or falls silent after the first. */
  const slow = async (pieces: number, silent: boolean) => {
    const server = createServer((_, res) => {
      const text = JSON.stringify({ running: true, pad: 'x'.repeat(pieces) })
      res.writeHead(200, { 'content-length': text.length })
      res.write(text.slice(0, text.length - pieces))
      for (let i = 0; i < (silent ? 0 : pieces); i++) setTimeout(() => res.write(text.at(i - pieces)!), 100 * i)
    })
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    return { origin: `http://127.0.0.1:${(server.address() as any).port}`, close: () => (server.closeAllConnections(), new Promise((gone) => server.close(gone))) }
  }
  it.each([['slow but alive', false], ['silent', true]])('is given up only for silence: %s', async (_, silent) => {
    const { Client } = await load('client')
    const { origin, close } = await slow(8, silent)
    process.env.SHIPKEEPER_RECONNECT_SECONDS = '0'
    try {
      const answer = new Client(origin, { silence: 300 }).get('/x')
      if (silent) await expect(answer).rejects.toThrow(/closed the connection|No answer/)
      else expect((await answer).running).toBe(true)
    } finally {
      delete process.env.SHIPKEEPER_RECONNECT_SECONDS
      await close()
    }
  })
})

describe('small traps', () => {
  it('counts a file whose name starts with dots as inside its folder', async () => {
    const { isInside } = await load('util')
    expect([isInside('/a', '/a/..token'), isInside('/a', '/a/b'), isInside('/a', '/a'), isInside('/a', '/b'), isInside('/a/b', '/a')]).toEqual([true, true, true, false, false])
  })
  it('never waits for ever because of a mistyped number', async () => {
    const { patience } = await load('client')
    expect([patience('5'), patience('0'), patience('soon'), patience(''), patience('Infinity'), patience('-1'), patience(undefined)]).toEqual([5000, 0, 30000, 30000, 30000, 30000, 30000])
  })
  it('keeps the sandbox from asking the npm registry about updates', async () => {
    const { prepareConfig } = await load('server-config')
    const { env } = prepareConfig({ dir: directory('config'), port: 3999, timeZone: 'Etc/UTC' })
    expect(env).toMatchObject({ SIGNALK_DISABLE_SERVER_UPDATES: '1', TZ: 'Etc/UTC' })
  })
  it('runs a sandbox with the ShipKeeper that the toolkit came with, also after an update that put it elsewhere', async () => {
    const { packageRoot, prepareConfig } = await load('server-config')
    const link = (dir: string) => join(dir, 'node_modules', 'signalk-shipkeeper')
    const older = directory('older')
    writeFileSync(join(older, 'kept.txt'), 'x')
    for (const target of [older, join(older, 'gone')]) {
      const dir = directory('config')
      mkdirSync(join(dir, 'node_modules'))
      symlinkSync(target, link(dir), 'dir')
      prepareConfig({ dir, port: 3999 })
      expect(realpathSync(link(dir))).toBe(realpathSync(packageRoot))
    }
    expect(readdirSync(older)).toEqual(['kept.txt'])
    // A copy that someone installed there is not a link of ours.
    const own = directory('config')
    mkdirSync(link(own), { recursive: true })
    prepareConfig({ dir: own, port: 3999 })
    expect(lstatSync(link(own)).isDirectory()).toBe(true)
  })
})

describe('a fault in the toolkit itself', () => {
  it('still gives readable output, as JSON if asked', async () => {
    const dir = directory()
    // A folder where a file is expected is nobody's ordinary mistake.
    mkdirSync(join(dir, 'setup.json'))
    const said: string[] = []
    expect(await main(['validate', '--workspace', dir, '--json'], (t: string) => said.push(t), (t: string) => said.push(t))).toBe(1)
    expect(JSON.parse(said.join(''))).toEqual({ error: expect.stringContaining('went wrong inside the toolkit'), details: expect.any(Array) })
  })
})

describe('the journal', () => {
  const file = () => {
    const dir = directory('journal')
    mkdirSync(join(dir, 'x'))
    return join(dir, 'x', 'journal.jsonl')
  }
  it('remembers unanswered requests, unfinished work, links and agreements', () => {
    const path = file()
    const journal = new Journal(path, 'vessel')
    const one = journal.round('one')
    one.write({ slot: 'a', label: 'Edit A', state: 'submitted', requestId: 'r1', body: { n: 1 }, planId: 'p' })
    const unit = { key: 'b', label: 'Correct B' }
    one.write({ step: 'b', state: 'begun', planId: 'p', unit })
    one.write({ step: 'b', slot: 'b|one', state: 'submitted', requestId: 'r2', body: {} })
    one.write({ step: 'b', slot: 'b|one', state: 'accepted', result: { revision: 2 } })
    one.write({ step: 'b', slot: 'b|two', state: 'submitted', requestId: 'r3', body: {} })
    one.write({ state: 'linked', links: { shipkeeperTasks: { x: 'y' } } })
    one.agree({ 'shipkeeperSystems/1': { name: 'Hull' } })
    const { length } = readFileSync(path, 'utf8')
    one.agree({ 'shipkeeperSystems/1': { name: 'Hull' } })
    expect(readFileSync(path, 'utf8')).toHaveLength(length)
    journal.start({ id: 'p', createdAt: '2026-01-01T00:00:00.000Z' })
    const again = new Journal(path, 'vessel')
    const read = again.round('one')
    expect(read.unsettled.get('a')).toMatchObject({ requestId: 'r1', body: { n: 1 }, planId: 'p' })
    expect([...read.units.values()]).toEqual([{ planId: 'p', step: unit, answers: { 'b|one': { revision: 2 } } }])
    expect(read.interrupted()).toEqual(['Correct B: only a part of it was done', 'Edit A: no answer was received'])
    read.write({ step: 'b', state: 'verified' })
    expect([read.units.size, [...read.unsettled.keys()]]).toEqual([0, ['a']])
    expect([read.links, read.agreed]).toEqual([{ shipkeeperTasks: { x: 'y' } }, { 'shipkeeperSystems/1': { name: 'Hull' } }])
    expect(again.started).toEqual({ id: 'p', createdAt: '2026-01-01T00:00:00.000Z' })
    // Another round knows nothing of this, except which records once came aboard.
    expect(again.round('two')).toMatchObject({ agreed: {}, links: {} })
    expect([...again.everAgreed()]).toEqual(['shipkeeperSystems/1'])
  })

  it('takes only a lower revision as proof of a restored backup', () => {
    const path = file()
    const type = 'shipkeeperSystems'
    const journal = new Journal(path, 'vessel')
    journal.round('one').write({ state: 'submitted', slot: 's', creates: ['a', 'b', 'c'].map((id) => `${type}/${id}`), names: { [`${type}/a`]: 'Hull' } })
    journal.saw(['a', 'b', 'c', 'old'].map((id) => ({ type, id, revision: 3 })))
    const again = new Journal(path, 'vessel')
    const at = (revisions: Record<string, number>) => (key: string) => revisions[key.split('/')[1]!] ?? null
    expect(again.isOlder(at({ a: 3, b: 3, c: 4, old: 3 }))).toBe(false)
    expect(again.isOlder(at({ a: 3, b: 3, c: 3, old: 2 }))).toBe(true)
    // Missing records prove nothing. The owner is asked, and the answer is kept.
    expect(again.isOlder(at({ old: 3 }))).toBe(false)
    expect([...again.missing(at({ b: 3 }))]).toEqual([[`${type}/a`, 'Hull'], [`${type}/c`, null]])
    again.write({ state: 'deleted', records: [`${type}/a`] })
    expect([...new Journal(path, 'vessel').missing(at({ b: 3 }))]).toEqual([[`${type}/c`, null]])
    again.write({ state: 'restored' })
    expect([again.isOlder(at({ old: 1 })), again.missing(at({})).size, again.everAgreed().size]).toEqual([false, 0, 0])
    expect(again.restoredAt).toMatch(/^\d{4}-/)
  })

  it('forgets a stopgap value once the real one is agreed', () => {
    const round = new Journal(file(), 'vessel').round('one')
    round.write({ state: 'passing', passing: { 'shipkeeperDefinitions/d/paused': true } })
    expect(round.passing).toEqual({ 'shipkeeperDefinitions/d/paused': [true] })
    round.agree({ 'shipkeeperDefinitions/d': { paused: false } })
    expect(round.passing).toEqual({})
  })

  it('ignores a last line cut short, and refuses damage or another vessel', () => {
    const path = file()
    new Journal(path, 'vessel').round('r').write({ slot: 'a', state: 'submitted', requestId: 'r1' })
    const whole = readFileSync(path, 'utf8')
    writeFileSync(path, `${whole}{"slot":"b","sta`)
    const cut = new Journal(path, 'vessel')
    expect([...cut.round('r').unsettled.keys()]).toEqual(['a'])
    cut.round('r').write({ slot: 'c', state: 'submitted', requestId: 'r3' })
    expect([...new Journal(path, 'vessel').round('r').unsettled.keys()]).toEqual(['a', 'c'])
    writeFileSync(path, whole.trimEnd())
    new Journal(path, 'vessel').round('r').write({ slot: 'd', state: 'submitted', requestId: 'r4' })
    expect([...new Journal(path, 'vessel').round('r').unsettled.keys()]).toEqual(['a', 'd'])
    writeFileSync(path, `{"slot":\n${whole}`)
    expect(() => new Journal(path, 'vessel')).toThrow(/damaged/)
    writeFileSync(path, whole)
    expect(() => new Journal(path, 'other')).toThrow(/another installation/)
  })
})
