// Uploaded document bytes: private files beside the database, named by generated
// keys. A file is complete and in place before any record refers to it.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { open, rename, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { ServiceError, invalid } from '../service/errors.js'

export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024
/** Left free for the database and the rest of the server. */
const MIN_FREE_BYTES = 2 * MAX_UPLOAD_BYTES
const PENDING = '.pending'
const KEY = /^[0-9a-f-]{36}$/

export interface StoredFile {
  fileKey: string
  byteLength: number
  digest: string
}

export class FileStore {
  readonly #uploads: string
  readonly #staging: string

  /** `isIndexed` says whether a record refers to a file. */
  constructor(dataDir: string, isIndexed: (fileKey: string) => boolean) {
    this.#uploads = join(dataDir, 'uploads')
    this.#staging = join(dataDir, 'staging')
    // Nothing is uploading yet, so whatever is staged was interrupted. A pending
    // marker means a file was moved into place and its record may not have followed.
    for (const name of existsSync(this.#staging) ? readdirSync(this.#staging) : []) {
      const key = name.slice(0, -PENDING.length)
      if (name.endsWith(PENDING) && KEY.test(key) && !isIndexed(key)) this.delete(key)
    }
    rmSync(this.#staging, { recursive: true, force: true })
    for (const dir of [this.#uploads, this.#staging]) mkdirSync(dir, { recursive: true, mode: 0o700 })
  }

  /** The full path of a stored file. For this process only, never for a client. */
  path(fileKey: string): string {
    if (!KEY.test(fileKey)) throw new Error('Invalid file key')
    return join(this.#uploads, fileKey)
  }
  exists = (fileKey: string): boolean => existsSync(this.path(fileKey))

  /** Stores a file. Call `settle` once its record is saved, or `delete` if it won't be. */
  async store(source: AsyncIterable<Uint8Array>, limit = MAX_UPLOAD_BYTES): Promise<StoredFile> {
    const { bavail, bsize } = await statfs(this.#uploads)
    if (bavail * bsize < MIN_FREE_BYTES) {
      throw new ServiceError(409, 'diskFull', 'The server is almost out of storage. Free some space before uploading.')
    }
    const fileKey = randomUUID()
    const staged = join(this.#staging, fileKey)
    const hash = createHash('sha256')
    let byteLength = 0
    try {
      const file = await open(staged, 'wx', 0o600)
      try {
        for await (const chunk of source) {
          byteLength += chunk.length
          if (byteLength > limit) {
            throw invalid('content', `The file is larger than ${Math.floor(limit / 1024 / 1024)} MB`, 'fileTooLarge')
          }
          hash.update(chunk)
          await file.writeFile(chunk)
        }
        if (byteLength === 0) throw invalid('content', 'The file is empty')
        await file.sync()
      } finally {
        await file.close()
      }
      writeFileSync(staged + PENDING, '')
      await rename(staged, this.path(fileKey))
    } catch (error) {
      await rm(staged, { force: true })
      this.settle(fileKey)
      throw error
    }
    return { fileKey, byteLength, digest: hash.digest('hex') }
  }

  settle(fileKey: string) {
    rmSync(join(this.#staging, fileKey + PENDING), { force: true })
  }

  delete(fileKey: string) {
    rmSync(this.path(fileKey), { force: true })
    this.settle(fileKey)
  }
}

export const fileMissing = () =>
  new ServiceError(404, 'fileMissing', 'The stored file is missing from the server. Its record is still here.')
