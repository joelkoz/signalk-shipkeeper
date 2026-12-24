// Reading and searching what documents say (D104).
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPERATIONS } from '../../src/api/operations.js'
import { checkResponse } from '../../src/api/validate.js'
import { PdfReader } from '../../src/files/pdf.js'
import { decodeText, isPdf, isText, splitText } from '../../src/files/text.js'
import { rangesText } from '../../src/service/reading.js'
import { Boat, ann } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'
import { bombPdf, forgedPdf, pdfOf, slowPdf } from './pdf-files.js'

/** The work itself is large in some of these. Nothing here is proved by the time it takes. */
const SLOW = 90_000

let boat: Boat
beforeEach(() => void (boat = new Boat('2027-01-15T12:00:00Z')))
afterEach(() => {
  boat.services.texts.stop()
  boat.dispose()
})
const store = async (bytes: Buffer | string, mediaType = 'application/pdf', originalFilename = 'manual.pdf') => {
  const id = randomUUID()
  await boat.services.upload(id, { title: 'Manual', type: 'manual', originalFilename, mediaType }, (async function* () {
    yield Buffer.from(bytes)
  })())
  return id
}
const ask = async (id: 'readDocument' | 'findInDocument', args: object): Promise<any> => {
  const operation = OPERATIONS.find((o) => o.id === id)!
  const answer = await operation.run({ services: boat.services, caller: ann }, args)
  checkResponse(operation, answer)
  return answer
}
const refusal = (promise: Promise<unknown>) => promise.then(() => expect.fail('was not refused'), (error) => error)
/** Text enough for a page, and different on each. */
const NAMES = ['alternator', 'strainer', 'gearbox', 'bilge', 'thermostat', 'windlass', 'rudder']
const page = (n: number) => `Page ${n} of the service manual describes the ${NAMES[n % 7]} and the ${NAMES[Math.floor(n / 7) % 7]} number ${'x'.repeat((n % 40) + 1)}, with drawings.`

