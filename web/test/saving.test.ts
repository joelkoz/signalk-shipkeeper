import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { observeRequests, readRecord } from '../src/api/client'
import { ApiError, ConnectionError } from '../src/api/errors'
import { type Intent, type SaveEnvironment, operationIntent, perform, recordIntent, reflects } from '../src/api/saving'
import { settingsIntent } from '../src/views/settings/intents'

interface Sent {
  url: string
  method: string
  body: any
}
let sent: Sent[]
let answers: ((request: Sent) => Response | 'lost')[]
let statuses: string[]
let identity: string
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const env: SaveEnvironment = { reconnected: async () => {}, identity: async () => identity, onStatus: (s) => void statuses.push(s) }

beforeEach(() => {
  sent = []
  answers = []
  statuses = []
  identity = 'user:writer'
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const request = { url, method: init.method!, body: init.body ? JSON.parse(init.body as string) : undefined }
    sent.push(request)
    const answer = answers.shift()!(request)
    if (answer === 'lost') throw new TypeError('Failed to fetch')
    return answer
  })
})
afterEach(() => vi.unstubAllGlobals())

const save = <R,>(intent: Intent<R>, e = env, resume = false) => perform(intent, e, 'user:writer', resume ? 'user:writer' : undefined)
const cancel = () => operationIntent('cancelTask', { taskId: 't1', expectedRevision: 2, reason: 'Done elsewhere' })
const task = { title: 'Fix pump', target: { kind: 'vessel' as const } }

describe('operations (D01)', () => {
  it('repeats the same request ID after a lost answer, and reports only the confirmed result', async () => {
    answers = [() => 'lost', () => 'lost', () => json({ id: 't1', type: 'shipkeeperTasks', revision: 3 })]
    expect(await save(cancel())).toMatchObject({ revision: 3 })
    expect(new Set(sent.map((s) => s.body.requestId)).size).toBe(1)
    expect(sent.map((s) => s.url)).toEqual(Array(3).fill('/plugins/signalk-shipkeeper/tasks/t1/cancel'))
    expect(statuses).toEqual(['saving', 'unknown', 'checking', 'unknown', 'checking'])
  })
  it('gives each intent its own request ID', async () => {
    answers = [() => json({}), () => json({})]
    await save(cancel())
    await save(cancel())
    expect(sent[0]!.body.requestId).not.toBe(sent[1]!.body.requestId)
  })
  it('never repeats a write under another account', async () => {
    answers = [() => ((identity = 'user:second'), 'lost')]
    await expect(save(cancel())).rejects.toMatchObject({ code: 'unverified' })
    expect(sent).toHaveLength(1)
  })
  it('passes on a refusal with its field problems', async () => {
    answers = [() => json({ code: 'invalidInput', message: 'No', fields: { reason: 'This is required' } }, 400)]
    await expect(save(cancel())).rejects.toMatchObject({ status: 400, fields: { reason: 'This is required' } })
  })
  it('treats a proxy error as unknown, not as a refusal', async () => {
    answers = [() => new Response('Bad gateway', { status: 502 }), () => json({})]
    await save(cancel())
    expect(statuses).toContain('unknown')
  })
  it('does not repeat a write that has no request ID', async () => {
    answers = [() => 'lost']
    await expect(save(operationIntent('runGeneration', {}))).rejects.toMatchObject({ code: 'unverified' })
    expect(sent).toHaveLength(1)
  })
})

