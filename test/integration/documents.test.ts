import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { type TestServer, type User, startServer } from './server.js'
import { jpegOf, pixelsOf, scene } from '../unit/image-files.js'

let server: TestServer
beforeAll(async () => {
  server = await startServer()
})
afterAll(() => server?.dispose())

const url = (id: string, query: Record<string, string> = {}) =>
  `${server.origin}${PLUGIN_BASE}/documents/${id}/content?${new URLSearchParams(query)}`
const send = (id: string, content: Uint8Array<ArrayBuffer>, as: User = 'writer', more: Record<string, string> = {}, type = 'application/octet-stream') =>
  fetch(url(id, { title: 'Manual', type: 'manual', originalFilename: 'manual é.pdf', mediaType: 'application/pdf', ...more }), {
    method: 'POST',
    headers: { authorization: `Bearer ${server.token(as)}`, 'content-type': type },
    body: content
  })
const fetchFile = (id: string, as: User = 'reader') => fetch(url(id), { headers: { authorization: `Bearer ${server.token(as)}` } })

it('stores and returns the exact bytes, before and after a restart', async () => {
  const id = randomUUID()
  const content = new Uint8Array(3_000_000).map((_, i) => (i * 31) % 256)
  const stored = await send(id, content)
  expect(stored.status).toBe(200)
  expect(await stored.json()).toMatchObject({ byteLength: content.length, sourceKind: 'upload', revision: 1 })
  expect((await send(id, content)).status).toBe(200)
  await server.stop()
  await server.start()
  const back = await fetchFile(id)
  expect(Buffer.from(await back.arrayBuffer()).equals(Buffer.from(content))).toBe(true)
  expect(back.headers.get('content-disposition')).toBe(`inline; filename="manual _.pdf"; filename*=UTF-8''manual%20%C3%A9.pdf`)
})

it('serves a file that could carry scripts as a sandboxed download', async () => {
  const id = randomUUID()
  await send(id, new TextEncoder().encode('<script>1</script>'), 'writer', { mediaType: 'text/html', originalFilename: 'x.html' })
  const { headers } = await fetchFile(id)
  expect(headers.get('content-disposition')).toMatch(/^attachment/)
  expect(headers.get('content-security-policy')).toContain('sandbox')
  expect(headers.get('x-content-type-options')).toBe('nosniff')
})

it.each([
  ['application/pdf', 'manual.pdf', true],
  ['application/pdf', 'page.html', true],
  // The name says nothing, because a page could be called that.
  ['text/html', 'manual.pdf', false],
  ['image/svg+xml', 'manual.pdf', false],
  ['application/octet-stream', 'manual.pdf', false],
  ['Application/PDF', 'manual.pdf', false],
  ['application/x-pdf', 'manual.pdf', false]
])('sends %s named %s as a PDF: %s', async (mediaType, originalFilename, asPdf) => {
  const id = randomUUID()
  expect((await send(id, new TextEncoder().encode('<script>1</script>'), 'writer', { mediaType, originalFilename })).status).toBe(200)
  const { headers } = await fetchFile(id)
  expect(headers.get('content-type')).toBe(/^text/.test(mediaType) ? `${mediaType}; charset=utf-8` : mediaType)
  expect(headers.get('content-disposition')).toMatch(asPdf ? /^inline/ : /^attachment/)
  expect(headers.get('x-content-type-options')).toBe('nosniff')
  // Without it, a browser shows the PDF in a frame. With it, nothing else gets to run.
  expect(headers.get('content-security-policy')?.includes('sandbox') ?? false).toBe(!asPdf)
  expect(headers.get('x-frame-options')).toBeNull()
})

it('D98: takes who a document is from with the upload and as a resource, and keeps it when a client leaves it out', async () => {
  const [yard, id] = [randomUUID(), randomUUID()]
  const resource = (type: string, key: string) => `${server.origin}${RESOURCE_BASE}/${type}/${key}`
  const headers = { authorization: `Bearer ${server.token('writer')}`, 'content-type': 'application/json' }
  const put = (type: string, key: string, record: object) => fetch(resource(type, key), { method: 'PUT', headers, body: JSON.stringify(record) })
  const read = async () => (await fetch(resource('shipkeeperDocuments', id), { headers })).json()
  expect((await put('shipkeeperParties', yard, { revision: 0, kind: 'organization', displayName: 'Example Yard' })).status).toBe(200)
  const content = new TextEncoder().encode('Bill')
  expect((await send(id, content, 'writer', { partyId: randomUUID() })).status).toBe(400)
  expect((await send(id, content, 'writer', { partyId: yard })).status).toBe(200)
  expect(await read()).toMatchObject({ partyId: yard, revision: 1 })
  // As a client from before this field would edit it.
  expect((await put('shipkeeperDocuments', id, { revision: 1, title: 'Bill 7', type: 'invoice' })).status).toBe(200)
  expect(await read()).toMatchObject({ title: 'Bill 7', partyId: yard })
  expect((await put('shipkeeperDocuments', id, { revision: 2, partyId: null })).status).toBe(200)
  expect(await read()).toMatchObject({ title: 'Bill 7', partyId: null })
})

