// Files travel outside the JSON client: uploads report their progress, and
// exports arrive as downloads.
import { checkSession } from '../session/session'
import { readRecord, refusal, request } from './client'
import { ApiError, ConnectionError, UnverifiedError } from './errors'
import { type Intent, keyOf } from './saving'
import type { Document, ExportRequest } from './types'
import { BLOCKED, allowed } from '../lib/embedded'

const PLUGIN = '/plugins/signalk-shipkeeper'
/** A download that brings nothing for this long has failed. */
const STALLED_MS = 30_000
/** The server refuses anything larger, but only after receiving it. */
export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024

export const fileUrl = (documentId: string) => `${PLUGIN}/documents/${documentId}/content`

/** The content of an uploaded text file. */
export async function readText(documentId: string, signal?: AbortSignal): Promise<string> {
  const reply = await request(fileUrl(documentId), { signal, asText: true })
  if (reply.status !== 200) throw refusal(reply)
  return reply.body as string
}

/** Fetches without a time limit, because a large file can take a while. */
async function fetched(path: string, signal: AbortSignal | undefined, init: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal, ...init })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ConnectionError(error)
  }
  if (response.ok) return response
  if (response.status === 401 || response.status === 403) void checkSession().catch(() => {})
  throw refusal({ status: response.status, body: parsed(await response.text()) })
}

/** The whole answer, telling about each part that arrives. The browser can keep a large blob on disk, unlike bytes held by the page. */
function received(response: Response, onPart: (bytes: number) => void): Promise<Blob> {
  const parts = response.body!.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(part, out) {
        onPart(part.length)
        out.enqueue(part)
      }
    })
  )
  return new Response(parts, { headers: { 'content-type': response.headers.get('content-type') ?? '' } }).blob()
}

/** A browser opens few connections to one server, and the rest of the app needs some too. */
const MAX_AT_ONCE = 2
let busy = 0
const queue: (() => void)[] = []
/** Waits for a turn to download. Returns what ends it. */
async function turn(signal?: AbortSignal): Promise<() => void> {
  while (busy >= MAX_AT_ONCE && !signal?.aborted) {
    await new Promise<void>((resolve) => {
      const go = () => {
        signal?.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        queue.splice(queue.indexOf(go), 1)
        resolve()
      }
      queue.push(go)
      signal?.addEventListener('abort', leave, { once: true })
    })
  }
  if (signal?.aborted) queue.shift()?.()
  signal?.throwIfAborted()
  busy++
  return () => {
    busy--
    queue.shift()?.()
  }
}

/** An uploaded file, as the type given. What the file claims to be is not passed on. A document can show many photos, so they take turns. */
export async function readFile(documentId: string, type: string, signal?: AbortSignal): Promise<Blob> {
  const done = await turn(signal)
  const controller = new AbortController()
  const abort = () => controller.abort()
  let timer = setTimeout(abort, STALLED_MS)
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort)
  try {
    const file = await received(await fetched(fileUrl(documentId), controller.signal), () => {
      clearTimeout(timer)
      timer = setTimeout(abort, STALLED_MS)
    })
    return file.slice(0, file.size, type)
  } catch (error) {
    if (signal?.aborted || error instanceof ApiError || error instanceof ConnectionError) throw error
    throw new ConnectionError(error)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    done()
  }
}

/** The first bytes of an uploaded file, and whether there are more. The rest of it is not downloaded, however large it is. */
export async function readStart(documentId: string, size: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  let timer = setTimeout(abort, STALLED_MS)
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort)
  try {
    const response = await fetched(fileUrl(documentId), controller.signal)
    const reader = response.body!.getReader()
    const bytes = new Uint8Array(size)
    let length = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { bytes: bytes.subarray(0, length), cut: false }
      clearTimeout(timer)
      timer = setTimeout(abort, STALLED_MS)
      bytes.set(value.subarray(0, size - length), length)
      length += value.length
      if (length > size) return { bytes, cut: true }
    }
  } catch (error) {
    if (signal?.aborted || error instanceof ApiError || error instanceof ConnectionError) throw error
    throw new ConnectionError(error)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    // Stops the download.
    abort()
  }
}

/**
 * Whether the server sends a file as a PDF right now. Says why not, because a frame
 * would show the server's bare answer. Reads no more than the start of the file.
 */
export async function checkPdf(documentId: string, signal?: AbortSignal): Promise<true> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, STALLED_MS)
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort)
  try {
    const response = await fetched(fileUrl(documentId), controller.signal)
    if (response.headers.get('content-type') !== 'application/pdf') throw new ApiError(0, { code: 'notPdf', message: 'The server did not send a PDF.' })
    return true
  } catch (error) {
    if (signal?.aborted || error instanceof ApiError || error instanceof ConnectionError) throw error
    throw new ConnectionError(error)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    // The frame loads the file itself.
    abort()
  }
}

