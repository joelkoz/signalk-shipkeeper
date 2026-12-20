// Saving without ever guessing the outcome (D01). Pure of React, so the rules
// can be tested alone.
import { call, putRecord, readRecord } from './client'
import { ApiError, ConnectionError, OutsideRefusal, UnverifiedError } from './errors'
import { isIdList } from '../lib/lists'
import { visible } from '../lib/shown'
import { uuid } from '../lib/uuid'
import { ROUTES } from './routes'
import type { Args, Collection, RecordInput, Records, Result, WriteId } from './types'

export { UnverifiedError }

/**
 * One intended change. `send` performs it. After a lost answer, `settle` finds
 * out what happened: it returns the confirmed result, or sends again when that
 * cannot repeat the change. Leave it out if there is no way to find out.
 */
export interface Intent<R> {
  /** Equal for the same change, so a second press reuses the request ID. */
  key: string
  send(): Promise<R>
  settle?(): Promise<R>
  /**
   * The server recognizes a repeat only from the account that sent it first, and
   * nothing can be read back. Under another account it would be a second change.
   */
  perAccount?: boolean
}

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, canonical(v)])
        )
      : value
export const keyOf = (value: unknown) => JSON.stringify(canonical(value))

/** An operation. The server remembers the request ID, so repeating it is how to ask what happened. */
export function operationIntent<K extends WriteId>(id: K, args: Args<K>): Intent<Result<K>> {
  const requestId = ROUTES[id].once ? uuid() : undefined
  const send = () => call(id, args, { requestId })
  return {
    // After an unknown outcome the record may have a newer revision, perhaps our own. It is still the same change.
    key: keyOf([id, visible(args)]),
    perAccount: true,
    send,
    ...(requestId === undefined ? {} : { settle: send })
  }
}

/** Whether a stored value shows what was sent. The server trims text and fills in what was left out. */
export function reflects(stored: unknown, sent: unknown): boolean {
  if (sent === undefined) return true
  if (sent === null || (typeof sent === 'string' && sent.trim() === '')) return stored === null || stored === undefined || stored === ''
  if (typeof sent === 'string') return typeof stored === 'string' && stored.trim() === sent.trim()
  // Lists of records have no order, and the server sorts them.
  if (isIdList(sent)) return isIdList(stored) && new Set(sent).size === new Set(stored).size && sent.every((id) => stored.includes(id))
  if (Array.isArray(sent)) return Array.isArray(stored) && stored.length === sent.length && sent.every((v, i) => reflects(stored[i], v))
  if (typeof sent === 'object') {
    if (typeof stored !== 'object' || stored === null) return Object.values(sent).every((v) => reflects(null, v))
    return Object.entries(sent).every(([k, v]) => reflects((stored as Record<string, unknown>)[k], v))
  }
  return stored === sent
}

/** Whether a stored record shows that a write took effect. */
export type Matches<C extends Collection> = (stored: Records[C]) => boolean

/**
 * A record write. It carries no request ID, so reading the record back shows
 * what happened. Give `matches` when the server stores something other than
 * what was sent, such as a threshold worked out from a reading.
 */
export function recordIntent<C extends Collection>(type: C, id: string, record: RecordInput<C>, matches?: Matches<C>): Intent<{ id: string }> {
  const { revision, ...values } = record
  const shows = matches ?? ((stored: Records[C]) => reflects(stored, values))
  /** A missing record can also mean that ShipKeeper is restarting, which this tells apart. */
  const look = async () => {
    const stored = await readRecord(type, id)
    if (!stored && revision > 0) await call('getStatus', {})
    return stored
  }
  const isTaken = (error: unknown) => error instanceof ApiError && TAKEN.has(error.code)
  return {
    key: keyOf([type, id, record]),
    async send() {
      try {
        await putRecord(type, id, record)
      } catch (error) {
        if (!isTaken(error)) throw error
        // An earlier try may have been stored without our knowing.
        const stored = await look()
        if (!stored || !shows(stored)) throw revision === 0 && stored ? earlierTry() : error
      }
      return { id }
    },
    async settle() {
      let stored = await look()
      if ((stored?.revision ?? 0) === revision) {
        try {
          await putRecord(type, id, record)
          return { id }
        } catch (error) {
          if (!isTaken(error)) throw error
          // The first request may have landed after that look.
          stored = await look()
        }
      }
      if (stored && shows(stored)) return { id }
      if (stored && revision === 0) throw earlierTry()
      // One edit later, it is someone else's. After more, ours may have been among them.
      if (stored?.revision === revision + 1) {
        throw new ApiError(409, { code: 'staleRevision', message: 'Someone else changed this while you were saving. Your edits are still here.' })
      }
      throw new UnverifiedError(
        stored
          ? 'Others changed this while you were saving, so it is not clear whether your change was saved first. Look at it before trying again.'
          : 'This record was removed while you were saving, so it is not clear whether your change was saved first.'
      )
    }
  }
}

