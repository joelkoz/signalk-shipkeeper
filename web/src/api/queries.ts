// Reading data in components. Keys share one shape, so a change notice knows
// what to refresh:
//   ['op', operationId, args]   anything derived
//   ['op', operationId, args, 'growing']  a list read so far, a block at a time (growing.ts)
//   ['records', type, query]    a whole collection
//   ['record', type, id]        one record
//   ['file', documentId, digest]  the text of an uploaded document. That of a memo changes, and its digest with it
//   ['file', documentId, type]  an uploaded image, which never changes
//   ['file', documentId, 'start']  how a plain text file begins, which never changes
//   ['file', documentId, 'served']  whether the server sends it right now, asked each time it is opened
//   ['current', meterId, path, offset, opening]  what Signal K shows for a meter, once for each form
//   ['code', name]              a part of the app that loads on first use
import { type Query, type QueryClient, type UseQueryOptions, type UseQueryResult, keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'
import { TEXT_START_BYTES, textStart } from '../lib/files'
import { useStore } from '../lib/store'
import { type Changes, live } from '../session/live'
import { useSession } from '../session/session'
import { call, listRecords, readRecord } from './client'
import { ApiError } from './errors'
import { checkPdf, readFile, readStart, readText } from './files'
import type { Args, Collection, QueryFor, ReadId, Records, Result } from './types'

type Extra<T> = Pick<UseQueryOptions<T, Error>, 'enabled'> & {
  /** Keep showing the previous page or filter while the next one loads. */
  keepPrevious?: boolean
}
const settings = <T>(extra: Extra<T>, canRead: boolean) => ({
  enabled: canRead && extra.enabled !== false,
  placeholderData: extra.keepPrevious ? (keepPreviousData as never) : undefined
})

/** Someone may read, and reading has begun. */
export function useCanRead(): boolean {
  const { canRead } = useSession()
  return useStore(live().begun) && canRead
}

/** The result of a read operation, kept fresh. */
export function useOperation<K extends ReadId>(id: K, args: Args<K>, extra: Extra<Result<K>> = {}): UseQueryResult<Result<K>, Error> {
  const canRead = useCanRead()
  return useQuery<Result<K>, Error>({
    queryKey: ['op', id, args],
    queryFn: ({ signal }) => call(id, args, { signal }),
    ...settings(extra, canRead)
  })
}
/** The same read with each of several arguments, sharing the cache of `useOperation`. */
export function useOperations<K extends ReadId>(id: K, list: Args<K>[]): UseQueryResult<Result<K>, Error>[] {
  const canRead = useCanRead()
  return useQueries({
    queries: list.map((args) => ({
      queryKey: ['op', id, args],
      queryFn: ({ signal }: { signal: AbortSignal }) => call(id, args, { signal }),
      ...settings<Result<K>>({}, canRead)
    }))
  }) as UseQueryResult<Result<K>, Error>[]
}
/** Every record in a collection, or those that match its query. */
export function useRecords<C extends Collection>(type: C, query?: QueryFor<C>, extra: Extra<Records[C][]> = {}): UseQueryResult<Records[C][], Error> {
  const canRead = useCanRead()
  return useQuery<Records[C][], Error>({
    queryKey: ['records', type, query ?? {}],
    queryFn: ({ signal }) => listRecords(type, query, signal),
    ...settings(extra, canRead)
  })
}
/** One record. A missing one is an error with code `notFound`. Pass null for "none yet". */
export function useRecord<C extends Collection>(type: C, id: string | null | undefined): UseQueryResult<Records[C], Error> {
  const canRead = useCanRead()
  return useQuery<Records[C], Error>({
    queryKey: ['record', type, id],
    queryFn: async ({ signal }) => {
      const record = await readRecord(type, id!, signal)
      if (!record) throw new ApiError(404, { code: 'notFound', message: 'This record no longer exists.' })
      return record
    },
    ...settings({ enabled: id != null }, canRead)
  })
}
/** The text of an uploaded file. */
export function useFileText(documentId: string, digest: string | null): UseQueryResult<string, Error> {
  const canRead = useCanRead()
  return useQuery<string, Error>({
    // The text of a memo changes, and its digest with it.
    queryKey: ['file', documentId, digest],
    queryFn: ({ signal }) => readText(documentId, signal),
    staleTime: Infinity,
    ...settings({}, canRead)
  })
}
/** How an uploaded text file begins. Null if it holds no text after all. Never reads all of a large one. */
export function useFileStart(documentId: string): UseQueryResult<ReturnType<typeof textStart>, Error> {
  const canRead = useCanRead()
  return useQuery<ReturnType<typeof textStart>, Error>({
    queryKey: ['file', documentId, 'start'],
    queryFn: async ({ signal }) => {
      const { bytes, cut } = await readStart(documentId, TEXT_START_BYTES, signal)
      return textStart(bytes, cut)
    },
    staleTime: Infinity,
    ...settings({}, canRead)
  })
}
/** An uploaded file, as the type given. Pass null while it is not wanted, which also stops a download that nothing else waits for. */
export function useFile(documentId: string | null, type: string): UseQueryResult<Blob, Error> {
  const canRead = useCanRead()
  return useQuery<Blob, Error>({
    queryKey: ['file', documentId, type],
    queryFn: ({ signal }) => readFile(documentId!, type, signal),
    staleTime: Infinity,
    // Photos are large, so they are let go soon after closing.
    gcTime: 60_000,
    ...settings({ enabled: documentId !== null }, canRead)
  })
}
/** Whether an uploaded PDF can be opened. Asked again each time, because the browser then loads it by itself. */
export function useServedPdf(documentId: string): UseQueryResult<true, Error> {
  const canRead = useCanRead()
  return useQuery<true, Error>({
    queryKey: ['file', documentId, 'served'],
    queryFn: ({ signal }) => checkPdf(documentId, signal),
    staleTime: Infinity,
    gcTime: 0,
    ...settings({}, canRead)
  })
}

/**
 * Reads the matching queries again. A query still on its first load keeps that
 * request, whose answer may predate the change, so it is read once more after.
 */
async function refresh(client: QueryClient, matches: (key: readonly unknown[], loaded: boolean) => boolean): Promise<void> {
  const predicate = (query: Query) => matches(query.queryKey, query.state.data !== undefined)
  const loading = client.getQueryCache().findAll({ predicate, fetchStatus: 'fetching' }).filter((q) => q.state.data === undefined && !FIXED.includes(q.queryKey[0]))
  await Promise.all([
    client.invalidateQueries({ predicate }),
    ...loading.map(async ({ promise, queryKey }) => {
      await promise?.catch(() => {})
      await client.invalidateQueries({ queryKey, exact: true })
    })
  ])
}
/** Refreshes what a change notice affects. Derived results can depend on any record. */
export const applyChanges = (client: QueryClient, { records, notification }: Changes) =>
  refresh(client, ([kind, type, id]) => {
    if (kind === 'op') return records.size > 0 || (notification && type === 'getGenerationStatus')
    const ids = records.get(type as Collection)
    if (!ids) return false
    return kind === 'records' || (kind === 'record' && ids.has(id as string))
  })
/** What stays as it was once loaded: a file, code loaded on first use, and what Signal K showed when a form opened (D88). */
const FIXED: unknown[] = ['file', 'code', 'current']
/** Refreshes everything from the server that can have changed, as after a reconnect. */
export const refreshAll = (client: QueryClient) => refresh(client, ([kind], loaded) => !(loaded && FIXED.includes(kind)))