describe('records (D01)', () => {
  const create = () => recordIntent('shipkeeperTasks', 'id1', { ...task, revision: 0 })
  const edit = () => recordIntent('shipkeeperTasks', 'id1', { title: 'Fix pump', revision: 4 })

  it('creates again only once the server says it is missing', async () => {
    answers = [() => 'lost', () => json({}, 404), () => json({ state: 'COMPLETED' })]
    expect(await save(create())).toEqual({ id: 'id1' })
    expect(sent.map((s) => s.method)).toEqual(['PUT', 'GET', 'PUT'])
  })
  it('accepts a stored record that shows the change, without writing again', async () => {
    answers = [() => 'lost', () => json({ ...task, id: 'id1', revision: 1, notes: null, due: null })]
    expect(await save(create())).toEqual({ id: 'id1' })
    expect(sent).toHaveLength(2)
  })
  it('reports a conflict when someone else changed it meanwhile', async () => {
    answers = [() => 'lost', () => json({ title: 'Another title', revision: 5 })]
    await expect(save(edit())).rejects.toMatchObject({ code: 'staleRevision' })
  })
  it('asks the form whether a stored record shows a value the server worked out', async () => {
    const record = { ...task, due: { meterId: 'm', physicalUsage: 900 }, revision: 0 }
    const stored = { ...task, id: 'id1', revision: 1, due: { meterId: 'm', usage: 3350 } }
    answers = [() => 'lost', () => json(stored)]
    const matches = (r: any) => r.due.usage === 3350
    expect(await save(recordIntent('shipkeeperTasks', 'id1', record, matches))).toEqual({ id: 'id1' })
    expect(sent.map((s) => s.method)).toEqual(['PUT', 'GET'])
  })
  it.each(['alreadyExists', 'staleRevision'])('looks once more when the first request lands after the check (%s)', async (code) => {
    const refused = { code, message: 'Changed', fields: {} }
    answers = [() => 'lost', () => json({}, 404), () => json({ state: 'FAILED' }, 404), () => json({ valid: false, error: refused }), () => json({ ...task, id: 'id1', revision: 1 })]
    expect(await save(create())).toEqual({ id: 'id1' })
  })
  it('sends nothing more until it knows who is signed in', async () => {
    let asked = 0
    const unsure: SaveEnvironment = {
      ...env,
      identity: async () => {
        if (asked++ === 0) throw new ConnectionError()
        return identity
      }
    }
    answers = [() => 'lost', () => ((identity = 'user:second'), json({}))]
    const result = save(cancel(), { ...unsure, reconnected: async () => void (asked === 1 && (identity = 'user:second')) })
    await expect(result).rejects.toMatchObject({ code: 'unverified' })
    expect(sent).toHaveLength(1)
  })
  it('looks up the reason for a refused write', async () => {
    const error = { code: 'invalidInput', message: 'Enter a title', fields: { title: 'This is required' } }
    answers = [() => json({ state: 'FAILED' }, 404), () => json({ valid: false, error })]
    await expect(save(create())).rejects.toBeInstanceOf(ApiError)
    expect(sent[1]).toMatchObject({ url: '/plugins/signalk-shipkeeper/validate/shipkeeperTasks/id1', body: { record: { title: 'Fix pump' } } })
  })
})

it('keeps a record ID from changing the address it is sent to', async () => {
  answers = [() => json({}, 404)]
  await readRecord('shipkeeperTasks', '../x?y')
  expect(sent[0]!.url).toBe('/signalk/v2/api/resources/shipkeeperTasks/..%2Fx%3Fy')
})

it('compares what was sent with what was stored', () => {
  expect(reflects({ title: 'A', notes: null }, { title: ' A ', notes: '', due: undefined })).toBe(true)
  expect(reflects({ due: { date: '2027-01-01', usage: null } }, { due: { date: '2027-01-01' } })).toBe(true)
  expect(reflects({ systemIds: ['a'] }, { systemIds: ['a', 'b'] })).toBe(false)
  expect(reflects(null, { title: 'A' })).toBe(false)
})

