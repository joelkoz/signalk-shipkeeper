// Sort, saved filters and the default filter (D59 to D61). Each Signal K
// account keeps its own on the server. Without an account they stay in this
// browser.
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from '../../api/client'
import { ApiError, ConnectionError } from '../../api/errors'
import { useCanRead } from '../../api/queries'
import { toast } from '../../components/toast'
import { confirmIdentity, useSession } from '../../session/session'
import type { Criteria } from './criteria'

export type WorkSort = 'priority' | 'due' | 'severity'
/** A named set of filters. Filters from a dashboard or a link take precedence. */
export interface SavedFilter {
  /** Unique among this account's filters. */
  id: string
  name: string
  /** The filters, and the search text if that was saved too. The sort is kept apart. */
  criteria: Criteria
}
/** One set for each account, or for each browser and server without one. They never grant access or change shared work. */
export interface Preferences {
  /** The last sort chosen, whatever the filters. */
  sort: WorkSort
  savedFilters: SavedFilter[]
  /** The filter Tasks opens with. Cleared when that filter is deleted. */
  defaultFilterId: string | null
}
export const DEFAULTS: Preferences = { sort: 'priority', savedFilters: [], defaultFilterId: null }

const URL = '/signalk/v1/applicationData/user/signalk-shipkeeper/1.0.0'
const LOCAL_KEY = 'shipkeeper:work-preferences'

/** Reads stored preferences, dropping anything unusable. */
export function parsePreferences(value: unknown): Preferences {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof Preferences, unknown>>
  const savedFilters = (Array.isArray(v.savedFilters) ? v.savedFilters : []).filter(
    (f): f is SavedFilter =>
      typeof f === 'object' && f !== null && typeof f.id === 'string' && typeof f.name === 'string' && typeof f.criteria === 'object' && f.criteria !== null
  )
  return {
    sort: v.sort === 'due' || v.sort === 'severity' ? v.sort : 'priority',
    savedFilters,
    defaultFilterId: savedFilters.some((f) => f.id === v.defaultFilterId) ? (v.defaultFilterId as string) : null
  }
}

const isAccount = (identity: string) => identity.startsWith('user:')
async function read(identity: string): Promise<Preferences> {
  if (!isAccount(identity)) {
    try {
      return parsePreferences(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}'))
    } catch {
      return DEFAULTS
    }
  }
  const { status, body } = await request(URL)
  if (status !== 200) throw new ConnectionError(`HTTP ${status}`)
  // The cookie decides whose settings came back, so make sure it is still this account.
  if ((await confirmIdentity()) !== identity) throw new ConnectionError('The account changed')
  return parsePreferences(body)
}
async function write(identity: string, value: Preferences) {
  if (!isAccount(identity)) return localStorage.setItem(LOCAL_KEY, JSON.stringify(value))
  if ((await confirmIdentity()) !== identity) throw new ApiError(409, { code: 'accountChanged', message: 'A different account is signed in now.' })
  const { status } = await request(URL, { method: 'POST', body: value })
  if (status === 401 || status === 403) throw new ApiError(status, { code: 'forbidden', message: 'This account cannot store settings on the server.' })
  if (status !== 200) throw new ConnectionError(`HTTP ${status}`)
}

type Change = (current: Preferences) => Preferences
const keyFor = (identity: string | null) => ['preferences', identity]

/** Changes on their way to the server, by account. They are saved one at a time, so an earlier one never lands last. */
const queues = new Map<string, { waiting: Change[]; tail: Promise<unknown> }>()
const queueFor = (identity: string) => {
  if (!queues.has(identity)) queues.set(identity, { waiting: [], tail: Promise.resolve() })
  return queues.get(identity)!
}
const withWaiting = (identity: string, stored: Preferences) => queueFor(identity).waiting.reduce((p, change) => change(p), stored)

/** Shows a change at once and saves it after any before it. Rejects if it could not be saved. */
export function savePreference(client: QueryClient, identity: string, change: Change): Promise<void> {
  const queue = queueFor(identity)
  queue.waiting.push(change)
  client.setQueryData<Preferences>(keyFor(identity), (shown) => change(shown ?? DEFAULTS))
  const saved = queue.tail.then(async () => {
    try {
      // Start from what is stored, so a change made on another device is kept.
      const next = change(await read(identity))
      await write(identity, next)
      queue.waiting.shift()
      client.setQueryData(keyFor(identity), withWaiting(identity, next))
    } catch (error) {
      queue.waiting.shift()
      throw error
    }
  })
  queue.tail = saved.catch(() => {})
  return saved
}

export interface PreferencesState {
  /** The defaults until loaded. */
  value: Preferences
  /** Settled, whether or not it could be read. Wait for this before applying a default filter. */
  ready: boolean
  /** Reading failed, so nothing is known about what the account holds. */
  failed: boolean
  /** Applies a change now and saves it. Says so if it could not be saved. */
  update(change: Change): Promise<boolean>
}
export function usePreferences(): PreferencesState {
  const client = useQueryClient()
  const { identity } = useSession()
  const canRead = useCanRead()
  const query = useQuery({
    queryKey: keyFor(identity),
    queryFn: async () => withWaiting(identity!, await read(identity!)),
    enabled: identity !== null && canRead,
    staleTime: 60_000
  })
  return {
    value: query.data ?? DEFAULTS,
    ready: query.data !== undefined || query.isError,
    failed: query.data === undefined && query.isError,
    async update(change) {
      try {
        await savePreference(client, identity!, change)
        return true
      } catch (error) {
        toast.failure('This choice was not saved. It applies for now.', error)
        return false
      }
    }
  }
}
