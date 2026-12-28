// Documents of one unit (D128) on the way from setup.json to a boat and back,
// with the real commands against light servers.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { load } from '../unit/toolkit.js'
import { Api, surprises } from './toolkit-helpers.js'
import { type Harness, startHarness } from './toolkit-in-process.js'

const NOTE = '# Bolts\n\nThe two at the back are longer.\n'
const paper = (key: string, title: string, more: object = {}) => ({ key, title, type: 'photo', locator: 'Phone', ...more })
const base = () => ({
  format: 1,
  systems: [{ key: 'deck', name: 'Deck gear' }],
  locations: [{ key: 'locker', name: 'Locker' }],
  documents: [paper('bolts', 'Which bolt goes where', { type: 'owner notes', locator: undefined, file: 'bolts.md', readOnly: false }), paper('label', 'Label'), paper('manual', 'P20 manual', { type: 'manual' }), paper('loose', 'Loose sheet')],
  models: [{ key: 'p20', manufacturer: 'Tidewell', modelNumber: 'P20', manuals: ['manual'] }],
  components: [
    // Without a model, which must not matter.
    { key: 'windlass', name: 'Windlass', location: 'locker', systems: ['deck'], documents: ['bolts', 'label'] },
    { key: 'old-pump', name: 'Old pump', model: 'p20', location: 'locker', systems: ['deck'], retired: { on: '2026-04-01' }, documents: ['label'] },
    { key: 'pump', name: 'Pump', model: 'p20', location: 'locker', systems: ['deck'], replaces: 'old-pump', documents: ['manual'] }
  ] as any[]
})

let h: Harness
let s: Awaited<ReturnType<Harness['begin']>>
let boat: Api
let input: ReturnType<typeof base>
let findGaps: (workspace: unknown) => Promise<{ gaps: any[] }>
beforeAll(async () => {
  h = await startHarness()
  ;({ findGaps } = await load('gaps'))
})
afterAll(() => h?.close())
beforeEach(async () => {
  s = await h.begin()
  h.boats.vessel.clear()
  boat = new Api(h.boats.vessel.origin)
  input = base()
  writeFileSync(join(s.home, 'bolts.md'), NOTE)
})
const id = (key: string): string => JSON.parse(readFileSync(join(s.home, '.shipkeeper/keys.json'), 'utf8')).keys[key].id
const ids = (...keys: string[]) => keys.map(id).sort()
const client = () => new h.toolkit.Client(h.boats.vessel.origin)
const papers = async (api: Api, key: string) => (await api.get('Components', id(key))).documentIds
const link = (api: Api, key: string, document: string, remove = false) => api.call(remove ? 'unlinkDocument' : 'linkDocument', { ownerKind: 'component', ownerId: id(key), documentId: id(document) })
const populated = async () => {
  const result = await s.populate(input)
  expect([result.failed, result.held, result.conflicts]).toEqual([[], [], []])
  return result
}
/** Sends everything, and checks that nothing else changed aboard. */
const send = async () => {
  const before = await boat.everything()
  const plan = await h.toolkit.plan(s.workspace, client())
  expect(plan.conflicts.filter((c: any) => !c.decision)).toEqual([])
  const result = await h.toolkit.apply(s.workspace, client(), { planId: plan.id, confirm: plan.destination.id, report() {} })
  expect([result.state, result.failed, result.held]).toEqual(['applied', [], []])
  expect(surprises(before, await boat.everything(), JSON.parse(readFileSync(join(s.home, `.shipkeeper/plans/${plan.id}/plan.json`), 'utf8')))).toEqual([])
  expect((await h.toolkit.verify(s.workspace, client(), {})).problems).toEqual([])
  return plan
}

it('come with the unit, once, also with a retired one and with the one that replaced it', async () => {
  expect(h.toolkit.validateInput(input, s.workspace)).toEqual([])
  await populated()
  for (const [key, ...documents] of [['windlass', 'bolts', 'label'], ['old-pump', 'label'], ['pump', 'manual']] as const) expect(await papers(s.api, key), key).toEqual(ids(...documents))
  expect(await s.api.get('Components', id('pump'))).toMatchObject({ replacesId: id('old-pump') })
  expect(await populated()).toMatchObject({ requests: 0, limits: [] })
  // What is linked to a unit is linked to something.
  const loose = async () => (await findGaps(s.workspace)).gaps.filter((g) => g.kind === 'document').map((g) => [g.name, g.message])
  expect(await loose()).toEqual([['Loose sheet', 'Not linked to anything']])

  await send()
  expect(await boat.meaning()).toEqual(await s.api.meaning())
  expect(await h.toolkit.plan(s.workspace, client())).toMatchObject({ steps: [], conflicts: [] })
})

