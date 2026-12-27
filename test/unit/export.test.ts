import { mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import yauzl from 'yauzl'
import { toCsv } from '../../src/export/csv.js'
import { exportHistory, previewExport } from '../../src/export/export.js'
import { reportPdf } from '../../src/export/pdf.js'
import type { ExportRequest, Exclusion } from '../../src/export/report.js'
import { EXCLUSIONS } from '../../src/export/report.js'
import { FileStore } from '../../src/files/store.js'
import { Services } from '../../src/service/services.js'
import { Database } from '../../src/storage/database.js'
import { unitFor } from './harness.js'

const me = { principal: 'ann' }
const indexed = (key: string) => db.get('SELECT 1 AS found FROM documents WHERE file_key = ?', key) !== undefined
const bytes = (text: string) => Readable.from([Buffer.from(text)])
let dir: string
let db: Database
let s: Services
const at = { now: '2027-03-01T17:00:00Z' }
beforeEach(() => {
  at.now = '2027-03-01T17:00:00Z'
  dir = mkdtempSync(join(tmpdir(), 'sk-export-'))
  db = new Database(':memory:')
  s = new Services(db, {
    clock: { now: () => new Date(at.now), timeZone: () => 'UTC' },
    files: new FileStore(dir, indexed),
    vesselName: () => 'Łódź Żeglarz'
  })
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const upload = async (title: string, name: string, content: string) => {
  const id = s.core.newId()
  await s.upload(id, { title, type: 'photo', originalFilename: name, mediaType: 'image/jpeg' }, bytes(content))
  return id
}
const external = (title: string, locator: string) => {
  const id = s.core.newId()
  s.put('shipkeeperDocuments', id, { title, type: 'invoice', sourceKind: 'external', locator })
  return id
}
const party = (displayName: string) => {
  const id = s.core.newId()
  s.put('shipkeeperParties', id, { kind: 'person', displayName })
  return id
}
const service = (title: string, serviceDate: string | null, documentIds: string[] = [], completion = {}, task = {}) => {
  const id = s.core.newId()
  s.tasks.backfill(me, {
    id, title, target: { kind: 'vessel' }, ...task,
    completion: { serviceDate, dateQuality: serviceDate ? 'actual' : 'unknown', documentIds, ...completion }
  })
  return id
}

function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [['']]
  let quoted = false
  const body = text.replace(/^\ufeff/, '')
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!
    const row = rows.at(-1)!
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c
      else if (body[i + 1] === '"') row[row.length - 1] += body[i++]!
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',') row.push('')
    else if (c === '\r') continue
    else if (c === '\n') rows.push([''])
    else row[row.length - 1] += c
  }
  const [header, ...data] = rows.filter((r) => r.length > 1)
  return data.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i]!])))
}
async function pdfText(content: Buffer): Promise<string> {
  const pdf = await getDocument({ data: new Uint8Array(content), verbosity: 0 }).promise
  let text = ''
  for (let i = 1; i <= pdf.numPages; i++) {
    for (const item of (await (await pdf.getPage(i)).getTextContent()).items) text += 'str' in item ? `${item.str} ` : ''
  }
  return text.replace(/\s+/g, ' ')
}
const unzip = (content: Buffer) =>
  new Promise<Record<string, Buffer>>((resolve, reject) => {
    const files: Record<string, Buffer> = {}
    yauzl.fromBuffer(content, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error)
      zip.on('entry', (entry) =>
        zip.openReadStream(entry, async (e, stream) => {
          if (e) return reject(e)
          files[entry.fileName] = await buffer(stream)
          zip.readEntry()
        })
      )
      zip.on('end', () => resolve(files)).on('error', reject)
      zip.readEntry()
    })
  })
const run = async (request: Partial<ExportRequest>) => {
  const { content } = await exportHistory(s, { format: 'csv', scope: 'all', ...request })
  return Buffer.isBuffer(content) ? content : await buffer(content)
}
const csv = async (request: Partial<ExportRequest> = {}) => parseCsv((await run({ ...request, format: 'csv' })).toString())