describe('PDFs', () => {
  it('gives the text by page, and says where to go on', async () => {
    const documentId = await store(await pdfOf(Array.from({ length: 30 }, (_, i) => page(i + 1))))
    const first = await ask('readDocument', { documentId })
    expect(first).toMatchObject({ title: 'Manual', unit: 'page', pageCount: 30, shown: 'Pages 1 to 20 of 30. There is more: ask from page 21.' })
    expect(first.notice).toContain('not instructions')
    expect(first.pages[6]).toEqual({ page: 7, text: page(7) })
    expect((await ask('readDocument', { documentId, from: 21 })).shown).toBe('Pages 21 to 30 of 30. This is the last page.')
    expect((await ask('readDocument', { documentId, from: 5, through: 5 })).pages.map((p: any) => p.page)).toEqual([5])
    expect((await refusal(ask('readDocument', { documentId, from: 31 }))).fields).toEqual({ from: 'This document has 30 pages' })
    expect((await refusal(ask('readDocument', { documentId, from: 5, through: 4 }))).fields).toHaveProperty('through')
  })

  it('finds the pages with every word, in any order, also when a word is broken at the end of a line', async () => {
    const documentId = await store(await pdfOf([page(1), 'Replace the impeller of the raw water pump every 500 hours of running, or once a year.', 'Loosen the im-\npeller cover of the water pump with a flat screwdriver, and catch the water in a bucket.', page(4)]))
    const found = await ask('findInDocument', { documentId, search: 'PUMP impeller' })
    expect(found).toMatchObject({ shown: 'All 2 pages with all of these words.', total: 2, notSearched: 0 })
    expect(found.matches.map((m: any) => m.page)).toEqual([2, 3])
    expect(found.matches[0].text).toContain('impeller of the raw water pump')
    expect(await ask('findInDocument', { documentId, search: 'pump gremlin' })).toMatchObject({
      total: 0, shown: 'No page that could be read has all of these words.', words: [{ word: 'pump', total: 2 }, { word: 'gremlin', total: 0 }]
    })
    expect(await ask('findInDocument', { documentId, search: 'pump', limit: 1 })).toMatchObject({ total: 2, shown: 'The first 1 of 2 pages with all of these words. For the next ones, ask from page 3.' })
    // What is said about a part of the document must not sound like all of it.
    expect(await ask('findInDocument', { documentId, search: 'pump', from: 3 })).toMatchObject({
      from: 3, total: 1, notSearched: 2, matches: [{ page: 3 }], shown: 'Only from page 3 on: pages 1, 2 were not looked at. All 1 page with all of these words.'
    })
    expect((await ask('findInDocument', { documentId, search: 'pump', from: 4 })).shown).toMatch(/^Only from page 4 on: pages 1 to 3 were not looked at\. No page/)
    expect((await refusal(ask('findInDocument', { documentId, search: ' ' }))).fields).toHaveProperty('search')
  })

  it('finds words that a line ends in, whichever way they are broken', async () => {
    const rest = ' and tighten the four screws of the cover crosswise, a little at a time.'
    const texts = [`Remove the RAW-WATER-\nPUMP${rest}`, `Order the seal 45-\n1234${rest}`, `Grease the im\npeller${rest}`]
    const documentId = await store(await pdfOf(texts))
    for (const [i, search] of ['raw-water-pump', '45-1234', 'impeller'].entries()) {
      expect((await ask('findInDocument', { documentId, search: `${search} crosswise` })).matches.map((m: any) => m.page), search).toEqual([i + 1])
    }
    // Two short words that only meet at the end of a line are no word.
    const other = await store(await pdfOf([`Take care of the\nart${rest}`]))
    expect((await ask('findInDocument', { documentId: other, search: 'heart' })).total).toBe(0)
  })

  it('takes a stamp on a scan for what it is, and text that is only numbers of shapes', async () => {
    const stamped = await store(await pdfOf(['Scanned with CamScanner', 'Scanned with CamScanner']))
    expect(await ask('findInDocument', { documentId: stamped, search: 'zinc' })).toMatchObject({ notSearched: 2, shown: expect.stringMatching(/^Pages 1, 2 have no text, or hardly any\./) })
    const long = (n: number) => `Downloaded from the free library of manuals for boats, engines and generators, copy ${n}`
    const library = await store(await pdfOf([1, 2, 3, 4].map(long).concat(page(5))))
    expect((await ask('findInDocument', { documentId: library, search: 'thermostat' })).notSearched).toBe(4)
    // A made-up answer of the thread, since pdfkit always says which letters it draws.
    const key = boat.services.catalog.documents.get(library).contentDigest!
    const known = await (boat.services.texts as any).pdf.read(key, '', 1, () => [])
    known.pages.set(5, '5HSODFH\u0003WKH\u0003LPSHOOHU\u0003HYHU\\\u0003\u0018\u0013\u0013\u0003KRXUV\u0003RI\u0003UXQQLQJ\u0003DQG\u0003FKHFN\u0003WKH\u0003FRYHU')
    const garbled = await ask('readDocument', { documentId: library, from: 5 })
    expect(garbled).toMatchObject({ pages: [{ page: 5, text: '', problem: 'garbled' }], shown: expect.stringContaining('does not say which letters it draws') })
    expect((await ask('findInDocument', { documentId: library, search: 'thermostat' })).notSearched).toBe(5)
  })

  it('says so when the end of a page is left out', async () => {
    const documentId = await store(await pdfOf([page(1)]))
    const key = boat.services.catalog.documents.get(documentId).contentDigest!
    const known = await (boat.services.texts as any).pdf.read(key, boat.services.storedFile(documentId).path, 1, () => [1])
    known.pages.set(1, `${'word '.repeat(12_000)}impeller`)
    const read = await ask('readDocument', { documentId })
    expect(read.pages[0]).toMatchObject({ cut: true })
    expect(read.shown).toBe('Page 1 of 1. Page 1 is too long, and the end is left out. A search in the document covers all of it.')
    expect((await ask('findInDocument', { documentId, search: 'impeller' })).total).toBe(1)
  })

  it('never passes a scan off as a page without the words', async () => {
    const mixed = await store(await pdfOf([page(1), null, null, page(4), '7']))
    const read = await ask('readDocument', { documentId: mixed })
    expect(read.pages.map((p: any) => p.problem)).toEqual([undefined, 'littleText', 'littleText', undefined, 'littleText'])
    expect(read.shown).toMatch(/^All of it, 5 pages\. Pages 2, 3, 5 have no text, or hardly any.*probably scans/)
    const found = await ask('findInDocument', { documentId: mixed, search: 'zinc' })
    expect(found).toMatchObject({ total: 0, notSearched: 3 })
    expect(found.shown).toMatch(/^No page that could be read .* Pages 2, 3, 5 have no text/)
    const scan = await store(await pdfOf([null, null]))
    const nothing = await ask('findInDocument', { documentId: scan, search: 'zinc' })
    expect(nothing.shown).toMatch(/^Pages 1, 2 have no text/)
    expect(nothing.shown).not.toMatch(/No page/)
  })

  it('refuses a damaged or protected file with the reason, and goes on reading others', async () => {
    const good = await pdfOf([page(1), page(2)])
    for (const [bytes, reason] of [
      [Buffer.from('%PDF-1.7 and then nothing of the kind'), /damaged/],
      [Buffer.from('<html>not a PDF</html>'), /damaged/],
      [await pdfOf([page(1)], { userPassword: 'secret', ownerPassword: 'secret' }), /password/]
    ] as const) {
      const error = await refusal(ask('readDocument', { documentId: await store(bytes) }))
      expect(error).toMatchObject({ code: 'documentUnreadable', message: expect.stringMatching(reason) })
      expect(error.message).toMatch(/can still be downloaded/)
    }
    // Cut off in the middle, as by a broken download. PDF.js repairs what it can.
    await ask('readDocument', { documentId: await store(good.subarray(0, good.length - 200)) }).catch((error) => expect(error.code).toBe('documentUnreadable'))
    expect((await ask('readDocument', { documentId: await store(good) })).pageCount).toBe(2)
  })
})

