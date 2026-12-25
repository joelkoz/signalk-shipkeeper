// The one place that talks HTTP. Everything goes to the page's own origin and
// relies on the Signal K session cookie.
import { decodeText } from '../lib/files'
import { ApiError, ConnectionError, OutsideRefusal } from './errors'
import { ROUTES } from './routes'
import type { Args, Collection, OperationId, QueryFor, RecordInput, Records, Result } from './types'

const PLUGIN = '/plugins/signalk-shipkeeper'
const RESOURCES = '/signalk/v2/api/resources'
const TIMEOUT_MS = 30_000

let clockOffset = 0
/** The time by the server's clock, for observation times (a tablet's clock can be wrong). */
export const serverNow = () => new Date(Date.now() + clockOffset)

interface Observer {
  /** The server answered, whatever it said. */
  answered(): void
  /** No answer came, so the connection may be gone. */
  unanswered(): void
  /** The server refused for lack of a session or permission. */
  denied(): void
}
let observer: Observer = { answered() {}, unanswered() {}, denied() {} }
/** Tells the rest of the app what requests reveal about the connection and the session. */
export const observeRequests = (o: Observer) => void (observer = o)
/** A fault in the observer must never change what a request reports. */
function tell(what: keyof Observer) {
  try {
    observer[what]()
  } catch (error) {
    console.error(error)
  }
}

export interface Reply {
  status: number
  body: unknown
}
interface Init {
  method?: string
  body?: unknown
  signal?: AbortSignal
  /** Leaves a successful answer as text, for a file that may happen to look like JSON. */
  asText?: boolean
}
export async function request(path: string, init: Init = {}): Promise<Reply> {
  // AbortSignal.any would do this, but the oldest supported browsers lack it.
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, TIMEOUT_MS)
  if (init.signal?.aborted) abort()
  init.signal?.addEventListener('abort', abort)
  let response: Response
  let text: string
  try {
    response = await fetch(path, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal
    })
    text = init.asText && response.ok ? decodeText(new Uint8Array(await response.arrayBuffer())) : await response.text()
  } catch (error) {
    if (init.signal?.aborted) throw error
    tell('unanswered')
    throw new ConnectionError(error)
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', abort)
  }
  tell('answered')
  const date = Date.parse(response.headers.get('date') ?? '')
  if (!Number.isNaN(date)) clockOffset = Math.abs(date - Date.now()) < 5000 ? 0 : date - Date.now()
  if (response.status === 401 || response.status === 403) tell('denied')
  let body: unknown = text
  if (init.asText && response.ok) return { status: response.status, body }
  try {
    body = JSON.parse(text)
  } catch {
    // Signal K answers some refusals in plain text.
  }
  return { status: response.status, body }
}

const isErrorBody = (body: unknown): body is { code: string; message: string } =>
  typeof body === 'object' && body !== null && typeof (body as { code?: unknown }).code === 'string'

/** The error for an answer other than success. */
export function refusal({ status, body }: Reply): Error {
  if (isErrorBody(body)) return new ApiError(status, body)
  if (status === 401) return new OutsideRefusal(401, { code: 'notSignedIn', message: 'Sign in to Signal K to continue.' })
  if (status === 403) return new OutsideRefusal(403, { code: 'forbidden', message: 'Your account can view but not change these records.' })
  if (status === 404) return new OutsideRefusal(404, { code: 'notFound', message: 'This record no longer exists.' })
  // A proxy or a stopping server gives no word on what happened to the request.
  if (status >= 500 || status === 408) return new ConnectionError(`HTTP ${status}`)
  return new OutsideRefusal(status, { code: 'refused', message: 'The server refused this request.' })
}

function queryString(values: Record<string, unknown>) {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(name, Array.isArray(value) ? value.join(',') : String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

/** Calls an operation by its ID. Writes that need a request ID must be given one. */
export async function call<K extends OperationId>(
  id: K,
  args: Args<K>,
  options: { requestId?: string; signal?: AbortSignal } = {}
): Promise<Result<K>> {
  const { method, path } = ROUTES[id]
  const rest = { ...(args as Record<string, unknown>) }
  const filled = path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = rest[name]
    delete rest[name]
    return encodeURIComponent(String(value))
  })
  const reply =
    method === 'get'
      ? await request(PLUGIN + filled + queryString(rest), { signal: options.signal })
      : await request(PLUGIN + filled, {
          method: 'POST',
          body: options.requestId === undefined ? rest : { requestId: options.requestId, ...rest },
          signal: options.signal
        })
  if (reply.status !== 200) throw refusal(reply)
  if (typeof reply.body !== 'object') throw new ConnectionError('The answer was cut short')
  return reply.body as Result<K>
}

export async function listRecords<C extends Collection>(type: C, query?: QueryFor<C>, signal?: AbortSignal): Promise<Records[C][]> {
  const reply = await request(`${RESOURCES}/${type}${queryString(query ?? {})}`, { signal })
  if (reply.status !== 200) throw refusal(reply)
  return Object.values(reply.body as Record<string, Records[C]>)
}

/** Null means the record does not exist. */
export async function readRecord<C extends Collection>(type: C, id: string, signal?: AbortSignal): Promise<Records[C] | null> {
  const reply = await request(`${RESOURCES}/${type}/${encodeURIComponent(id)}`, { signal })
  if (reply.status === 404) return null
  if (reply.status !== 200) throw refusal(reply)
  return reply.body as Records[C]
}

/** Creates or edits one record. The resources API gives no reasons, so a refusal is looked up. */
export async function putRecord<C extends Collection>(type: C, id: string, record: RecordInput<C>): Promise<void> {
  const reply = await request(`${RESOURCES}/${type}/${encodeURIComponent(id)}`, { method: 'PUT', body: record })
  if (reply.status === 200) return
  if (reply.status === 400 || reply.status === 404) {
    const check = await call('validateRecord', { collection: type, id, record: record as Record<string, unknown> })
    if (check.error) throw new ApiError(reply.status === 404 ? 409 : 400, check.error)
    throw new ApiError(409, { code: 'refused', message: 'The server could not save this. Try again.' })
  }
  throw refusal(reply)
}
