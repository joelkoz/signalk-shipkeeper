// Small helpers shared by every command.
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, createReadStream, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, relative, isAbsolute, sep } from 'node:path'

/** A problem the owner or agent can act on, shown without a stack trace. */
export class ToolkitError extends Error {
  constructor(message, details) {
    super(message)
    this.details = details
  }
}

/** Replaces a file in one step, so an interruption leaves the old or the new one. */
export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    storeWhole(temporary, 'wx', text)
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw new ToolkitError(`${file} could not be saved, and was left as it was: ${error.message}`)
  }
}
/** Writes every byte to the disk, or throws. A full disk can otherwise store a part and say nothing. */
export function storeWhole(file, flags, text) {
  const handle = openSync(file, flags, 0o600)
  try {
    writeFileSync(handle, text)
    fsyncSync(handle)
  } finally {
    closeSync(handle)
  }
}
export const writeJson = (file, value) => writeText(file, `${JSON.stringify(value, null, 2)}\n`)

export function readJson(file, fallback) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback
    throw error.code === 'ENOENT' ? new ToolkitError(`There is no ${file}`) : error
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new ToolkitError(`${file} is not valid JSON: ${error.message}`)
  }
}

export async function digestFile(file) {
  const hash = createHash('sha256')
  let length = 0
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
    length += chunk.length
  }
  return { digest: hash.digest('hex'), length }
}

/** JSON with sorted keys, so equal values have equal text. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
export const fingerprint = (value) => createHash('sha256').update(canonical(value)).digest('hex')

/** Removes floating point noise from a converted or summed reading. */
export const tidy = (value) => Number(value.toPrecision(15))

/** Deep equality that ignores floating point noise and treats a missing member as null. */
export function same(a, b) {
  a ??= null
  b ??= null
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b || Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 1e-9
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => same(v, b[i]))
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]))
}

export function isInside(directory, file) {
  const path = relative(directory, file)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}

/** Runs work over a list, a few at a time, keeping the order of results. */
export async function eachLimit(items, limit, work) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++
        results[index] = await work(items[index], index)
      }
    })
  )
  return results
}

/** Waits for a condition, giving up at a deadline. */
export async function until(condition, { timeout, every = 100, failure }) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await condition()
    if (value) return value
    if (Date.now() > deadline) throw new ToolkitError(typeof failure === 'function' ? failure() : failure)
    await new Promise((done) => setTimeout(done, every))
  }
}

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
/** The named members that are present. */
export const pick = (object, names) => Object.fromEntries(names.filter((n) => object[n] !== undefined).map((n) => [n, object[n]]))

export function isDate(text) {
  const [y, m, d] = typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text.split('-').map(Number) : []
  return y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}