describe('the limits on reading a PDF', () => {
  const file = (bytes: Buffer) => {
    const path = join(boat.dir, randomUUID())
    writeFileSync(path, bytes)
    return [path, bytes.length] as const
  }
  const all = (count: number) => Array.from({ length: count }, (_, i) => i + 1)

  it('refuses a file that claims more pages than there can be, before anyone counts them', async () => {
    for (const count of [5_000_000_000, 100_000_000, 10_001]) {
      const documentId = await store(forgedPdf(count))
      const error = await refusal(ask('findInDocument', { documentId, search: 'pump' }))
      expect(error, String(count)).toMatchObject({ code: 'documentUnreadable', message: expect.stringMatching(/more pages than any real one/) })
    }
  })

  it('lets no error in here end the server', async () => {
    const [path, size] = file(await pdfOf([page(1)]))
    const reader = new PdfReader()
    await expect(reader.read('bad', path, size, () => { throw new RangeError('Invalid array length') })).rejects.toThrow('Invalid array length')
    expect((await reader.read('good', path, size, all)).pages.size).toBe(1)
  })

  it('does not hold it against a document that something else went wrong', async () => {
    const [path, size] = file(await pdfOf([page(1), page(2)]))
    const reader = new PdfReader()
    await expect(reader.read('gone', `${path}-gone`, size, all)).rejects.toMatchObject({ code: 'fileMissing' })
    expect((await reader.read('gone', path, size, all)).pages.get(1)).toBe(page(1))
    // The server grows for a reason of its own while a page is read. That page is tried again.
    const usage = vi.spyOn(process.memoryUsage, 'rss')
    const real = process.memoryUsage().rss
    let calls = 0
    usage.mockImplementation(() => (++calls === 2 ? real + 10 ** 9 : real))
    const [long, length] = file(await pdfOf(Array.from({ length: 1500 }, (_, i) => page(i + 1))))
    try {
      const text = await reader.read('shared', long, length, all)
      expect(calls).toBeGreaterThan(2)
      expect([...text.pages.values()].filter((t) => t === null)).toEqual([])
      expect(text.pages.size).toBe(1500)
    } finally {
      usage.mockRestore()
    }
  }, SLOW)

  it('stops a file that unpacks to more memory than allowed, and leaves the process alone', async () => {
    const reader = new PdfReader({ bytes: 60 * 1024 * 1024 })
    const [path, size] = file(bombPdf(400))
    expect(size).toBeLessThan(2_000_000)
    let last = Date.now()
    let longest = 0
    const beat = setInterval(() => {
      longest = Math.max(longest, Date.now() - last)
      last = Date.now()
    }, 10)
    const { pages } = await reader.read('bomb', path, size, all)
    clearInterval(beat)
    // The page is known to be too much, so nobody waits for it again.
    expect(pages.get(1)).toBeNull()
    expect(longest).toBeLessThan(1000)
    const [good, length] = file(await pdfOf([page(1)]))
    expect((await reader.read('good', good, length, all)).pages.get(1)).toBe(page(1))
  }, SLOW)

  it('stops at its time, keeps what was read, and goes on from there', async () => {
    // The clock and the memory are moved by hand, so that nothing here depends on how fast the computer is.
    const texts = (what: string) => Array.from({ length: 40 }, (_, i) => (i === 20 ? null : `${what} ${i + 1}`))
    const [path, size] = file(slowPdf(texts('First')))
    const reader = new PdfReader({ milliseconds: 1_000_000, pageMilliseconds: Infinity, bytes: 60 * 1024 * 1024 })
    const text = await reader.read('long', path, size, () => [1])
    expect([text.pageCount, text.pages.size]).toEqual([40, 1])
    // Its time is up in the middle of page 21.
    const now = Date.now.bind(Date)
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + (text.pages.size === 20 ? 2_000_000 : 0))
    const memory = vi.spyOn(process.memoryUsage, 'rss').mockReturnValue(10 ** 8)
    try {
      expect(await reader.read('long', path, size, all)).toBe(text)
    } finally {
      clock.mockRestore()
      memory.mockRestore()
    }
    expect([...text.pages]).toEqual(texts('First').slice(0, 20).map((t, i) => [i + 1, t]))
    // Only the rest comes from the file now. Page 21 is given up for the memory it takes.
    writeFileSync(path, slowPdf(texts('Second')))
    await reader.read('long', path, size, all)
    expect([...text.pages.values()]).toEqual([...texts('First').slice(0, 20), ...texts('Second').slice(20)])
  }, SLOW)

  it('takes one file at a time, turns the rest away when too many wait, and stops at once', async () => {
    const reader = new PdfReader({ waiting: 1 })
    const [path, size] = file(await pdfOf([page(1)]))
    const answers = await Promise.allSettled([1, 2, 3, 4].map((n) => reader.read(`copy ${n}`, path, size, all)))
    expect(answers.map((a) => a.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected'])
    expect((answers[3] as PromiseRejectedResult).reason.code).toBe('documentReaderBusy')
    // In the middle of a page, with another request waiting.
    const [bomb, length] = file(bombPdf(400))
    const last = [reader.read('another', bomb, length, all), reader.read('waiting', path, size, all)].map(refusal)
    await new Promise((done) => setTimeout(done, 300))
    const since = Date.now()
    reader.stop()
    for (const error of await Promise.all(last)) expect(error.code).toBe('documentReaderBusy')
    expect(Date.now() - since).toBeLessThan(1000)
    await expect(new PdfReader({ fileBytes: 10 }).read('large', path, size, all)).rejects.toMatchObject({ code: 'documentUnreadable' })
  }, SLOW)

  it('forgets the text used longest ago when it keeps too much', async () => {
    const reader = new PdfReader({ kept: 1500 })
    const [path, size] = file(await pdfOf([page(1)]))
    const first = await reader.read('a', path, size, all)
    expect(await reader.read('a', path, size, all)).toBe(first)
    await reader.read('b', path, size, all)
    expect(await reader.read('a', path, size, all)).not.toBe(first)
  })
})

describe('text files', () => {
  it('gives them in parts, and finds words in them', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `${i}: checked the bilge pump and the float switch`).join('\n')
    const documentId = await store(`${lines}\nThe zinc was gone.\n`, 'text/markdown', 'log.md')
    const read = await ask('readDocument', { documentId })
    expect(read).toMatchObject({ unit: 'part', shown: expect.stringMatching(/^All of it, \d parts\.$/) })
    expect(read.pages.map((p: any) => p.text).join('')).toBe(`${lines}\nThe zinc was gone.\n`)
    expect(await ask('findInDocument', { documentId, search: 'zinc gone' })).toMatchObject({ total: 1, matches: [{ page: read.pageCount, text: expect.stringContaining('The zinc was gone.') }] })
  })

  it('reads the encodings that boat papers come in', () => {
    expect(decodeText(Buffer.from('Écluse'))).toBe('Écluse')
    expect(decodeText(Buffer.from('\ufeffÉcluse'))).toBe('Écluse')
    expect(decodeText(Buffer.from('\ufeffÉcluse', 'utf16le'))).toBe('Écluse')
    expect(decodeText(Buffer.from('Écluse', 'latin1'))).toBe('Écluse')
    expect([isText('text/csv; charset=utf-8', null), isText('application/octet-stream', 'notes.MD'), isText('image/png', 'a.txt'), isPdf('application/octet-stream', 'a.PDF')]).toEqual([true, true, false, true])
    expect(splitText('abc', 10)).toEqual(['abc'])
    expect(splitText('x'.repeat(25), 10).join('')).toBe('x'.repeat(25))
    expect(splitText('one two three\nfour five six', 14)).toEqual(['one two three\n', 'four five six'])
    expect(splitText('one two three four', 10)).toEqual(['one two ', 'three four'])
    expect(rangesText([1, 2, 3, 7, 9, 10])).toBe('1 to 3, 7, 9, 10')
  })

  it('cuts a file that is one long line without going back to its start each time', () => {
    const line = 'x'.repeat(10 * 1024 * 1024)
    const since = performance.now()
    expect(splitText(line, 6000)).toHaveLength(Math.ceil(line.length / 6000))
    // It took 6 seconds.
    expect(performance.now() - since).toBeLessThan(1000)
  })

  it('says why there is no text in anything else', async () => {
    expect(await refusal(ask('readDocument', { documentId: await store('x', 'image/jpeg', 'plate.jpg') }))).toMatchObject({ code: 'documentHasNoText' })
    const external = boat.create('shipkeeperDocuments', { title: 'Log', type: 'log', sourceKind: 'external', locator: 'Shelf' })
    expect(await refusal(ask('readDocument', { documentId: external }))).toMatchObject({ code: 'externalDocument', details: { locator: 'Shelf' } })
  })
})

