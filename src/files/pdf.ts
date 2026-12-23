// The text of stored PDFs (D104). Files come from anywhere, and a broken or huge
// one must not stall or bring down the Signal K server, so each is read in a
// thread of its own that is stopped at a limit. One is read at a time.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { ServiceError } from '../service/errors.js'

export interface PdfLimits {
  /** For one request. What was read by then is kept, and the next request goes on from there. */
  milliseconds: number
  /** For one page. A page that takes longer is left out from then on. */
  pageMilliseconds: number
  /** How much the process may grow while a file is read. Buffers do not count toward the limits of a thread. */
  bytes: number
  /** The largest file that is read at all. */
  fileBytes: number
  /** Requests that may wait for their turn. */
  waiting: number
  /** Text kept in memory, in characters, over all files. */
  kept: number
}
export const PDF_LIMITS: PdfLimits = {
  milliseconds: 20_000,
  pageMilliseconds: 8_000,
  bytes: 300 * 1024 * 1024,
  fileBytes: 100 * 1024 * 1024,
  waiting: 4,
  kept: 8_000_000
}
const CHECK_EVERY = 100

/** What is known of one file. A page is missing until it was read, and null when it could not be. */
export interface PdfText {
  pageCount: number
  /** The page numbers printed or meant, where they differ from the count. */
  labels: string[] | null
  pages: Map<number, string | null>
}
interface Entry extends PdfText {
  /** Set when the file as a whole cannot be read. */
  refused: ServiceError | null
}
type Message =
  | { kind: 'open'; pageCount: number; labels: string[] | null }
  | { kind: 'reading'; page: number }
  | { kind: 'page'; page: number; text: string | null }
  | { kind: 'done' }
  | { kind: 'refused'; reason: 'password' | 'damaged' }

const unreadable = (message: string) => new ServiceError(409, 'documentUnreadable', `${message} It can still be downloaded.`)
const busy = () => new ServiceError(409, 'documentReaderBusy', 'Other documents are being read. Try again in a minute.')
const stopped = () => new ServiceError(409, 'documentReaderBusy', 'ShipKeeper is stopping')

/** The build puts PDF.js beside this file. From source it is still where npm put it. */
function libraryFolders() {
  const shipped = join(__dirname, 'pdfjs')
  if (existsSync(shipped)) return { library: shipped, cMaps: join(shipped, 'cmaps') }
  const installed = dirname(createRequire(__filename).resolve('pdfjs-dist/package.json'))
  return { library: join(installed, 'legacy', 'build'), cMaps: join(installed, 'cmaps') }
}

export class PdfReader {
  readonly #kept = new Map<string, Entry>()
  readonly #limits: PdfLimits
  #turn: Promise<unknown> = Promise.resolve()
  #waiting = 0
  #worker: Worker | null = null
  #stopped = false

  constructor(limits: Partial<PdfLimits> = {}) {
    this.#limits = { ...PDF_LIMITS, ...limits }
  }

  /**
   * Reads the wanted pages that are not known yet, as far as the limits allow.
   * `key` names the content of the file. `wanted` gets the number of pages and
   * says which ones to read. It must not throw.
   */
  async read(key: string, file: string, byteLength: number, wanted: (pageCount: number) => number[]): Promise<PdfText> {
    if (byteLength > this.#limits.fileBytes) {
      throw unreadable(`This PDF is larger than the ${Math.floor(this.#limits.fileBytes / 1024 / 1024)} MB that ShipKeeper reads.`)
    }
    if (this.#waiting > this.#limits.waiting) throw busy()
    this.#waiting++
    const run = this.#turn.then(async () => {
      const missing = ({ pageCount, pages }: Entry) => wanted(pageCount).filter((page) => page >= 1 && page <= pageCount && !pages.has(page))
      let entry = this.#recall(key)
      if (!entry || (!entry.refused && missing(entry).length)) entry = await this.#work(key, file, missing)
      if (entry.refused) throw entry.refused
      return entry
    })
    this.#turn = run.catch(() => {})
    try {
      return await run
    } finally {
      this.#waiting--
    }
  }

  stop() {
    this.#stopped = true
    this.#kept.clear()
    void this.#worker?.terminate()
  }

  #recall(key: string): Entry | null {
    const entry = this.#kept.get(key)
    if (!entry) return null
    // The one used last is the last to go.
    this.#kept.delete(key)
    this.#kept.set(key, entry)
    return entry
  }
  #forgetOldest(current: string) {
    const size = (entry: Entry) => [...entry.pages.values()].reduce((sum, text) => sum + (text?.length ?? 0), 1000)
    let total = [...this.#kept.values()].reduce((sum, entry) => sum + size(entry), 0)
    for (const [key, entry] of this.#kept) {
      if (total <= this.#limits.kept) return
      if (key === current) continue
      this.#kept.delete(key)
      total -= size(entry)
    }
  }

  /** Runs one thread until it is done or has to be stopped. Whatever it read is kept. */
  async #work(key: string, file: string, missing: (entry: Entry) => number[]): Promise<Entry> {
    if (this.#stopped) throw stopped()
    const deadline = Date.now() + this.#limits.milliseconds
    const entry: Entry = this.#kept.get(key) ?? { pageCount: 0, labels: null, pages: new Map(), refused: null }
    const worker = new Worker(join(__dirname, 'pdf-worker.mjs'), {
      workerData: { file, ...libraryFolders() },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
      env: {},
      execArgv: [],
      stdout: true,
      stderr: true
    })
    this.#worker = worker
    let opened = false
    let finished = false
    let current: { page: number; since: number } | null = null
    const before = process.memoryUsage.rss()
    let broken: unknown = null
    const end = await new Promise<'done' | 'time' | 'page' | 'memory' | 'failed'>((resolve) => {
      const timer = setInterval(() => {
        const now = Date.now()
        if (process.memoryUsage.rss() - before > this.#limits.bytes) resolve('memory')
        else if (current && now - current.since > this.#limits.pageMilliseconds) resolve('page')
        else if (now > deadline) resolve('time')
      }, CHECK_EVERY)
      worker.on('message', (message: Message) => {
        if (message.kind === 'open') {
          opened = true
          entry.pageCount = message.pageCount
          entry.labels = message.labels
          worker.postMessage(missing(entry))
        } else if (message.kind === 'reading') current = { page: message.page, since: Date.now() }
        else if (message.kind === 'page') {
          entry.pages.set(message.page, message.text)
          current = null
        } else {
          finished = true
          if (message.kind === 'refused') {
            entry.refused = unreadable(message.reason === 'password' ? 'This PDF is protected with a password.' : 'This PDF is damaged, or is not a PDF at all.')
          }
        }
      })
      // Running out of its own memory ends the thread with an error, and not the server.
      worker.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') return resolve('memory')
        broken = error
        resolve('failed')
      })
      worker.on('exit', () => resolve(finished ? 'done' : 'failed'))
      worker.on('exit', () => clearInterval(timer))
    })
    await worker.terminate()
    this.#worker = null
    if (this.#stopped) throw stopped()
    // The thread did not even start, for instance. That says nothing about the document.
    if (broken) throw broken
    if (end !== 'done') {
      // A page that alone is too much would be again. The others can still be read next time.
      const stuck = current as { page: number } | null
      if (stuck && end !== 'time') entry.pages.set(stuck.page, null)
      if (!opened) entry.refused = unreadable('This PDF takes more time or memory to open than ShipKeeper allows.')
    }
    // A server that was busy just then can manage it later. Too much memory stays too much.
    if (!entry.refused || end !== 'time') this.#kept.set(key, entry)
    this.#forgetOldest(key)
    return entry
  }
}
