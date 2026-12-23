// The text of stored PDFs (D104). Files come from anywhere, and a broken or huge
// one must not stall or bring down the Signal K server, so each is read in a
// thread of its own that is stopped at a limit. One is read at a time.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { ServiceError } from '../service/errors.js'
import { fileMissing } from './store.js'

export interface PdfLimits {
  /** For one request. What was read by then is kept, and the next request goes on from there. */
  milliseconds: number
  /** For one page. A page that takes longer twice is left out from then on. */
  pageMilliseconds: number
  /** How much the process may grow while a file is read. Buffers do not count toward the limits of a thread. */
  bytes: number
  /** The largest file that is read at all. */
  fileBytes: number
  /** Pages a file may have. It says so itself, and a forged number must not fill the memory. */
  pages: number
  /** Characters of one page. No real page comes near. */
  pageText: number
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
  pages: 10_000,
  pageText: 200_000,
  waiting: 4,
  kept: 8_000_000
}
const CHECK_EVERY = 100
/** Threads for one request, when limits stop them. */
const TRIES = 6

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
  /**
   * The page that was being read when a thread had to be stopped, or 0 while the
   * file was being opened. The cause can be something else that the server was
   * doing just then, so it counts only when the same thing happens again.
   */
  suspect: number | null
}
/** Why a thread ended. `limit` is too much memory, or too much time for one page. */
type End = 'done' | 'time' | 'limit' | 'failed'
type Message =
  | { kind: 'open'; pageCount: number; labels: string[] | null }
  | { kind: 'reading'; page: number }
  | { kind: 'page'; page: number; text: string | null }
  | { kind: 'done' }
  | { kind: 'refused'; reason: keyof typeof REFUSED }
  /** Not about what is in the file: it is gone, or this installation is broken. */
  | { kind: 'failed'; code: string | null; message: string }

const REFUSED = {
  password: 'This PDF is protected with a password.',
  damaged: 'This PDF is damaged, or is not a PDF at all.',
  pages: 'This PDF says that it has more pages than any real one.'
}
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
   * says which ones to read.
   */
  async read(key: string, file: string, byteLength: number, wanted: (pageCount: number) => number[]): Promise<PdfText> {
    if (byteLength > this.#limits.fileBytes) {
      throw unreadable(`This PDF is larger than the ${Math.floor(this.#limits.fileBytes / 1024 / 1024)} MB that ShipKeeper reads.`)
    }
    if (this.#waiting > this.#limits.waiting) throw busy()
    this.#waiting++
    const run = this.#turn.then(async () => {
      const deadline = Date.now() + this.#limits.milliseconds
      const missing = ({ pageCount, pages }: Entry) => wanted(pageCount).filter((page) => page >= 1 && page <= pageCount && !pages.has(page))
      let entry = this.#recall(key)
      const unfinished = () => !entry || (!entry.refused && (!entry.pageCount || missing(entry).length > 0))
      // After a limit it goes on at once, with the page that was in the way first.
      for (let tries = 0, end: End = 'limit'; unfinished() && end === 'limit' && tries < TRIES && Date.now() < deadline; tries++) {
        ;({ entry, end } = await this.#work(key, file, missing, deadline))
      }
      if (!entry) throw busy()
      if (entry.refused) throw entry.refused
      // It was not even opened in this time.
      if (!entry.pageCount) throw unreadable('This PDF takes more time or memory to open than ShipKeeper allows just now.')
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
  async #work(key: string, file: string, missing: (entry: Entry) => number[], deadline: number): Promise<{ entry: Entry; end: End }> {
    if (this.#stopped) throw stopped()
    const { bytes, pageMilliseconds, pages: maxPages, pageText: maxPageText, kept } = this.#limits
    const entry: Entry = this.#kept.get(key) ?? { pageCount: 0, labels: null, pages: new Map(), refused: null, suspect: null }
    const worker = new Worker(join(__dirname, 'pdf-worker.mjs'), {
      workerData: { file, ...libraryFolders(), maxPages, maxPageText },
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
    let failure: { code: string | null; message: string } | null = null
    let broken: unknown = null
    let length = [...entry.pages.values()].reduce((sum, text) => sum + (text?.length ?? 0), 0)
    const take = (message: Message) => {
      switch (message.kind) {
        case 'open':
          opened = true
          entry.pageCount = message.pageCount
          entry.labels = message.labels
          return worker.postMessage(missing(entry))
        case 'reading':
          current = { page: message.page, since: Date.now() }
          return
        case 'page':
          length += message.text?.length ?? 0
          // A file with more text than is ever kept would never be read to its end.
          entry.pages.set(message.page, length > kept ? null : message.text)
          current = null
          return
        case 'failed':
          failure = message
          finished = true
          return
        case 'refused':
          entry.refused = unreadable(REFUSED[message.reason])
          finished = true
          return
        case 'done':
          finished = true
      }
    }
    const before = process.memoryUsage.rss()
    const end = await new Promise<End>((resolve) => {
      const timer = setInterval(() => {
        const now = Date.now()
        if (process.memoryUsage.rss() - before > bytes) resolve('limit')
        else if (current && now - current.since > pageMilliseconds) resolve('limit')
        else if (now > deadline) resolve('time')
      }, CHECK_EVERY)
      worker.on('message', (message: Message) => {
        // This runs in the server's own thread, where an error that nobody catches ends the server.
        try {
          take(message)
        } catch (error) {
          broken = error
          resolve('failed')
        }
      })
      // Running out of its own memory ends the thread with an error, and not the server.
      worker.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ERR_WORKER_OUT_OF_MEMORY' || opened) return resolve('limit')
        broken = error
        resolve('failed')
      })
      worker.on('exit', () => {
        clearInterval(timer)
        resolve(finished ? 'done' : 'failed')
      })
    })
    await worker.terminate()
    this.#worker = null
    if (this.#stopped) throw stopped()
    // Not about the document, so nothing is remembered about it.
    const { code, message } = (failure ?? {}) as { code?: string | null; message?: string }
    if (code === 'ENOENT') throw fileMissing()
    if (message !== undefined) throw new Error(`Could not start reading a PDF: ${code ?? message}`)
    if (broken) throw broken
    if (end === 'limit') {
      const page = opened ? ((current as { page: number } | null)?.page ?? null) : 0
      if (page !== null && page === entry.suspect) {
        if (page === 0) entry.refused = unreadable('This PDF takes more time or memory to open than ShipKeeper allows.')
        else entry.pages.set(page, null)
        entry.suspect = null
      } else entry.suspect = page
    }
    this.#kept.set(key, entry)
    this.#forgetOldest(key)
    return { entry, end }
  }
}
