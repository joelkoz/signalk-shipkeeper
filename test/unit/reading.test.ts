// Reading and searching what documents say (D104).
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OPERATIONS } from '../../src/api/operations.js'
import { checkResponse } from '../../src/api/validate.js'
import { PdfReader } from '../../src/files/pdf.js'
import { decodeText, isPdf, isText, splitText } from '../../src/files/text.js'
import { rangesText } from '../../src/service/reading.js'
import { Boat, ann } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'
import { bombPdf, pdfOf } from './pdf-files.js'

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
const page = (n: number) => `Page ${n} of the service manual describes the engine in some detail.`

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
    const documentId = await store(await pdfOf([page(1), 'Replace the impeller of the raw water pump every 500 hours.', 'Loosen the im-\npeller cover of the water pump.', page(4)]))
    const found = await ask('findInDocument', { documentId, search: 'PUMP impeller' })
    expect(found).toMatchObject({ shown: 'All 2 pages with all of these words.', total: 2, notSearched: 0 })
    expect(found.matches.map((m: any) => m.page)).toEqual([2, 3])
    expect(found.matches[0].text).toContain('impeller of the raw water pump')
    expect(await ask('findInDocument', { documentId, search: 'pump gremlin' })).toMatchObject({
      total: 0, shown: 'No page that could be read has all of these words.', words: [{ word: 'pump', total: 2 }, { word: 'gremlin', total: 0 }]
    })
    expect(await ask('findInDocument', { documentId, search: 'pump', limit: 1 })).toMatchObject({ total: 2, shown: 'The first 1 of 2 pages with all of these words. For the next ones, ask from page 3.' })
    expect((await ask('findInDocument', { documentId, search: 'pump', from: 3 })).matches.map((m: any) => m.page)).toEqual([3])
    expect((await refusal(ask('findInDocument', { documentId, search: ' ' }))).fields).toHaveProperty('search')
  })

  it('never passes a scan off as a page without the words', async () => {
    const mixed = await store(await pdfOf([page(1), null, null, page(4), '7']))
    const read = await ask('readDocument', { documentId: mixed })
    expect(read.pages.map((p: any) => p.problem)).toEqual([undefined, 'noText', 'noText', undefined, 'noText'])
    expect(read.shown).toMatch(/^All of it, 5 pages\. Pages 2, 3, 5 have no text, or hardly any.*probably scanned/)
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
  })

  it('stops at its time, keeps what was read, and goes on from there', async () => {
    const [path, size] = file(await pdfOf(Array.from({ length: 1500 }, (_, i) => page(i + 1))))
    const reader = new PdfReader({ milliseconds: 250 })
    const counts = [0]
    for (let i = 0; i < 100 && counts.at(-1)! < 1500; i++) {
      const known = await reader.read('long', path, size, all).then((text) => text.pages.size, () => counts.at(-1)!)
      expect(known).toBeGreaterThanOrEqual(counts.at(-1)!)
      counts.push(known)
    }
    expect(counts.at(-1)).toBe(1500)
  })

  it('takes one file at a time, turns the rest away when too many wait, and stops at once', async () => {
    const reader = new PdfReader({ waiting: 1 })
    const [path, size] = file(await pdfOf([page(1)]))
    const answers = await Promise.allSettled([1, 2, 3, 4].map((n) => reader.read(`copy ${n}`, path, size, all)))
    expect(answers.map((a) => a.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected'])
    expect((answers[3] as PromiseRejectedResult).reason.code).toBe('documentReaderBusy')
    const last = reader.read('another', path, size, all)
    reader.stop()
    expect((await refusal(last)).code).toBe('documentReaderBusy')
    await expect(new PdfReader({ fileBytes: 10 }).read('large', path, size, all)).rejects.toMatchObject({ code: 'documentUnreadable' })
  })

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
    expect(rangesText([1, 2, 3, 7, 9, 10])).toBe('1 to 3, 7, 9, 10')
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
    const documentId = await store(await pdfOf([page(1), 'Replace the impeller every 500 hours.']))
    const { matches } = await agent.call('find_in_document', { documentId, search: 'impeller' })
    expect(matches).toEqual([{ page: 2, text: 'Replace the impeller every 500 hours.' }])
    expect((await agent.call('read_document', { documentId, from: 2 })).pages).toEqual([{ page: 2, text: 'Replace the impeller every 500 hours.' }])
  })
})
