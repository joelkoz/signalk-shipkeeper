// Stored pictures as someone can look at them (D109). As with PDFs, files come from
// anywhere, so each is unpacked in a thread of its own that is stopped at a limit.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { ServiceError } from '../service/errors.js'
import { fileMissing } from './store.js'
import { Turns, stopped } from './turns.js'

export interface ImageLimits {
  milliseconds: number
  /** The largest file that is read at all. */
  fileBytes: number
  /** The most pixels a picture may have. Phones make up to 50 million, and a large scan has as many. */
  pixels: number
  /** What unpacking takes for each pixel at its worst, measured, with some to spare. */
  bytesPerPixel: number
  /** What the thread and the decoders take by themselves. */
  baseBytes: number
  /** The longer side of what is sent. Models scale a larger picture down before they look at it. */
  edge: number
  /** The most that is sent. Some clients take no result above 1 MB, and base64 adds a third. */
  bytes: number
}
export const IMAGE_LIMITS: ImageLimits = {
  milliseconds: 20_000,
  fileBytes: 60 * 1024 * 1024,
  pixels: 50_000_000,
  bytesPerPixel: 14,
  baseBytes: 150 * 1024 * 1024,
  edge: 1568,
  bytes: 700 * 1024
}
/** How much of the free memory one picture may use for a moment. */
const SHARE_OF_FREE = 0.6
const CHECK_EVERY = 50

/**
 * The memory that this process may still take. In a container with a limit, Linux
 * counts files that it only keeps at hand as taken. It gives them up when asked.
 */
function freeMemory(): number {
  const limit = process.constrainedMemory()
  let atHand = 0
  if (limit > 0 && limit < totalmem()) {
    try {
      atHand = Number(/^inactive_file (\d+)$/m.exec(readFileSync('/sys/fs/cgroup/memory.stat', 'utf8'))?.[1] ?? 0)
    } catch {
      // An older kind of container, which does not say it there.
    }
  }
  return process.availableMemory() + atHand
}

/** A part of the upright picture, in percent from its left and top edge. */
export interface Area {
  left: number
  top: number
  right: number
  bottom: number
}
interface Size {
  width: number
  height: number
}
export interface Picture extends Size {
  jpeg: Buffer
  /** The size of the whole picture, upright, in the pixels of the file. */
  of: Size
  /** The size of the part that is shown, in the pixels of the file. */
  part: Size
}
type Message =
  | { kind: 'open'; allowed: number }
  | (Omit<Picture, 'jpeg'> & { kind: 'done'; jpeg: Uint8Array })
  | { kind: 'refused'; reason: 'damaged' | 'kind' | 'unknown' | 'pixels' | 'memory' | 'limit'; details: Partial<Size> & { kind?: string } }
  /** Not about what is in the file: it is gone, or this installation is broken. */
  | { kind: 'failed'; code: string | null; message: string }

const DOWNLOAD = 'downloadDocument (download_document over MCP) still gives the file.'
const unreadable = (message: string) => new ServiceError(409, 'documentUnreadable', `${message} ${DOWNLOAD}`)
const tooMuch = () => unreadable('This picture takes more time or memory to unpack than ShipKeeper allows.')
const refusal = (message: Extract<Message, { kind: 'refused' }>): ServiceError => {
  const { kind, width, height } = message.details
  const megapixels = Math.round(((width ?? 0) * (height ?? 0)) / 1e6)
  switch (message.reason) {
    case 'kind':
      return new ServiceError(409, 'documentHasNoPicture', `This is ${kind}, and ShipKeeper can show only JPEG, PNG and WebP pictures. ${DOWNLOAD}`)
    case 'unknown':
      return new ServiceError(409, 'documentHasNoPicture', `This is not a picture. ShipKeeper can show JPEG, PNG and WebP. readDocument (read_document over MCP) reads PDFs and text files. ${DOWNLOAD}`)
    case 'pixels':
      return unreadable(`This picture has ${width} by ${height} pixels, which is more than ShipKeeper can unpack.`)
    case 'memory':
      return unreadable(`The server has too little memory free just now to unpack ${megapixels} million pixels.`)
    case 'limit':
      return tooMuch()
    case 'damaged':
      return unreadable('This picture is damaged, or of a kind that ShipKeeper cannot unpack.')
  }
}

/** The build puts the decoders beside this file. From source they are still where npm put them. */
function libraryFolder() {
  const shipped = join(__dirname, 'jsquash')
  return existsSync(shipped) ? shipped : join(dirname(createRequire(__filename).resolve('@jsquash/jpeg/package.json')), '..')
}

export class ImageReader {
  readonly #limits: ImageLimits
  #worker: Worker | null = null
  #stopped = false

  /** `turns` is shared with whatever else needs much memory. */
  constructor(
    limits: Partial<ImageLimits> = {},
    private readonly turns = new Turns(4)
  ) {
    this.#limits = { ...IMAGE_LIMITS, ...limits }
  }

  async show(file: string, byteLength: number, area: Area): Promise<Picture> {
    if (byteLength > this.#limits.fileBytes) throw unreadable(`This file is larger than the ${Math.floor(this.#limits.fileBytes / 1024 / 1024)} MB that ShipKeeper unpacks.`)
    return this.turns.take(() => this.#work(file, area))
  }

  stop() {
    this.#stopped = true
    void this.#worker?.terminate()
  }

  async #work(file: string, area: Area): Promise<Picture> {
    if (this.#stopped) throw stopped()
    const { pixels, edge, bytes, milliseconds, baseBytes, bytesPerPixel } = this.#limits
    const worker = new Worker(join(__dirname, 'image-worker.mjs'), {
      workerData: {
        file, area, library: libraryFolder(), maxEdge: edge, maxBytes: bytes, maxPixels: pixels, baseBytes, bytesPerPixel,
        maxBytesNow: Math.max(0, freeMemory() * SHARE_OF_FREE - baseBytes)
      },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
      env: {},
      execArgv: [],
      stdout: true,
      stderr: true
    })
    this.#worker = worker
    const before = process.memoryUsage.rss()
    // WebAssembly memory does not count toward the limits of a thread.
    let allowed = baseBytes
    let timer: NodeJS.Timeout | undefined
    try {
      const answer = await new Promise<Message | 'limit' | 'ended' | Error>((resolve) => {
        const deadline = Date.now() + milliseconds
        timer = setInterval(() => {
          if (Date.now() > deadline || process.memoryUsage.rss() - before > allowed) resolve('limit')
        }, CHECK_EVERY)
        worker.on('message', (message: Message) => {
          if (message.kind === 'open') allowed = message.allowed
          else resolve(message)
        })
        worker.on('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'limit' : error))
        worker.on('exit', () => resolve('ended'))
      })
      if (this.#stopped) throw stopped()
      if (answer === 'limit') throw tooMuch()
      if (answer instanceof Error) throw answer
      if (answer === 'ended') throw new Error('The thread that shows pictures ended without an answer')
      if (answer.kind === 'refused') throw refusal(answer)
      if (answer.kind === 'failed') {
        if (answer.code === 'ENOENT') throw fileMissing()
        throw new Error(`Could not show a picture: ${answer.code ?? answer.message}`)
      }
      const { jpeg, width, height, of, part } = answer as Extract<Message, { kind: 'done' }>
      return { jpeg: Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength), width, height, of, part }
    } finally {
      clearInterval(timer)
      await worker.terminate()
      this.#worker = null
    }
  }
}