it('refuses a read-only upload, a wrong content type and an anonymous download', async () => {
  const id = randomUUID()
  const content = new TextEncoder().encode('x')
  expect([401, 403]).toContain((await send(id, content, 'reader')).status)
  expect((await send(id, content, 'writer', {}, 'text/plain')).status).toBe(400)
  expect((await fetchFile(id)).status).toBe(404)
  expect((await fetch(url(id))).status).toBe(401)
})

it('lets a read-only user export, and reports a bad request as JSON', async () => {
  const post = (body: unknown) =>
    fetch(`${server.origin}${PLUGIN_BASE}/history/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.token('reader')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ export: body })
    })
  const pdf = await post({ format: 'pdf', scope: 'all' })
  expect(pdf.headers.get('content-type')).toBe('application/pdf')
  expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
  const refused = await post({ format: 'pdf', scope: 'selected', taskIds: [] })
  expect([refused.status, ((await refused.json()) as { code: string }).code]).toEqual([400, 'invalidInput'])
})

it('names the encoding of text files, so accents survive', async () => {
  const id = randomUUID()
  await send(id, new TextEncoder().encode('Größe'), 'writer', { mediaType: 'text/plain', originalFilename: 'n.txt' })
  const back = await fetchFile(id)
  expect(back.headers.get('content-type')).toBe('text/plain; charset=utf-8')
  expect(await back.text()).toBe('Größe')
})

it('D110: takes notes and links as a resource, and keeps them when a client leaves them out', async () => {
  const [system, location, id] = [randomUUID(), randomUUID(), randomUUID()]
  const headers = { authorization: `Bearer ${server.token('writer')}`, 'content-type': 'application/json' }
  const at = (type: string, key: string) => `${server.origin}${RESOURCE_BASE}/shipkeeper${type}/${key}`
  const put = async (type: string, key: string, record: object) => (await fetch(at(type, key), { method: 'PUT', headers, body: JSON.stringify(record) })).status
  const read = async () => (await fetch(at('Components', id), { headers })).json()
  expect([await put('Systems', system, { name: 'Electrical' }), await put('Locations', location, { name: 'Salon' })]).toEqual([200, 200])
  const links = [{ kind: 'signalkPath', target: 'electrical.batteries.house.voltage', label: 'Voltage' }, { kind: 'signalkResource', target: 'no-such-type/7' }]
  const unit = { displayName: 'House bank', locationId: location, systemIds: [system], notes: 'Never equalize', links }
  expect(await put('Components', id, { ...unit, links: [{ kind: 'url', target: 'x' }] })).not.toBe(200)
  expect(await put('Components', id, unit)).toBe(200)
  const stored = { notes: 'Never equalize', links: [links[0], { ...links[1], label: null }] }
  expect(await read()).toMatchObject({ ...stored, revision: 1 })
  // As a client from before these fields would edit it.
  expect(await put('Components', id, { revision: 1, displayName: 'House batteries', locationId: location, systemIds: [system], serialNumber: null })).toBe(200)
  expect(await read()).toMatchObject({ displayName: 'House batteries', ...stored })
  expect(await put('Components', id, { revision: 2, notes: null, links: [] })).toBe(200)
  expect(await read()).toMatchObject({ notes: null, links: [] })
})

it('shows a picture to a read-only user, and says why another file has none (D109)', async () => {
  const [photo, note] = [randomUUID(), randomUUID()]
  await send(photo, new Uint8Array(await jpegOf(scene(2000, 1000))), 'writer', { mediaType: 'image/jpeg', originalFilename: 'pump.jpeg' })
  await send(note, new TextEncoder().encode('No picture'), 'writer', { mediaType: 'text/plain', originalFilename: 'n.txt' })
  const show = (id: string, query = '', as: 'reader' | null = 'reader') =>
    fetch(`${server.origin}${PLUGIN_BASE}/documents/${id}/picture${query}`, { headers: as ? { authorization: `Bearer ${server.token(as)}` } : {} })
  const whole = await show(photo)
  expect([whole.status, whole.headers.get('content-type'), whole.headers.get('content-disposition')]).toEqual([200, 'image/jpeg', expect.stringContaining('filename="pump.jpg"')])
  expect(await pixelsOf(Buffer.from(await whole.arrayBuffer()))).toMatchObject({ width: 1568, height: 784 })
  expect(await pixelsOf(Buffer.from(await (await show(photo, '?left=25&right=50.5&bottom=10')).arrayBuffer()))).toMatchObject({ width: 510, height: 100 })
  const refused = await show(photo, '?left=60&right=40')
  expect([refused.status, ((await refused.json()) as { fields: object }).fields]).toEqual([400, { right: 'Must be more than left' }])
  const none = await show(note)
  expect([none.status, ((await none.json()) as { code: string }).code]).toEqual([409, 'documentHasNoPicture'])
  expect((await show(photo, '', null)).status).toBe(401)
})