export interface Upload {
  /** New for each file, so sending the same file again finds the same document. */
  id: string
  file: File
  title: string
  type: string
  documentRevision?: string
  partyId?: string | null
  /** What a file made here says. It tells one try from another, because such a file has no time of its own. */
  text?: string
  /** False for a Markdown text that can be edited. */
  readOnly?: boolean
}
interface Transfer {
  /** Aborting ends the whole upload, including any later attempt after a lost connection. */
  signal: AbortSignal
  onProgress(sent: number): void
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** XMLHttpRequest, because fetch cannot say how much of a file has been sent. */
function send(upload: Upload, { signal, onProgress }: Transfer, before: Sent = 'nothing'): Promise<Document> {
  const { id, file, title, type, documentRevision, partyId, readOnly } = upload
  const query = new URLSearchParams({
    title,
    type,
    originalFilename: file.name,
    mediaType: /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : 'application/octet-stream',
    ...(documentRevision ? { documentRevision } : {}),
    ...(partyId ? { partyId } : {}),
    ...(readOnly === false ? { readOnly: 'false' } : {})
  })
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(stopped(upload, before))
    let sent: Sent = before === 'all' ? 'all' : 'part'
    const request = new XMLHttpRequest()
    const stop = () => request.abort()
    signal.addEventListener('abort', stop)
    request.onloadend = () => signal.removeEventListener('abort', stop)
    request.upload.onprogress = (event) => onProgress(event.loaded)
    request.upload.onload = () => (sent = 'all')
    request.onabort = () => resolve(stopped(upload, sent))
    request.onerror = () => reject(new ConnectionError())
    request.onload = () => {
      if (request.status === 200) return resolve(parsed(request.responseText) as Document)
      if (request.status === 401 || request.status === 403) void checkSession().catch(() => {})
      reject(refusal({ status: request.status, body: parsed(request.responseText) }))
    }
    request.open('POST', `${fileUrl(id)}?${query}`)
    request.setRequestHeader('content-type', 'application/octet-stream')
    request.send(file)
  })
}

/** How much of the file has left, as far as the browser has said. It can lag behind the server. */
type Sent = 'nothing' | 'part' | 'all'
const CHECKS = 5
/** Finds out what stopping left behind, so nothing false is said about it. Never returns normally. */
async function stopped({ id }: Upload, sent: Sent): Promise<never> {
  let seen = sent === 'nothing'
  for (let check = 0; sent !== 'nothing' && check < CHECKS; check++) {
    const found = await readRecord('shipkeeperDocuments', id).catch(() => undefined)
    if (found) throw new ApiError(0, { code: 'alreadyStored', message: 'The file had already arrived when you stopped, so it is in Documents.' })
    seen = found === null
    if (!seen) break
    // The server may still be writing it down.
    await new Promise((done) => setTimeout(done, 250))
  }
  // The server stores only complete files, so one that never left completely is not on its way.
  if (seen && sent !== 'all') throw new ApiError(0, { code: 'canceled', message: 'The upload was stopped. Nothing was added.' })
  throw new UnverifiedError('The upload was stopped. Look in Documents before adding the file again, in case it had already arrived.')
}

/** `attempt` tells an upload that was stopped from a new try with the same file. */
export function uploadIntent(upload: Upload, attempt: number, transfer: Transfer): Intent<Document> {
  const { file, ...about } = upload
  return {
    key: keyOf(['upload', attempt, about, file.name, file.size, file.lastModified]),
    send: () => send(upload, transfer),
    async settle() {
      if (transfer.signal.aborted) return stopped(upload, 'all')
      // Asking first avoids sending a large file twice.
      return (await readRecord('shipkeeperDocuments', upload.id)) ?? send(upload, transfer, 'all')
    }
  }
}

const nameIn = (disposition: string | null) => {
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition ?? '')?.[1]
  return encoded ? decodeURIComponent(encoded) : 'maintenance-log'
}

/** Fetches an export completely, then hands it to the browser to save. Returns its file name. */
export async function downloadExport(request: ExportRequest, transfer: { signal: AbortSignal; onProgress(received: number): void }): Promise<string> {
  if (!allowed('allow-downloads')) throw new ApiError(0, { code: 'blocked', message: BLOCKED['allow-downloads'] })
  const response = await fetched(`${PLUGIN}/history/export`, transfer.signal, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ export: request })
  })
  let total = 0
  let file: Blob
  try {
    file = await received(response, (bytes) => transfer.onProgress((total += bytes)))
  } catch (error) {
    if (transfer.signal.aborted) throw error
    throw new ApiError(0, { code: 'cutShort', message: 'The connection dropped before the file was complete, so it was not saved. Try again.' })
  }
  const filename = nameIn(response.headers.get('content-disposition'))
  const url = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  // Safari still reads the address for a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return filename
}
