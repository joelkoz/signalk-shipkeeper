// Acceptance scenarios from REQUIREMENTS.md about what an export contains. Each
// format is read back, so all of them are held to the same services and totals.
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exportHistory } from '../../src/export/export.js'
import type { ExportRequest } from '../../src/export/report.js'
import { csv, pdfText, unzip } from '../browser/records.js'
import { Boat, HOUR, ann } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => {
  boat = new Boat('2027-01-10T12:00:00Z')
})
afterEach(() => {
  try {
    expect(boat.errors).toEqual([])
  } finally {
    boat.dispose()
  }
})

const upload = async (title: string, originalFilename: string, content: string, type = 'photo') => {
  const id = randomUUID()
  await boat.services.upload(id, { title, type, originalFilename, mediaType: 'image/jpeg' }, Readable.from([Buffer.from(content)]))
  return id
}
const reference = (title: string, locator: string) => boat.create('shipkeeperDocuments', { title, type: 'invoice', sourceKind: 'external', locator })
const person = (displayName: string) => boat.create('shipkeeperParties', { kind: 'person', displayName })
const dated = (serviceDate: string, more: object = {}) => ({ serviceDate, dateQuality: 'actual' as const, ...more })

type Scope = Pick<ExportRequest, 'scope' | 'filters' | 'taskIds'>
async function download(request: Partial<ExportRequest>) {
  const { content } = await exportHistory(boat.services, { format: 'csv', scope: 'all', ...request })
  return Buffer.isBuffer(content) ? content : buffer(content)
}
const ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g
/** The services and total of a printed log, as someone reading it finds them. */
const printed = (text: string) => ({ ids: (text.match(ID) ?? []).sort(), total: /Recorded costs ([\d.]+) USD/.exec(text)?.[1] ?? null })
const sum = (rows: Record<string, string>[]) => (rows.reduce((cents, r) => cents + Math.round(Number(r.Cost) * 100), 0) / 100).toFixed(2)
/** What each format of the same export holds. */
async function everyFormat(scope: Partial<Scope>) {
  const rows = csv(await download({ ...scope, format: 'csv' }))
  const pdf = printed(await pdfText(await download({ ...scope, format: 'pdf' })))
  const zipped = async (format: 'csv' | 'pdf') => {
    const files = await unzip(await download({ ...scope, format, archive: true }))
    return { files, report: files.get([...files.keys()].find((name) => name.endsWith(`.${format}`) && name !== 'index.csv')!)! }
  }
  const [a, b] = [await zipped('csv'), await zipped('pdf')]
  const ids = (list: Record<string, string>[]) => list.map((r) => r['Service ID']!).sort()
  return {
    ids: [ids(rows), pdf.ids, ids(csv(a.report)), printed(await pdfText(b.report)).ids],
    totals: [sum(rows), pdf.total, sum(csv(a.report)), printed(await pdfText(b.report)).total],
    archives: [a.files, b.files]
  }
}
const four = <T>(value: T) => [value, value, value, value]

it('holds every format to the January services of one engine, whenever undated work was entered (D79, D42, D78)', async () => {
  const [port, starboard] = [boat.component('Port Engine'), boat.component('Starboard Engine')]
  const on = (id: string) => ({ target: { kind: 'component' as const, id } })
  const first = boat.past(dated('2027-01-01'), on(port))
  // Entered in January, which says nothing about when the work was done.
  boat.at('2027-01-20T12:00:00Z')
  const undated = boat.past({ dateQuality: 'unknown' }, on(port))
  const other = boat.past({ dateQuality: 'unknown' }, on(starboard))
  boat.at('2027-03-01T12:00:00Z')
  const last = boat.past({ serviceDate: '2027-01-31', dateQuality: 'estimated' }, on(port))
  const february = boat.past(dated('2027-02-01'), on(port))

  const january = { componentId: port, from: '2027-01-01', through: '2027-01-31' }
  const matching = async (filters: object) => (await everyFormat({ scope: 'filtered', filters })).ids
  expect(boat.services.queries.history(january).items.map((i) => i.task.id)).toEqual([last, first])
  expect(await matching(january)).toEqual(four([first, last].sort()))
  expect(await matching({ ...january, includeUndated: true })).toEqual(four([first, last, undated].sort()))
  expect(await matching({ componentId: port })).toEqual(four([first, last, february, undated].sort()))
  expect((await everyFormat({ scope: 'all' })).ids).toEqual(four([first, last, february, undated, other].sort()))
})

