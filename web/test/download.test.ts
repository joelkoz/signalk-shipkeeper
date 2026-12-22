import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.stubGlobal('window', { addEventListener() {}, location: { hash: '' } })
vi.stubGlobal('document', { addEventListener() {}, cookie: '', visibilityState: 'visible' })
const { readFile } = await import('../src/api/files')
const { ApiError, ConnectionError } = await import('../src/api/errors')

let send: ReadableStreamDefaultController<Uint8Array>
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', async (_: string, { signal }: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({ start: (controller) => void (send = controller) })
    signal!.addEventListener('abort', () => send.error(signal!.reason))
    return new Response(body, { headers: { 'content-type': 'text/html' } })
  })
})
afterEach(() => vi.useRealTimers())

it('waits for a slow file as long as some of it keeps arriving, and gives it the type asked for', async () => {
  const file = readFile('a', 'image/png')
  for (let part = 0; part < 4; part++) {
    await vi.advanceTimersByTimeAsync(20_000)
    send.enqueue(new Uint8Array(10))
  }
  await vi.advanceTimersByTimeAsync(20_000)
  send.close()
  expect(await file).toMatchObject({ size: 40, type: 'image/png' })
})

it('gives up on a file that stops arriving', async () => {
  const file = readFile('a', 'image/png').catch((error) => error)
  await vi.advanceTimersByTimeAsync(20_000)
  send.enqueue(new Uint8Array(10))
  await vi.advanceTimersByTimeAsync(31_000)
  expect(await file).toBeInstanceOf(ConnectionError)
})

it('passes on that it was canceled, and why the server refused', async () => {
  const closing = new AbortController()
  const canceled = readFile('a', 'image/png', closing.signal).catch((error) => error)
  await vi.advanceTimersByTimeAsync(10)
  closing.abort()
  expect(await canceled).not.toBeInstanceOf(ConnectionError)
  vi.stubGlobal('fetch', async () => new Response('{"code":"fileMissing","message":"Gone."}', { status: 404 }))
  const refused = await readFile('a', 'image/png').catch((error) => error)
  expect(refused).toBeInstanceOf(ApiError)
  expect(refused.code).toBe('fileMissing')
})
