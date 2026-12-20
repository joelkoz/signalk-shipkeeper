// The owner's private working directory: the editable input beside a hidden
// folder of records the toolkit keeps. Nothing here may hold a credential.
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { packageRoot } from './server-config.mjs'
import { ToolkitError, isInside, readJson, writeJson } from './util.mjs'

export const STATE = '.shipkeeper'

/** Locks in use. Without a reference, garbage collection could close one and let another command in. */
const held = new Set()

export class Workspace {
  constructor(directory) {
    const wanted = resolve(directory)
    if (!existsSync(wanted) || !statSync(wanted).isDirectory()) throw new ToolkitError(`There is no directory ${wanted}`)
    this.root = realpathSync(wanted)
    if (isInside(realpathSync(packageRoot), this.root)) {
      throw new ToolkitError('Keep vessel data outside the ShipKeeper package. Choose a private directory of your own.')
    }
    this.state = join(this.root, STATE)
    mkdirSync(this.state, { recursive: true, mode: 0o700 })
    chmodSync(this.state, 0o700)
  }

  get inputFile() {
    return join(this.root, 'setup.json')
  }
  get decisionsFile() {
    return join(this.root, 'decisions.json')
  }
  path(...parts) {
    return join(this.state, ...parts)
  }
  read(name, fallback) {
    return readJson(this.path(name), fallback)
  }
  folders(folder) {
    const path = this.path(folder)
    return existsSync(path) ? readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []
  }
  /** The saved files in one of its folders. */
  list(folder) {
    const path = this.path(folder)
    return existsSync(path) ? readdirSync(path).filter((f) => f.endsWith('.json')) : []
  }
  write(name, value) {
    writeJson(this.path(name), value)
  }
  /** Document contents, named by their SHA-256. */
  file(digest) {
    return this.path('files', digest)
  }

  /**
   * One command at a time may write here. The operating system holds the lock
   * for the process, so it can't outlive it or be mistaken for another's.
   */
  async exclusively(work) {
    const { DatabaseSync } = await loadSqlite()
    const file = this.path('lock.sqlite')
    let lock = null
    try {
      lock = new DatabaseSync(file)
      lock.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE')
    } catch (error) {
      lock?.close()
      // SQLITE_BUSY and SQLITE_LOCKED. The higher bits only add detail.
      if ([5, 6].includes(error.errcode & 0xff)) throw new ToolkitError('Another toolkit command is using this workspace. Wait until it is finished.')
      throw new ToolkitError(`The workspace can't be locked with ${file}: ${error.message}. If no toolkit command is running, delete that file and try again.`)
    }
    held.add(lock)
    try {
      return await work()
    } finally {
      held.delete(lock)
      lock.close()
    }
  }
}

/** Node calls its SQLite module experimental. ShipKeeper itself relies on it, so the owner needn't hear that. */
async function loadSqlite() {
  const { emitWarning } = process
  process.emitWarning = (warning, ...rest) => (String(warning).includes('SQLite') ? undefined : emitWarning.call(process, warning, ...rest))
  try {
    return await import('node:sqlite')
  } finally {
    process.emitWarning = emitWarning
  }
}

export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}