it('gives each scope the same services and total in every format, from whatever page they were chosen (D78, D76)', async () => {
  boat.at('2027-06-01T12:00:00Z')
  const extra = await upload('Receipt for the rest', 'rest.pdf', 'REST')
  const ids = ['2027-01-05', '2027-02-05', '2027-03-05', '2027-04-05', '2027-05-05'].map((date, i) =>
    boat.past(dated(date, { cost: ['100.10', '20.20', '3.30', '40.40', '500.50'][i], currency: 'USD', documentIds: i === 4 ? [extra] : [] }), {
      title: `Service ${i + 1}`
    })
  )
  const filters = { from: '2027-02-01', through: '2027-04-30' }
  const page = (n: number) => boat.services.queries.history(filters, { page: n, pageSize: 2 })
  expect([page(1).total, page(1).items.length, page(2).items.length]).toEqual([3, 2, 1])
  const picked = [page(1).items[0]!.task.id, page(2).items[0]!.task.id]
  expect(picked).toEqual([ids[3], ids[1]])
  // Another order puts them elsewhere without changing the selection.
  expect(boat.services.queries.history(filters, { sort: 'recorded', pageSize: 2 }).items.map((i) => i.task.id)).not.toEqual([ids[3], ids[2], ids[1]])

  const all = await everyFormat({ scope: 'all' })
  expect([all.ids, all.totals]).toEqual([four([...ids].sort()), four('664.50')])
  const filtered = await everyFormat({ scope: 'filtered', filters })
  expect([filtered.ids, filtered.totals]).toEqual([four(ids.slice(1, 4).sort()), four('63.90')])
  const selected = await everyFormat({ scope: 'selected', taskIds: picked })
  expect([selected.ids, selected.totals]).toEqual([four([...picked].sort()), four('60.60')])
  const documents = (archives: Map<string, Buffer>[]) => archives.map((files) => [...files.keys()].filter((n) => n.startsWith('documents/')).length)
  expect([documents(all.archives), documents(filtered.archives), documents(selected.archives)]).toEqual([[1, 1], [0, 0], [0, 0]])
})

it('counts each share of one invoice once, and USD 600 in all (D28)', async () => {
  const invoice = reference('Yard invoice', 'Binder 2')
  const share = (cost: string) => boat.past(dated('2027-01-05', { cost, currency: 'USD', documentIds: [invoice] }))
  const [a, b] = [share('250.00'), share('350.00')]
  boat.services.catalog.link('task', a, reference('Oil analysis', 'Binder 3'))
  const rows = csv(await download({}))
  expect(Object.fromEntries(rows.map((r) => [r['Service ID'], r.Cost]))).toEqual({ [a]: '250.00', [b]: '350.00' })
  expect((await everyFormat({ scope: 'all' })).totals).toEqual(four('600.00'))
  const text = await pdfText(await download({ format: 'pdf' }))
  for (const line of ['Cost 250.00 USD', 'Cost 350.00 USD', '600.00 USD']) expect(text.split(line)).toHaveLength(2)
  expect(text).not.toContain('no recorded cost')
})