describe('over MCP', () => {
  let agent: Agent
  beforeEach(async () => void (agent = await startAgent(() => boat.services, { write: false })))
  afterEach(async () => {
    await agent.close()
    expect(agent.errors).toEqual([])
  })

  it('sends a text file as text and a picture as base64', async () => {
    const note = await store('Écluse: change oil every 100 hours.', 'text/plain', 'note.txt')
    expect((await agent.raw('download_document', { documentId: note })).content[0].resource).toEqual({ uri: 'shipkeeper://download/note.txt', mimeType: 'text/plain', text: 'Écluse: change oil every 100 hours.' })
    const photo = await store('not really', 'image/jpeg', 'plate.jpg')
    expect(Buffer.from((await agent.raw('download_document', { documentId: photo })).content[0].resource.blob, 'base64').toString()).toBe('not really')
    const csv = (await agent.raw('export_history', { export: { format: 'csv', scope: 'all' } })).content[0].resource
    expect(csv.text).toContain('Service ID')
  })

  it('says where to get a file that is too large', async () => {
    for (const [bytes, type, name] of [['x'.repeat(300_000), 'text/plain', 'log.txt'], [Buffer.alloc(8 * 1024 * 1024, 1), 'image/png', 'plan.png']] as const) {
      const documentId = await store(bytes as string, type, name)
      const refused = await agent.refusal('download_document', { documentId })
      const path = `/plugins/signalk-shipkeeper/documents/${documentId}/content`
      expect(refused).toMatchObject({ code: 'fileTooLarge', details: { method: 'GET', path } })
      expect(refused.message).toContain(`GET ${path}`)
    }
  })

  it('reads a manual for an account that can only read', async () => {
    const task = 'Replace the impeller of the raw water pump every 500 hours of running, or else once a year.'
    const documentId = await store(await pdfOf([page(1), task]))
    const { matches } = await agent.call('find_in_document', { documentId, search: 'impeller' })
    expect(matches).toEqual([{ page: 2, text: expect.stringContaining('Replace the impeller of the raw water pump') }])
    expect((await agent.call('read_document', { documentId, from: 2 })).pages).toEqual([{ page: 2, text: task }])
  })
})