describe('every way a save can end (D01)', () => {
  type Answer = (request: Sent) => Response | 'lost'
  /** `saved` and `unsaved` are promises. Anything that gets out as another kind of error is `leaked`. */
  const ending = async (work: Promise<unknown>) =>
    work.then(
      () => 'saved',
      (e: unknown) => (!(e instanceof ApiError) ? `leaked ${e}` : e.code === 'unverified' ? 'unknown' : e.code === 'alreadyExists' ? 'saved earlier' : 'unsaved')
    )
  const plain = (status: number): Answer => () => new Response('Not our words', { status })
  const ours = (status: number, code: string): Answer => () => json({ code, message: 'No' }, status)
  const lost: Answer = () => 'lost'
  const fine: Answer = () => json({ ok: true })
  const cutShort: Answer = () => new Response('{"task":', { status: 200 })
  const stopped = ours(503, 'stopped')
  const always = (answer: Answer) => Array<Answer>(20).fill(answer)

  it.each<[string, Answer[], string]>([
    ['is accepted', [fine], 'saved'],
    ['is refused as invalid', [ours(400, 'invalidInput')], 'unsaved'],
    ['conflicts', [ours(409, 'staleRevision')], 'unsaved'],
    ['needs a login', [plain(401)], 'unsaved'],
    ['is not allowed', [ours(403, 'forbidden')], 'unsaved'],
    ['finds no such route', [plain(404)], 'unsaved'],
    ['is too large for a proxy', [plain(413)], 'unsaved'],
    ['fails and is rolled back', [ours(500, 'internalError')], 'unsaved'],
    ['finds ShipKeeper stopped', [stopped], 'unsaved'],
    ['is lost, then confirmed', [lost, fine], 'saved'],
    ['is cut short, then confirmed', [cutShort, fine], 'saved'],
    ['times out at a proxy, then confirmed', [plain(504), plain(408), fine], 'saved'],
    ['is lost, then refused by ShipKeeper', [lost, ours(409, 'staleRevision')], 'unsaved'],
    ['is lost, then finds ShipKeeper restarting', [lost, stopped, stopped, fine], 'saved'],
    ['is lost, then fails on the server', [lost, ours(500, 'internalError'), fine], 'saved'],
    ['is lost, then meets a proxy', [lost, plain(404), plain(429), fine], 'saved'],
    ['is lost, then needs a login', [lost, plain(401)], 'unknown'],
    ['is lost, then is not allowed', [lost, ours(403, 'forbidden')], 'unknown'],
    ['is never answered', always(lost), 'unknown'],
    ['is lost, and ShipKeeper stays stopped', [lost, ...always(stopped)], 'unknown']
  ])('an operation that %s', async (_, given, expected) => {
    answers = given
    expect(await ending(save(cancel()))).toBe(expected)
  })
  it('an operation that cannot be repeated or checked', async () => {
    answers = [lost]
    expect(await ending(save(operationIntent('runGeneration', {})))).toBe('unknown')
  })
  it('an operation whose account changed, or could not be confirmed', async () => {
    answers = [() => ((identity = 'user:second'), 'lost')]
    expect(await ending(save(cancel()))).toBe('unknown')
    answers = always(lost)
    const silent = { ...env, identity: async () => Promise.reject(new ConnectionError()) }
    expect(await ending(save(cancel(), silent))).toBe('unknown')
  })
  it('an operation after a fault in this page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const intent = cancel()
    let tries = 0
    const faulty = { ...intent, send: async () => (tries++, Promise.reject(new TypeError('x is undefined'))), settle: async () => 'found' }
    expect(await save(faulty)).toBe('found')
    expect(tries).toBe(1)
  })

  const stored = (revision: number, title = 'Fix pump', more = {}): Answer => () => json({ id: 'id1', revision, title, target: { kind: 'vessel' }, ...more })
  const missing: Answer = () => json({ state: 'FAILED' }, 404)
  const refused = (code: string): Answer[] => [() => json({ state: 'FAILED' }, 404), () => json({ valid: false, error: { code, message: 'No' } })]
  const running: Answer = () => json({ running: true })
  const edit = () => recordIntent('shipkeeperTasks', 'id1', { title: 'Fix pump', revision: 4 })
  const create = () => recordIntent('shipkeeperTasks', 'id1', { ...task, revision: 0 })

  it.each<[string, Answer[], string]>([
    ['is accepted', [fine], 'saved'],
    ['is refused as invalid', refused('invalidInput'), 'unsaved'],
    ['is out of date', [...refused('staleRevision'), stored(5, 'Theirs')], 'unsaved'],
    ['is out of date because of its own earlier try', [...refused('staleRevision'), stored(5)], 'saved'],
    ['is refused, and the reason is lost', [missing, lost, stored(4), fine], 'saved'],
    ['is lost, but stored', [lost, stored(5)], 'saved'],
    ['is lost, and not stored', [lost, stored(4), fine], 'saved'],
    ['is lost, and one other edit came first', [lost, stored(5, 'Theirs')], 'unsaved'],
    ['is lost among several edits', [lost, stored(6, 'Theirs')], 'unknown'],
    ['is lost, and lands just after the first look', [lost, stored(4), ...refused('staleRevision'), stored(5)], 'saved'],
    ['is lost, and the record was removed', [lost, missing, running], 'unknown'],
    ['is lost while ShipKeeper restarts', [lost, missing, stopped, stored(5)], 'saved']
  ])('an edit that %s', async (_, given, expected) => {
    answers = given
    expect(await ending(save(edit()))).toBe(expected)
  })
  it.each<[string, Answer[], string]>([
    ['is accepted', [fine], 'saved'],
    ['is lost, and not stored', [lost, missing, fine], 'saved'],
    ['is lost, but stored', [lost, stored(1)], 'saved'],
    ['is lost, then edited by someone else', [lost, stored(2, 'Theirs')], 'saved earlier'],
    ['repeats an earlier try that was stored', [...refused('alreadyExists'), stored(1)], 'saved'],
    ['differs from an earlier try that was stored', [...refused('alreadyExists'), stored(1, 'First words')], 'saved earlier']
  ])('a new record that %s', async (_, given, expected) => {
    answers = given
    expect(await ending(save(create()))).toBe(expected)
  })

  it('looks before sending again when an unknown change is tried once more', async () => {
    answers = always(lost)
    const intent = create()
    expect(await ending(save(intent))).toBe('unknown')
    sent = []
    answers = [stored(1)]
    expect(await ending(save(intent, env, true))).toBe('saved')
    expect(sent.map((s) => s.method)).toEqual(['GET'])
  })
  it.each([
    ['one with a request ID', cancel],
    ['one without', () => operationIntent('runGeneration', {})]
  ])('never repeats an unknown operation under another account: %s', async (_, intent) => {
    // To the second account's eyes, the task is closed. That proves nothing about the first try.
    answers = always(ours(409, 'notOpen'))
    const retry = perform(intent() as Intent<unknown>, { ...env, identity: async () => 'user:second' }, 'user:second', 'user:writer')
    await expect(retry).rejects.toMatchObject({ code: 'unverified', message: expect.stringContaining('sent as writer and may have been saved') })
    expect(sent).toEqual([])
  })
  it('checks an unknown record under any account, since it can be read back', async () => {
    const second = { ...env, identity: async () => 'user:second' }
    answers = [stored(1)]
    expect(await ending(perform(create(), second, 'user:second', 'user:writer'))).toBe('saved')
    answers = [missing, fine]
    expect(await ending(perform(create(), second, 'user:second', 'user:writer'))).toBe('saved')
    expect(sent.map((s) => s.method)).toEqual(['GET', 'GET', 'PUT'])
  })
  it('knows an operation again although the record has a newer revision by now', () => {
    const at = (expectedRevision: number, reason = 'Done elsewhere') => operationIntent('cancelTask', { taskId: 't1', expectedRevision, reason }).key
    expect(at(2)).toBe(at(3))
    expect(at(2)).not.toBe(at(2, 'Another reason'))
  })
  it('sends a change that cannot be checked again only when asked to', async () => {
    const intent = operationIntent('runGeneration', {})
    answers = [lost]
    expect(await ending(save(intent))).toBe('unknown')
    answers = [fine]
    expect(await ending(save(intent, env, true))).toBe('saved')
  })
})