it('names a shared invoice on each service it covers, in both reports (D74)', async () => {
  const invoice = reference('Yard invoice 1042', 'Binder 2')
  const ids = [boat.past(dated('2027-01-05', { documentIds: [invoice] })), boat.past({ dateQuality: 'unknown', documentIds: [invoice] })]
  const rows = csv(await download({}))
  expect(rows.map((r) => [r['Service ID'], r.Documents])).toEqual(ids.map((id) => [id, 'Yard invoice 1042']))
  const text = await pdfText(await download({ format: 'pdf' }))
  for (const id of ids) expect(text).toContain(`Documents: Yard invoice 1042 ${id}`)
})

describe('an archive', () => {
  it.each(['csv', 'pdf'] as const)('ties each of two files named photo.jpg to its own service, with a %s report (D75)', async (format) => {
    const [before, after] = [await upload('Before', 'photo.jpg', 'ONE'), await upload('After', 'photo.jpg', 'TWO')]
    // Entered in the other order, so a file cannot match its service by position.
    const second = boat.past(dated('2027-01-03', { documentIds: [after] }))
    const first = boat.past(dated('2027-01-02', { documentIds: [before] }))
    const files = await unzip(await download({ format, archive: true }))
    const index = csv(files.get('index.csv')!)
    expect(index.map((r) => [r['Service ID'], r['Document ID'], files.get(r.File!)?.toString()]).sort()).toEqual(
      [[first, before, 'ONE'], [second, after, 'TWO']].sort()
    )
    expect(new Set(index.map((r) => r.File)).size).toBe(2)
  })

  it('leaves documents that were not chosen out of a printed report too (D76)', async () => {
    const [invoice, card] = [await upload('Shared invoice', 'invoice.pdf', 'INVOICE'), reference('Warranty card', 'Drawer')]
    const photo = await upload('Old impeller', 'photo.jpg', 'PHOTO')
    const ids = [boat.past(dated('2027-01-02', { documentIds: [invoice, card, photo] })), boat.past(dated('2027-01-03', { documentIds: [invoice] }))]
    const report = async (documentIds?: string[]) => {
      const files = await unzip(await download({ format: 'pdf', archive: true, documentIds }))
      return pdfText(files.get([...files.keys()].find((n) => n.endsWith('.pdf') && !n.startsWith('documents/'))!)!)
    }
    const all = await report()
    for (const title of ['Shared invoice', 'Warranty card', 'Old impeller']) expect(all).toContain(title)
    const some = await report([photo])
    expect(printed(some).ids).toEqual([...ids].sort())
    expect(some).toContain('Old impeller')
    for (const title of ['Shared invoice', 'Warranty card']) expect(some).not.toContain(title)
  })
})

it('exports a corrected service once with its new values, and keeps no trace of the old ones (D26)', async () => {
  const meterId = boat.meter()
  const [wrong, right] = [person('Wrong Yard'), person('Harbor Yard')]
  const reading = (hours: number) => ({ meterId, quality: 'actual' as const, physicalReading: hours * HOUR })
  const id = boat.past(dated('2027-01-05', { performerId: wrong, notes: 'Mistyped note', reading: reading(920) }))
  const change = { reading: reading(925), performerId: right, notes: 'Used 15W-40' }
  const old = [String(920 * HOUR), 'Mistyped note', `"performer_id":"${wrong}"`]
  for (const value of old) expect(boat.stored()).toContain(value)
  const { core, tasks } = boat.services
  core.once(ann, 'correctService', randomUUID(), { taskId: id, ...change }, () => tasks.correct(ann, id, 1, change))

  expect(csv(await download({}))).toEqual([
    expect.objectContaining({ 'Service ID': id, 'Meter reading': '925', 'Performed by': 'Harbor Yard', 'Service notes': 'Used 15W-40' })
  ])
  const text = await pdfText(await download({ format: 'pdf' }))
  expect(printed(text).ids).toEqual([id])
  expect(text).toContain('925 h')
  expect(text).toContain('Performed by Harbor Yard')
  for (const value of ['920 h', 'Wrong Yard', 'Mistyped']) expect(text).not.toContain(value)
  // Nothing stored, and so nothing any interface could return, still holds them.
  for (const value of old) expect(boat.stored()).not.toContain(value)
})