/** Refusals that mean the record is no longer as it was read. */
const TAKEN = new Set(['staleRevision', 'alreadyExists'])
/** A new record's ID comes from this form alone, so one that exists is this form's own. */
const earlierTry = () =>
  new ApiError(409, { code: 'alreadyExists', message: 'An earlier try was saved, with the entries it had then. Find it in the list to change it.' })

export type SaveStatus = 'saving' | 'unknown' | 'checking'
export interface SaveEnvironment {
  /** Resolves once the server can be reached again. Waits longer each time. */
  reconnected(attempt: number): Promise<void>
  /** Who is signed in, confirmed with the server. */
  identity(): Promise<string>
  onStatus(status: SaveStatus): void
}

const MAX_CHECKS = 8

/** An account as a person knows it. */
export const accountName = (identity: string | null) => (identity?.startsWith('user:') ? identity.slice(5) : 'a guest')

/** Why a change with an unknown outcome must not be tried again by this account, or null if it may be. */
export function retryProblem(intent: Intent<unknown>, earlier: string, sender: string): UnverifiedError | null {
  if (!intent.perAccount || earlier === sender) return null
  const name = accountName(earlier)
  return new UnverifiedError(
    `The first try was sent as ${name} and may have been saved, so nothing was sent now. Sign in as ${name} and try again to check, or look at the record itself and in History before you enter it again.`
  )
}

/**
 * Whether an error proves that the change was not saved. A refusal of the first
 * request does, since the server rolls back whatever it refuses. Once an answer
 * was lost, only ShipKeeper's own word on this change counts: a restarting
 * plugin, a proxy or an expired session says nothing about the first request.
 */
function provesUnsaved(error: unknown, lost: boolean): boolean {
  if (!(error instanceof ApiError)) return false
  return !lost || !(error instanceof OutsideRefusal || error.status >= 500 || isDenied(error))
}
const isDenied = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403)

/**
 * Sends an intent as `sender` and returns only a result the server confirmed.
 * Otherwise it throws an ApiError, which means the change was not saved, or an
 * UnverifiedError, which means nobody knows. Nothing else gets out.
 *
 * `earlier` is who sent it before, for an intent whose outcome is still unknown.
 * It then looks first, and refuses to send what only the first account can settle.
 */
export async function perform<R>(intent: Intent<R>, env: SaveEnvironment, sender: string, earlier?: string): Promise<R> {
  const barred = earlier === undefined ? null : retryProblem(intent, earlier, sender)
  if (barred) throw barred
  let lost = earlier !== undefined && intent.settle !== undefined
  for (let checks = 0; ; ) {
    try {
      env.onStatus(lost ? 'checking' : 'saving')
      return await (lost ? intent.settle!() : intent.send())
    } catch (error) {
      if (error instanceof UnverifiedError || provesUnsaved(error, lost)) throw error
      if (!(error instanceof ApiError || error instanceof ConnectionError)) console.error(error)
      if (lost && isDenied(error)) {
        throw new UnverifiedError('This account was refused while checking, so it is not clear whether the change was saved. Sign in, then try again without changing anything.')
      }
    }
    lost = true
    if (!intent.settle) throw new UnverifiedError('The connection dropped, so this page cannot tell whether the change was saved. Check before trying again.')
    // Nothing more is sent until it is clear who would be sending it.
    for (let now: string | null = null; now === null; checks++) {
      if (checks === MAX_CHECKS) throw new UnverifiedError()
      env.onStatus('unknown')
      await env.reconnected(checks)
      now = await env.identity().catch(() => null)
      // Receipts belong to one account. Under another, a repeat would be a second change.
      if (now !== null && now !== sender) {
        throw new UnverifiedError('The connection dropped while saving, and a different account is signed in now. Check whether the change was saved before trying again.')
      }
    }
  }
}