it('stay when they are left out, go when the list says so, and never undo what was linked aboard', async () => {
  await populated()
  await send()
  const [windlass] = input.components
  delete windlass.documents
  expect(await populated()).toMatchObject({ requests: 0 })
  windlass.documents = ['bolts', 'loose']
  await populated()
  expect(await papers(s.api, 'windlass')).toEqual(ids('bolts', 'loose'))
  const plan = await send()
  expect(plan.steps.map((step: any) => step.label ?? step).map(String).sort()).toEqual(['Link document to component Windlass', 'Unlink document from component Windlass'])
  expect(await papers(boat, 'windlass')).toEqual(ids('bolts', 'loose'))
  // The crew links one of its own meanwhile.
  await link(boat, 'windlass', 'manual')
  windlass.documents = []
  await populated()
  await send()
  expect(await papers(boat, 'windlass')).toEqual([id('manual')])
})

/** Leaves the workspace as a toolkit from before D128 had it, which knew nothing about documents of units. */
function forgetDocuments() {
  let forgotten = 0
  const less = (values: any) => (values.documents && forgotten++, { ...values, documents: undefined })
  const without = (value: any): any => {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(without)
    return Object.fromEntries(Object.entries<any>(value).map(([k, v]) => {
      if (k.startsWith('shipkeeperComponents/') && v && typeof v === 'object') return [k, less(v)]
      if (k === 'shipkeeperComponents' && v) return [k, Object.fromEntries(Object.entries<any>(v).map(([id, r]) => [id, r?.values ? { ...r, values: less(r.values) } : r]))]
      return [k, without(v)]
    }))
  }
  const folder = join(s.home, '.shipkeeper')
  for (const name of readdirSync(folder, { recursive: true }) as string[]) {
    if (!/\.jsonl?$/.test(name)) continue
    const text = readFileSync(join(folder, name), 'utf8')
    const lines = name.endsWith('.jsonl') ? text.trimEnd().split('\n') : [text]
    writeFileSync(join(folder, name), `${lines.map((line) => JSON.stringify(without(JSON.parse(line)))).join('\n')}\n`)
  }
  expect(forgotten).toBeGreaterThan(0)
}
/** Pulls, and starts over with a copy of the boat. */
const nextRound = async () => {
  await h.toolkit.pull(s.workspace, client())
  await s.rebuild()
  const seeded = await h.toolkit.seed(s.workspace, h.toolkit.latestBaseline(s.workspace), () => {})
  expect([seeded.failed, seeded.skipped, seeded.differences]).toEqual([[], [], []])
}

it.each([['a list', ['bolts'], ['bolts', 'manual']], ['an empty list', [], ['manual']]])('stay as the crew linked them when a later round gives %s for the first time, and it says so', async (_, given, there) => {
  const [windlass] = input.components
  delete windlass.documents
  await populated()
  await send()
  await link(boat, 'windlass', 'manual')
  await nextRound()
  windlass.documents = given
  // The same again changes nothing.
  for (const _ of [1, 2]) {
    const result = await s.populate(input)
    expect([result.failed, result.held]).toEqual([[], []])
    expect(result.conflicts).toMatchObject([{ key: 'windlass', label: 'documents', kind: 'kept', reason: expect.stringContaining('The sandbox value was kept.') }])
    expect(await papers(s.api, 'windlass')).toEqual(ids(...there))
  }
  const plan = await send()
  expect(plan.steps).toHaveLength(given.length)
  expect(await papers(boat, 'windlass')).toEqual(ids(...there))
})

it('stay as the crew linked them when a list that was never sent is entered again', async () => {
  const [windlass] = input.components
  delete windlass.documents
  await populated()
  await send()
  // Sent by a toolkit from before the list existed.
  forgetDocuments()
  windlass.documents = ['bolts']
  await populated()
  await link(boat, 'windlass', 'manual')
  await nextRound()
  const result = await s.populate(input)
  expect([result.failed, result.held, result.conflicts.map((c: any) => [c.key, c.kind])]).toEqual([[], [], [['windlass', 'kept']]])
  await send()
  expect(await papers(boat, 'windlass')).toEqual(ids('bolts', 'manual'))
})

it('are kept as the webapp has them, and copied into the sandbox of the next round', async () => {
  await populated()
  await link(s.api, 'windlass', 'label', true)
  await link(s.api, 'windlass', 'loose')
  // setup.json did not change, so it takes nothing back.
  const again = await s.populate(input)
  expect([again.requests, again.failed]).toEqual([0, []])
  await send()
  expect(await papers(boat, 'windlass')).toEqual(ids('bolts', 'loose'))
  await nextRound()
  for (const key of ['windlass', 'old-pump', 'pump']) expect(await papers(s.api, key), key).toEqual(await papers(boat, key))
})
