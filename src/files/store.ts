// Uploaded document bytes: private files beside the database, named by generated
// keys. A file is complete and in place before any record refers to it.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ServiceError, invalid } from '../service/errors.js'

export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024
const KEY = /^[0-9a-f-]{36}$/

export interface StoredFile {
  fileKey: string
  byteLength: number
  digest: string
}

export class FileStore {
  readonly #uploads: string
  readonly #staging: string

  constructor(dataDir: string) {
    this.#uploads = join(dataDir, 'uploads')
    this.#staging = join(dataDir, 'staging')
    // Nothing is uploading yet, so whatever is staged was interrupted.
    rmSync(this.#staging, { recursive: true, force: true })
    for (const dir of [this.#uploads, this.#staging]) mkdirSync(dir, { recursive: true, mode: 0o700 })
  }

  /** The full path of a stored file. For this process only, never for a client. */
  path(fileKey: string): string {
    if (!KEY.test(fileKey)) throw new Error('Invalid file key')
    return join(this.#uploads, fileKey)
  }
  exists = (fileKey: string): boolean => existsSync(this.path(fileKey))

  async store(source: AsyncIterable<Uint8Array>, limit = MAX_UPLOAD_BYTES): Promise<StoredFile> {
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
      await rename(staged, this.path(fileKey))
    } catch (error) {
      await rm(staged, { force: true })
      throw error
    }
    return { fileKey, byteLength, digest: hash.digest('hex') }
  }

  delete(fileKey: string) {
    rmSync(this.path(fileKey), { force: true })
  }
}

export const fileMissing = () =>
  new ServiceError(404, 'fileMissing', 'The stored file is missing from the server. Its record is still here.')