describe('settings (D01)', () => {
  const at = (revision: number, retentionDays: number) => () => json({ settings: { revision, retentionDays, enabled: true } })
  const keep = (...then: typeof answers) => {
    answers = [() => 'lost', ...then]
    return save(settingsIntent(4, { retentionDays: 90 }))
  }
  it('reports a lost change that the settings show', async () => {
    expect(await keep(at(5, 90))).toMatchObject({ settings: { retentionDays: 90 } })
  })
  it('sends it again only if nothing changed', async () => {
    expect(await keep(at(4, 30), at(5, 90))).toMatchObject({ settings: { revision: 5 } })
    expect(sent.map((s) => s.method)).toEqual(['POST', 'GET', 'POST'])
  })
  it('looks again if the first request landed after the look', async () => {
    expect(await keep(at(4, 30), () => json({ code: 'staleRevision', message: 'Changed' }, 409), at(5, 90))).toMatchObject({ settings: { retentionDays: 90 } })
  })
  it('calls it not saved after one other change, and unknown after more', async () => {
    await expect(keep(at(5, 30))).rejects.toMatchObject({ code: 'staleRevision' })
    await expect(keep(at(6, 30))).rejects.toMatchObject({ code: 'unverified' })
  })
})

describe('requests', () => {
  it('report a lost answer as lost, whatever the rest of the app does about it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fault = () => {
      throw new DOMException('Still in CONNECTING state', 'InvalidStateError')
    }
    observeRequests({ answered: fault, unanswered: fault, denied: fault })
    try {
      answers = [() => 'lost', () => json({}, 401)]
      await expect(readRecord('shipkeeperTasks', 'id1')).rejects.toBeInstanceOf(ConnectionError)
      await expect(readRecord('shipkeeperTasks', 'id1')).rejects.toMatchObject({ status: 401 })
    } finally {
      observeRequests({ answered() {}, unanswered() {}, denied() {} })
    }
  })
})

it('compares lists of records without regard to order', () => {
  expect(reflects({ systemIds: ['a', 'b'] }, { systemIds: ['b', 'a'] })).toBe(true)
  expect(reflects({ systemIds: ['a', 'b'] }, { systemIds: ['b', 'c'] })).toBe(false)
  expect(reflects({ systemIds: [] }, { systemIds: ['b'] })).toBe(false)
})