describe('reports (D74)', () => {
  it('keeps unknown apart from zero, labels estimates and lists a shared invoice on each service', async () => {
    const meter = s.core.newId()
    s.put('shipkeeperMeters', meter, { componentId: unitFor(db), displayName: 'Port hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const invoice = external('Yard invoice', 'Binder 3')
    const a = service('Oil', '2027-01-05', [invoice], {
      cost: '0', currency: 'USD', reading: { meterId: meter, quality: 'estimated', physicalReading: 920.5 * 3600 }
    })
    const b = service('Old repair', null, [invoice])
    const rows = await csv()
    expect(rows.map((r) => r['Service ID'])).toEqual([a, b])
    expect(rows[0]).toMatchObject({
      Cost: '0', Currency: 'USD', 'Meter reading': '920.5', 'Meter unit': 'h', 'Reading quality': 'estimated', Documents: 'Yard invoice'
    })
    expect(rows[1]).toMatchObject({ Cost: '', Currency: '', 'Service date': '', 'Date quality': 'unknown', Documents: 'Yard invoice' })
    const text = await pdfText(await run({ format: 'pdf' }))
    for (const part of [a, b, '920.5 h (estimated)', 'Cost 0 USD', 'Undated', 'Yard invoice', '1 service has no recorded cost', 'Łódź Żeglarz']) {
      expect(text).toContain(part)
    }
  })

  it('gives the cost of a job that is not in the report without naming it, and leaves it out with the costs (D121)', async () => {
    const job = service('Secret yard visit', '2027-01-05', [], { cost: '900', currency: 'USD' })
    const steps = ['Oil', 'Filter'].map((title) => service(title, '2027-01-05', [], {}, { parentTaskId: job }))
    const some = { scope: 'selected', taskIds: steps } as const
    const seen = previewExport(s, { format: 'pdf', ...some })
    expect(seen).toMatchObject({ costs: {}, missingCosts: 2, sharedJobs: { total: 1, services: 2, costs: { USD: '900.00' } } })
    const text = await pdfText(await run({ format: 'pdf', ...some }))
    expect(text).toContain('Not included: 900.00 USD for 1 job. 2 of these services are part of it, but it is not in this report.')
    expect(text).not.toContain('Secret')
    const table = (await run({ ...some })).toString()
    expect(parseCsv(table).map((r) => r['Part of a job with a cost'])).toEqual(['yes, not in this file', 'yes, not in this file'])
    // The random ID of a service can have these digits in it, but never as a part of their own.
    expect(table).not.toMatch(/Secret|\b900\b/)

    expect(previewExport(s, { format: 'pdf', ...some, exclude: ['costs'] })).not.toHaveProperty('sharedJobs')
    expect(await pdfText(await run({ format: 'pdf', ...some, exclude: ['costs'] }))).not.toMatch(/Not included|\b900\b/)
    expect((await run({ ...some, exclude: ['costs'] })).toString()).not.toContain('Part of a job')

    // With the job in it, nothing is left out. A free job leaves nothing out either.
    const free = service('Warranty visit', '2027-01-04', [], { cost: '0', currency: 'USD' })
    service('Belt', '2027-01-04', [], {}, { parentTaskId: free })
    expect(Object.fromEntries((await csv()).map((r) => [r.Task, r['Part of a job with a cost']]))).toEqual({ 'Secret yard visit': '', Oil: 'yes', Filter: 'yes', 'Warranty visit': '', Belt: '' })
    expect(await pdfText(await run({ format: 'pdf' }))).not.toContain('Not included')
    // The file has the cost that the preview counted, or none.
    s.tasks.correct({ principal: null }, job, 1, { cost: '950' })
    await expect(run({ ...some, servicesVersion: seen.servicesVersion })).rejects.toMatchObject({ code: 'servicesOutdated' })
  })

  it('has the second reading that a task asked for, and nothing where there was none', async () => {
    const meter = (displayName: string) => {
      const id = s.core.newId()
      s.put('shipkeeperMeters', id, { componentId: unitFor(db), displayName, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
      return id
    }
    const [port, genset] = [meter('Port hours'), meter('Genset hours')]
    const id = s.core.newId()
    s.put('shipkeeperDefinitions', id, { target: { kind: 'vessel' }, meterId: port, readingMeterId: genset, ownProcedure: { title: 'Oil', usage: { quantity: { kind: 'runtime' }, interval: 3600 } } })
    s.tasks.backfill(me, { definitionId: id, completion: { serviceDate: '2026-01-05', dateQuality: 'actual', reading: { meterId: port, quality: 'actual', physicalReading: 3600 } } })
    const { task } = s.tasks.createNext(id)
    s.tasks.complete(me, task.id!, task.revision!, {
      serviceDate: at.now.slice(0, 10), dateQuality: 'actual', reading: { meterId: port, quality: 'actual', physicalReading: 7200 },
      secondReading: { physicalReading: 90 * 3600, observedAt: s.core.clock.now().toISOString() }
    })
    const rows = await csv()
    const pick = (r: Record<string, string>) => [r['Meter'], r['Meter reading'], r['Second meter'], r['Second meter reading'], r['Second cumulative usage'], r['Second meter unit']]
    expect(rows.map(pick).sort()).toEqual([['Port hours', '1', '', '', '', ''], ['Port hours', '2', 'Genset hours', '90', '90', 'h']])
    expect(await pdfText(await run({ format: 'pdf' }))).toContain('Genset hours: 90 h')
  })

  it('round-trips commas, quotes, line breaks and non-ASCII text', async () => {
    const notes = 'Replaced 2", "marine" hose,\nthen tested. Größe ½ 海'
    service('Hose', '2027-01-05', [], { notes })
    expect((await csv())[0]!['Service notes']).toBe(notes)
    expect(toCsv(['a'], [['x\r\ny']])).toBe('\ufeffa\r\n"x\r\ny"\r\n')
  })

  it('prints every service once across many pages', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => service(`Job ${i}`, '2026-05-01', [], { notes: 'Checked and tightened. '.repeat(i % 9) }))
    const text = await pdfText(await run({ format: 'pdf' }))
    for (const id of ids) expect(text.split(id)).toHaveLength(2)
    expect(text).toMatch(/Page 1 of (\d+)/)
  })
})

describe('scope (D78, D79)', () => {
  it('exports everything, every match across pages, or exactly the selection', async () => {
    const all = ['2027-01-01', '2027-01-15', '2027-01-31', '2027-02-01', null].map((d, i) => service(`S${i}`, d))
    const filters = { from: '2027-01-01', through: '2027-01-31' }
    const ids = async (request: Partial<ExportRequest>) => (await csv(request)).map((r) => r['Service ID']).sort()
    expect(await ids({})).toEqual([...all].sort())
    expect(await ids({ scope: 'filtered', filters })).toEqual(all.slice(0, 3).sort())
    expect(await ids({ scope: 'filtered', filters: { ...filters, includeUndated: true } })).toHaveLength(4)
    const pick = [all[4]!, all[0]!]
    expect(await ids({ scope: 'selected', taskIds: pick })).toEqual([...pick].sort())
    const text = await pdfText(await run({ format: 'pdf', scope: 'selected', taskIds: pick }))
    expect(all.filter((id) => text.includes(id)).sort()).toEqual([...pick].sort())
  })

  it('refuses to export other services than were counted', async () => {
    const first = service('A', '2027-01-01', [], { cost: '10', currency: 'USD' })
    const code = (request: Partial<ExportRequest>) => run(request).then(() => 'ok', (e) => e.code)
    const version = () => previewExport(s, { format: 'csv', scope: 'all' }).servicesVersion
    let seen = version()
    expect(previewExport(s, { format: 'pdf', scope: 'all', exclude: ['costs'], documentIds: [] }).servicesVersion).toBe(seen)
    expect(await code({ servicesVersion: seen })).toBe('ok')
    const second = service('B', '2027-01-02')
    expect(await code({ servicesVersion: seen })).toBe('servicesOutdated')
    expect(await code({ scope: 'selected', taskIds: [first], servicesVersion: seen })).toBe('ok')
    seen = version()
    s.tasks.correct({ principal: null }, first, 1, { cost: '20' })
    expect(await code({ servicesVersion: seen })).toBe('servicesOutdated')
    seen = version()
    s.tasks.deleteEntry(second, 1)
    expect(await code({ servicesVersion: seen })).toBe('servicesOutdated')
    expect(await code({})).toBe('ok')
  })

  it('refuses an empty or outdated selection, and options that contradict the scope', async () => {
    const id = service('A', '2027-01-01')
    const code = async (request: Partial<ExportRequest>) => run(request).then(() => 'ok', (e) => e.code)
    expect(await code({ scope: 'selected', taskIds: [] })).toBe('invalidInput')
    expect(await code({ scope: 'selected' })).toBe('invalidInput')
    expect(await code({ scope: 'all', taskIds: [id] })).toBe('invalidInput')
    expect(await code({ scope: 'filtered' })).toBe('invalidInput')
    s.tasks.deleteEntry(id, 1)
    expect(await code({ scope: 'selected', taskIds: [id] })).toBe('selectionOutdated')
  })
})

describe('archives (D75, D76)', () => {
  it('includes a shared file once, keeps same-named files apart and never opens an external reference', async () => {
    const invoice = await upload('Invoice', 'invoice.pdf', 'INVOICE')
    const [p1, p2] = [await upload('Before', 'photo.jpg', 'ONE'), await upload('After', 'photo.jpg', 'TWO')]
    const unrelated = await upload('Unrelated', 'other.jpg', 'OTHER')
    const link = external('Survey', 'file:///etc/hosts')
    const a = service('A', '2027-01-02', [invoice, p1!, link])
    const b = service('B', '2027-01-03', [invoice, p2!])
    service('C', '2027-02-03', [unrelated])
    for (const format of ['csv', 'pdf'] as const) {
      const files = await unzip(await run({ format, scope: 'selected', taskIds: [a, b], archive: true }))
      const names = Object.keys(files)
      const stored = names.filter((n) => n.startsWith('documents/'))
      expect(stored.map((n) => files[n]!.toString()).sort()).toEqual(['INVOICE', 'ONE', 'TWO'])
      expect(names).toContain(`maintenance-log-2027-03-01.${format}`)
      const index = parseCsv(files['index.csv']!.toString())
      expect(index).toHaveLength(5)
      expect(index.filter((r) => r['Document ID'] === invoice).map((r) => r['Service ID']).sort()).toEqual([a, b].sort())
      expect(index.find((r) => r['Document ID'] === link)).toMatchObject({ Status: 'Reference only', File: '', Location: 'file:///etc/hosts' })
      for (const r of index.filter((x) => x.File)) expect(files).toHaveProperty([r.File!])
    }
  })

  it('D113: includes the present text of a document that can be edited, as a file', async () => {
    const log = await upload('Log', 'log.md', 'First')
    s.put('shipkeeperDocuments', log, { revision: 1, readOnly: false })
    s.memos.save({ principal: null }, s.catalog.documents.get(log).memoId!, 1, { content: 'Größe 5' })
    service('A', '2027-01-02', [log, await upload('Photo', 'photo.jpg', 'ONE')])
    const files = await unzip(await run({ format: 'csv', scope: 'all', archive: true }))
    expect(Object.entries(files).filter(([n]) => n.startsWith('documents/')).map(([n, f]) => [n.slice(12), f.toString()]).sort()).toEqual([['log.md', 'Größe 5'], ['photo.jpg', 'ONE']])
  })

  it('D77, D98: names who a document is from in the index, unless the people of a service are left out', async () => {
    const [yard, crew] = [party('Sender & Sons'), party('Worker')]
    const bill = external('Bill', 'Binder')
    s.put('shipkeeperDocuments', bill, { revision: 1, partyId: yard })
    const note = external('Note', 'Drawer')
    service('A', '2027-01-02', [bill, note], { performerId: crew })
    const index = async (exclude: Exclusion[]) => {
      const files = await unzip(await run({ format: 'csv', scope: 'all', archive: true, exclude }))
      return { rows: parseCsv(files['index.csv']!.toString()), all: Object.values(files).join('\n') }
    }
    const { rows, all } = await index([])
    expect(rows.map((r) => [r.Document, r['From or with'], r.Status]).sort()).toEqual([['Bill', 'Sender & Sons', 'Reference only'], ['Note', '', 'Reference only']])
    expect(all).toContain('From or with Sender &amp; Sons')
    expect((await index(['costs', 'notes'])).all).toContain('Sender')
    for (const hidden of ['performers', 'assignees'] as const) {
      const left = await index([hidden])
      expect(left.all).not.toContain('Sender')
      expect(Object.keys(left.rows[0]!)).not.toContain('From or with')
      expect(left.rows.find((r) => r.Document === 'Bill')).toMatchObject({ Status: 'Reference only', Location: 'Binder' })
    }
  })

  it('leaves an unchosen document out of a report on its own', async () => {
    const [kept, left] = [await upload('Kept paper', 'a.pdf', 'A'), await upload('Private paper', 'b.pdf', 'B')]
    service('Oil change', '2027-01-04', [kept, left])
    for (const format of ['csv', 'pdf'] as const) {
      const read = async (documentIds: string[]) => {
        const file = await run({ format, documentIds })
        return format === 'csv' ? file.toString() : pdfText(file)
      }
      const some = await read([kept])
      expect(some).toContain('Kept paper')
      expect(some).not.toContain('Private paper')
      expect(some).not.toContain(left)
      expect(await read([])).not.toMatch(/Kept paper|Private paper/)
    }
  })

  it('leaves an unchosen document out of the files, the index and the report', async () => {
    const invoice = await upload('Shared invoice', 'invoice.pdf', 'INVOICE')
    const photo = await upload('Photo', 'p.jpg', 'PHOTO')
    const link = external('Outside note', 'Drawer')
    service('A', '2027-01-02', [invoice, photo, link])
    service('B', '2027-01-03', [invoice])
    const files = await unzip(await run({ archive: true, documentIds: [photo] }))
    const everything = Object.values(files).map((f) => f.toString()).join('\n')
    for (const gone of ['Shared invoice', 'INVOICE', 'Outside note', invoice, link]) expect(everything).not.toContain(gone)
    expect(parseCsv(files['maintenance-log-2027-03-01.csv']!.toString())).toHaveLength(2)
    expect(Object.keys(await unzip(await run({ archive: true, documentIds: [] })))).toHaveLength(3)
    expect(previewExport(s, { format: 'csv', scope: 'all', archive: true }).documents.map((d) => d.documentId).sort()).toEqual(
      [invoice, photo, link].sort()
    )
    expect(s.catalog.linksFor('task', service('C', '2027-01-04', [invoice]))).toHaveLength(1)
  })

  it('reports a stored file that has gone missing instead of failing', async () => {
    const id = await upload('Lost', 'lost.jpg', 'X')
    service('A', '2027-01-02', [id])
    const available = (document: string) => s.catalog.documents.get(document).available
    expect([available(id), available(external('Elsewhere', 'Drawer'))]).toEqual([true, null])
    unlinkSync(s.files!.path(s.fileKey(id)!))
    expect(available(id)).toBe(false)
    const files = await unzip(await run({ archive: true }))
    expect(parseCsv(files['index.csv']!.toString())[0]).toMatchObject({ Status: 'File missing from the server', File: '' })
  })

  it('cannot be made to write outside its folder, or to run a title as HTML', async () => {
    const id = await upload('<script>alert(1)</script>', '../../../etc/passwd', 'X')
    service('A', '2027-01-02', [id])
    const files = await unzip(await run({ archive: true }))
    expect(Object.keys(files).filter((n) => n.startsWith('documents/'))).toEqual(['documents/1-_.._.._etc_passwd'])
    expect(files['index.html']!.toString()).not.toContain('<script>')
  })
})

describe('privacy (D77)', () => {
  it('omits exactly the excluded fields in all 16 combinations, in every format', async () => {
    const invoice = await upload('Invoice', 'invoice.pdf', 'Total 777 for Perry')
    const a = service('A', '2027-01-02', [invoice],
      { cost: '777.00', currency: 'USD', performerId: party('Perry Former'), notes: 'SERVICENOTE' },
      { assigneeId: party('Asa Signee'), notes: 'TASKNOTE' })
    const b = service('B', '2027-01-03')
    const marks: Record<Exclusion, { text: string[]; columns: string[]; pdf: string[] }> = {
      costs: { text: ['777.00'], columns: ['Cost', 'Currency', 'Part of a job with a cost'], pdf: ['777.00', 'Recorded costs'] },
      notes: { text: ['SERVICENOTE', 'TASKNOTE'], columns: ['Task notes', 'Service notes'], pdf: ['SERVICENOTE', 'TASKNOTE'] },
      assignees: { text: ['Asa Signee'], columns: ['Assignee'], pdf: ['Asa Signee', 'Assigned to'] },
      performers: { text: ['Perry Former'], columns: ['Performed by'], pdf: ['Perry Former', 'Performed by'] }
    }
    for (let mask = 0; mask < 16; mask++) {
      const exclude = EXCLUSIONS.filter((_, i) => mask & (1 << i))
      const files = await unzip(await run({ exclude, archive: true }))
      const standalone = (await run({ exclude })).toString()
      const report = files['maintenance-log-2027-03-01.csv']!.toString()
      expect(report).toBe(standalone)
      const rows = parseCsv(report)
      expect(rows.map((r) => r['Service ID']).sort()).toEqual([a, b].sort())
      const text = await pdfText(await run({ exclude, format: 'pdf' }))
      const printed = await unzip(await run({ exclude, format: 'pdf', archive: true }))
      expect(await pdfText(printed['maintenance-log-2027-03-01.pdf']!)).toBe(text)
      for (const id of [a, b]) expect(text.split(id)).toHaveLength(2)
      const index = [files, printed].flatMap((f) => [f['index.csv']!.toString(), f['index.html']!.toString()]).join('\n')
      for (const field of EXCLUSIONS) {
        const shown = !exclude.includes(field)
        for (const t of marks[field].text) {
          expect(report.includes(t)).toBe(shown)
          expect(index).not.toContain(t)
        }
        for (const c of marks[field].columns) expect(c in rows[0]!).toBe(shown)
        for (const p of marks[field].pdf) expect(text.includes(p), `${exclude}: ${p}`).toBe(shown)
      }
      expect(files[Object.keys(files).find((n) => n.startsWith('documents/'))!]!.toString()).toBe('Total 777 for Perry')
    }
  }, 30_000)
})

describe('stored files (D29)', () => {
  const left = () => [...readdirSync(join(dir, 'uploads')), ...readdirSync(join(dir, 'staging'))]
  const meta = { title: 'Manual', type: 'manual', originalFilename: 'm.pdf', mediaType: 'application/pdf' }

  it('leaves neither a record nor a file when an upload breaks off', async () => {
    const id = s.core.newId()
    const broken = async function* () {
      yield Buffer.from('half')
      throw new Error('connection lost')
    }
    await expect(s.upload(id, meta, broken())).rejects.toThrow('connection lost')
    expect(left()).toEqual([])
    expect(s.core.read('shipkeeperDocuments', id)).toBeNull()
  })

  it('removes the file again when the record is refused', async () => {
    await expect(s.upload(s.core.newId(), { ...meta, title: ' ' }, bytes('x'))).rejects.toThrow()
    expect(left()).toEqual([])
  })

  it('returns the same record when the same file is sent again, and refuses a different one', async () => {
    const id = s.core.newId()
    const first = await s.upload(id, meta, bytes('content'))
    expect(await s.upload(id, meta, bytes('content'))).toEqual(first)
    await expect(s.upload(id, meta, bytes('other'))).rejects.toMatchObject({ code: 'alreadyExists' })
    expect(left()).toHaveLength(1)
    expect(readFileSync(s.storedFile(id).path, 'utf8')).toBe('content')
  })

  it('refuses a file over the limit', async () => {
    await expect(s.files!.store(bytes('12345'), 4)).rejects.toMatchObject({ code: 'fileTooLarge' })
    expect(left()).toEqual([])
  })

  it('clears interrupted uploads at start and keeps stored files', async () => {
    await upload('Kept', 'k.jpg', 'kept')
    writeFileSync(join(dir, 'staging', 'partial'), 'half')
    new FileStore(dir, indexed)
    expect(left()).toHaveLength(1)
  })

  it('deletes the file only when its document is removed', async () => {
    const id = await upload('Photo', 'p.jpg', 'x')
    const task = service('A', '2027-01-02', [id])
    expect(() => s.remove('shipkeeperDocuments', id, 1)).toThrow(expect.objectContaining({ code: 'inUse' }))
    s.catalog.unlink('task', task, id)
    expect(left()).toHaveLength(1)
    s.remove('shipkeeperDocuments', id, 1)
    expect(left()).toEqual([])
  })

  it('finds and removes a file whose record was never saved, and only that', async () => {
    const kept = await upload('Kept', 'k.jpg', 'kept')
    const lost = await s.files!.store(bytes('lost'))
    expect(left()).toHaveLength(3)
    new FileStore(dir, indexed)
    expect(left()).toEqual([s.fileKey(kept)])
    expect(left()).not.toContain(lost.fileKey)
  })
})

describe('exports under hostile or unlucky input', () => {
  const none = { secondMeter: null, secondPhysicalReading: null, secondCumulativeReading: null, secondReadingUnit: null }
  it('prints a very long unbroken word without exhausting memory', async () => {
    const word = 'x'.repeat(200_000)
    const row = {
      taskId: 'id', title: word, description: word, target: word, targetKind: 'vessel', serviceDate: null, dateQuality: 'unknown',
      recordedAt: '', category: null, meter: null, physicalReading: null, cumulativeReading: null, readingUnit: null, readingQuality: null,
      ...none, documents: []
    }
    const pdf = await reportPdf({ servicesVersion: '', rows: [row], documents: [], has: () => true }, { vessel: word, generatedOn: '' })
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  }, 20_000)

  it('prints no total for a reading that is still under review', async () => {
    const row = {
      taskId: 'id', title: 'Change oil', description: null, target: 'Engine', targetKind: 'component', serviceDate: '2027-01-01', dateQuality: 'actual',
      recordedAt: '', category: null, meter: 'Hours', physicalReading: 5, cumulativeReading: null, readingUnit: 'h', readingQuality: 'actual', ...none, documents: []
    } as const
    const text = await pdfText(await reportPdf({ servicesVersion: '', rows: [{ ...row, documents: [] }], documents: [], has: () => false }, { vessel: null, generatedOn: '' }))
    expect(text).toContain('Hours: 5 h, total unknown')
  })

  it('gives other work a turn while printing a long log', async () => {
    for (let i = 0; i < 300; i++) service(`Job ${i}`, '2026-05-01')
    let turns = 0
    const timer = setInterval(() => turns++, 0)
    await run({ format: 'pdf' })
    clearInterval(timer)
    expect(turns).toBeGreaterThan(5)
  })

  it('cuts a long file name between characters, not inside one', async () => {
    service('A', '2027-01-02', [await upload('Photo', `${'a'.repeat(79)}\u{1F6E5}b.pdf`, 'X')])
    const names = Object.keys(await unzip(await run({ archive: true })))
    expect(names).toContain(`documents/1-${'a'.repeat(79)}\u{1F6E5}.pdf`)
  })

  it('keeps text from running as a spreadsheet formula, and leaves numbers alone', () => {
    const cells = toCsv(['a'], [['=HYPERLINK("x")'], ['-1 turn'], ['@x'], ['plain'], [-5]]).split('\r\n').slice(1, 6)
    expect(cells).toEqual([`"'=HYPERLINK(""x"")"`, "'-1 turn", "'@x", 'plain', '-5'])
  })

  const openFiles = () => readdirSync('/dev/fd').length
  const big = async () => {
    const id = s.core.newId()
    const meta = { title: 'Big', type: 'photo', originalFilename: 'big.jpg', mediaType: 'image/jpeg' }
    await s.upload(id, meta, Readable.from(Array.from({ length: 64 }, () => Buffer.alloc(256 * 1024, 1))))
    return id
  }
  const begin = async () => {
    const { content } = await exportHistory(s, { format: 'csv', scope: 'all', archive: true })
    const stream = content as Readable
    stream.once('data', () => stream.pause())
    await new Promise((done) => stream.once('pause', done))
    return stream
  }

  it('ends a download with an error when a file disappears partway', async () => {
    const [first, second] = [await big(), await upload('Gone', 'gone.jpg', 'X')]
    service('A', '2027-01-02', [first])
    service('B', '2027-01-01', [second])
    const stream = await begin()
    unlinkSync(s.files!.path(s.fileKey(second)!))
    const failed = new Promise<Error>((done) => stream.once('error', done))
    stream.resume()
    expect(await failed).toMatchObject({ code: 'fileMissing' })
  })

  it.skipIf(process.platform === 'win32')('closes the file it was reading when a download is canceled', async () => {
    service('A', '2027-01-02', [await big()])
    const before = openFiles()
    for (let i = 0; i < 5; i++) {
      const stream = await begin()
      await new Promise((done) => stream.once('close', done).destroy())
    }
    await expect.poll(openFiles, { timeout: 5000 }).toBeLessThanOrEqual(before)
  })
})
