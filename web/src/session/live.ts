// One Signal K stream for the whole app. It says what changed, and whether the
// server can be reached.
import type { Collection } from '../api/types'
import { Store, useStore } from '../lib/store'
import { uuid } from '../lib/uuid'

/**
 * `lost` stops writes. `limited` means the server answers but its stream doesn't
 * get through, as behind some proxies: saving works, and data refreshes about
 * every half minute. `connecting` means there is no word yet, either at the
 * start or just after the stream broke. `stopped` is for nobody signed in.
 */
export type Connection = 'connecting' | 'open' | 'limited' | 'lost' | 'stopped'
export interface Changes {
  records: Map<Collection, Set<string>>
  notification: boolean
}
export interface LiveHandlers {
  onChanges(changes: Changes): void
  /** Anything may have changed while nobody was listening, the first time included. */
  onReconnect(): void
  /** The stream could not open. The session may be why. */
  onFailure(): void
  /** Whether the server answers ordinary requests. */
  reachable(): Promise<boolean>
}

const PREFIX = 'resources.'
const COALESCE_MS = 120
/** Reading waits for the stream this long at most. Longer, and someone would look at an empty page. After that, all of it is read twice. */
const BEGIN_MS = 1000
/** A connection that takes longer than this is stuck. */
const CONNECT_MS = 10_000
/** A live server echoes within this. */
const ECHO_MS = 5000
const PROBE_MS = 30_000
/** A stream that lasts this long has recovered, so the next failure retries quickly again. */
const STABLE_MS = 15_000
const REFRESH_GAP_MS = 5000
const LIMITED_GAP_MS = 25_000

export class Live {
  readonly connection = new Store<Connection>('connecting')
  /**
   * Reading can begin. What is read before the stream is open has to be read again, in case it changed
   * in between, and the stream is slowest when the server is busy. So reading waits for the stream, unless
   * it is slow or there is none.
   */
  readonly begun = new Store(false)
  /** When the server last answered anything, for "as of" wording. */
  heardAt: Date | null = null
  #running = false
  #socket: WebSocket | null = null
  #failures = 0
  #beginTimer: Timer
  #retryTimer: Timer
  #connectTimer: Timer
  #stableTimer: Timer
  #probeTimer: ReturnType<typeof setInterval> | undefined
  #echo: { id: string; timer: Timer; answered(): void } | null = null
  /** Questions about reachability, so a slow old answer never overrides a newer one. */
  #asked = 0
  #answered = 0
  #refreshedAt = -Infinity
  #refreshTimer: Timer
  #failureToldAt = -Infinity
  #pending: Changes | null = null
  #pendingTimer: Timer

  constructor(
    private readonly url: () => string,
    private readonly handlers: LiveHandlers
  ) {}

  start() {
    if (this.#running) return
    this.#running = true
    this.connection.set('connecting')
    this.begun.set(false)
    this.#beginTimer = setTimeout(this.#begin, BEGIN_MS)
    window.addEventListener('online', this.retry)
    document.addEventListener('visibilitychange', this.#visible)
    this.#probeTimer = setInterval(() => {
      if (document.visibilityState === 'visible') this.probe()
    }, PROBE_MS)
    this.#connect()
  }
  stop() {
    this.#running = false
    // Answers to anything asked so far are about a stream that no longer matters.
    this.#answered = this.#asked
    window.removeEventListener('online', this.retry)
    document.removeEventListener('visibilitychange', this.#visible)
    for (const timer of [this.#beginTimer, this.#retryTimer, this.#refreshTimer, this.#pendingTimer]) clearTimeout(timer)
    this.#pending = null
    clearInterval(this.#probeTimer)
    this.#drop()
    this.connection.set('stopped')
  }
  #begin = () => {
    clearTimeout(this.#beginTimer)
    this.begun.set(true)
  }
  /** Opens a new stream, for a changed account. The old one keeps its old identity. */
  restart() {
    if (!this.#running) return
    this.#failures = 0
    this.#broke()
    this.#connect()
  }
  /** Tries now instead of waiting. Replaces an attempt that is stuck. */
  retry = () => {
    if (!this.#running || this.connection.get() === 'open') return
    // Someone is waiting, so what it finds is shown at once.
    this.#refreshedAt = -Infinity
    this.#connect()
  }
  /** Checks that the server is still there. A silent stream looks open until something asks. */
  probe = () => {
    if (!this.#running) return
    if (this.connection.get() !== 'open') return void this.#askReachable()
    // An echo already under way answers the same question.
    if (!this.#echo) this.#sendEcho(() => {}, ECHO_MS)
  }
  heard = () => {
    this.heardAt = new Date()
  }
  #visible = () => {
    if (document.visibilityState !== 'visible') return
    this.retry()
    this.probe()
  }

  #connect() {
    this.#drop()
    clearTimeout(this.#retryTimer)
    const socket = new WebSocket(this.url())
    this.#socket = socket
    this.#connectTimer = setTimeout(() => this.#fail(socket), CONNECT_MS)
    socket.onopen = () => {
      if (this.#socket !== socket) return
      const paths = ['resources.shipkeeper*', 'notifications.shipkeeper.*']
      socket.send(JSON.stringify({ context: 'vessels.self', subscribe: paths.map((path) => ({ path, policy: 'instant' })) }))
      // The server works through messages in order, so its echo proves the subscription is in place.
      this.#sendEcho(() => this.#ready(), CONNECT_MS)
    }
    socket.onmessage = (event) => {
      if (this.#socket === socket) this.#receive(String(event.data))
    }
    socket.onclose = () => this.#fail(socket)
  }
  #drop() {
    const socket = this.#socket
    this.#socket = null
    clearTimeout(this.#connectTimer)
    clearTimeout(this.#stableTimer)
    clearTimeout(this.#echo?.timer)
    this.#echo = null
    socket?.close()
  }
  #ready() {
    clearTimeout(this.#connectTimer)
    this.#answered = this.#asked
    this.#stableTimer = setTimeout(() => (this.#failures = 0), STABLE_MS)
    this.connection.set('open')
    this.#refresh(REFRESH_GAP_MS)
    // After the refresh, which would read again what is on its way.
    this.#begin()
  }
  /** A stream that is gone no longer counts as open, even before it is known why. */
  #broke() {
    if (this.connection.get() === 'open') this.connection.set('connecting')
  }
  #fail(socket: WebSocket) {
    if (this.#socket !== socket) return
    this.#drop()
    if (!this.#running) return
    this.#broke()
    const now = Date.now()
    if (now - this.#failureToldAt >= LIMITED_GAP_MS) {
      this.#failureToldAt = now
      this.handlers.onFailure()
    }
    void this.#askReachable()
    const delay = Math.min(30_000, 500 * 2 ** this.#failures++)
    this.#retryTimer = setTimeout(() => this.#connect(), delay * (0.75 + Math.random() / 2))
  }

  /** The server answers a question about a request it has never seen, which makes an echo. */
  #sendEcho(answered: () => void, limit: number) {
    const socket = this.#socket
    // Sending on a socket that is still connecting throws.
    if (socket?.readyState !== WebSocket.OPEN) return
    clearTimeout(this.#echo?.timer)
    const id = uuid()
    this.#echo = { id, answered, timer: setTimeout(() => this.#fail(socket), limit) }
    socket.send(JSON.stringify({ requestId: id, query: true }))
  }

  /** A failed stream alone doesn't say whether the boat can be reached, so ask. */
  async #askReachable() {
    const question = ++this.#asked
    const reachable = await this.handlers.reachable()
    if (!this.#running || question <= this.#answered) return
    this.#answered = question
    if (reachable) this.heard()
    this.connection.set(reachable ? 'limited' : 'lost')
    if (reachable) this.#refresh(LIMITED_GAP_MS)
    this.#begin()
  }
  /** Refreshes now, or as soon as the last refresh is far enough back. A stream that flaps must not flood the server. */
  #refresh(gap: number) {
    clearTimeout(this.#refreshTimer)
    const run = () => {
      this.#refreshedAt = Date.now()
      this.handlers.onReconnect()
    }
    const wait = this.#refreshedAt + gap - Date.now()
    if (wait <= 0) run()
    else this.#refreshTimer = setTimeout(run, wait)
  }

  #receive(text: string) {
    this.heard()
    let message: { requestId?: string; updates?: { values?: { path: string }[] }[] }
    try {
      message = JSON.parse(text)
    } catch {
      return
    }
    if (this.#echo && message.requestId === this.#echo.id) {
      const { timer, answered } = this.#echo
      clearTimeout(timer)
      this.#echo = null
      answered()
    }
    // Signal K tells every new subscriber the last value of all that changed since it started. The echo
    // normally comes after that, and with it a refresh, which covers it all.
    if (this.connection.get() !== 'open') return
    for (const update of message.updates ?? []) {
      for (const { path } of update.values ?? []) {
        const changes = (this.#pending ??= this.#later())
        if (path.startsWith('notifications.shipkeeper')) changes.notification = true
        else if (path.startsWith(`${PREFIX}shipkeeper`)) {
          const [type, id] = path.slice(PREFIX.length).split('.') as [Collection, string]
          changes.records.set(type, (changes.records.get(type) ?? new Set()).add(id))
        }
      }
    }
  }
  /** One save can announce a dozen records, so they are handled together. */
  #later(): Changes {
    this.#pendingTimer = setTimeout(() => {
      const changes = this.#pending!
      this.#pending = null
      this.handlers.onChanges(changes)
    }, COALESCE_MS)
    return { records: new Map(), notification: false }
  }
}
type Timer = ReturnType<typeof setTimeout> | undefined

/** Set by the app at startup. */
let current: Live
export const setLive = (live: Live) => (current = live)
export const live = () => current
export const useConnection = () => useStore(current.connection)
export const useOffline = () => useConnection() === 'lost'

/**
 * Resolves once the server can be reached, after a pause that grows with each
 * attempt. Also when nobody is signed in any more, since no stream will open.
 */
export async function reconnected(attempt: number): Promise<void> {
  await new Promise((done) => setTimeout(done, Math.min(10_000, 400 * 2 ** attempt)))
  const usable = (state: Connection) => state === 'open' || state === 'limited' || state === 'stopped'
  if (usable(current.connection.get())) return
  await new Promise<void>((done) => {
    const stop = current.connection.subscribe((state) => {
      if (!usable(state)) return
      stop()
      done()
    })
  })
}
