// A list that is read a block at a time while someone scrolls through it. What
// was read is one result in the cache, so nothing in it can appear twice.
import { type UseQueryResult, keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { BLOCK, type Page, counted, readUpTo } from '../lib/blocks'
import { call } from './client'
import { useCanRead } from './queries'
import type { Args, ReadId, Result } from './types'

/** Operations that give their results in pages. */
type PagedId = { [K in ReadId]: Result<K> extends Page ? K : never }[ReadId]
type Item<K extends PagedId> = Result<K>['items'][number]
type Paging = 'page' | 'pageSize'

export interface Growing<P> {
  /** Everything read so far as one result, with the totals of every match. */
  query: UseQueryResult<P, Error>
  /** Reads the next block, or as far as `upTo`. */
  more(upTo?: number): void
  /** More is being read, and not only what is there already. */
  loading: boolean
  /** The last attempt to read did not work. What was read before is kept. */
  failed: boolean
  /** With `keepPrevious`: these are still the entries of the filter before. */
  old: boolean
}

interface Options {
  enabled?: boolean
  /** Keep showing the previous filter while the next one loads. */
  keepPrevious?: boolean
  /** The largest page of the operation, if it is not the usual 500. */
  largest?: number
  /** How many to read at first, and with each `more()`. */
  block?: number
}

/**
 * A paged operation as one list that grows. A change notice reads all of it again,
 * no further than it had come. `start` says how far to read at first, for a list
 * that is returned to.
 */
export function useGrowing<K extends PagedId>(id: K, args: Omit<Args<K>, Paging>, idOf: (item: Item<K>) => string, start: () => number | undefined, { enabled = true, keepPrevious, largest, block = BLOCK }: Options = {}): Growing<Result<K>> {
  const canRead = useCanRead()
  const client = useQueryClient()
  const queryKey = ['op', id, args, 'growing']
  const listed = JSON.stringify(queryKey)
  const [want] = useState({ listed: '', count: 0 })
  if (want.listed !== listed) Object.assign(want, { listed, count: start() ?? block })

  const query = useQuery<Result<K>, Error>({
    queryKey,
    queryFn: ({ signal }) => {
      const state = client.getQueryState<Result<K>>(queryKey)
      const read = (page: number, pageSize: number) => call(id, { ...args, page, pageSize } as unknown as Args<K>, { signal }) as Promise<Result<K> & Page>
      const loaded = state?.data as (Result<K> & Page) | undefined
      const count = Math.max(want.listed === listed ? want.count : block, loaded ? counted(loaded.items) : 0)
      return readUpTo(read, count, idOf as (item: unknown) => string, state?.isInvalidated ? undefined : loaded, largest, block)
    },
    enabled: canRead && enabled,
    placeholderData: keepPrevious ? (keepPreviousData as never) : undefined
  })
  const loaded = query.data ? counted(query.data.items) : 0
  // What is still in the cache can go less far than this list had come.
  useEffect(() => {
    const now = client.getQueryState<Page>(queryKey)
    if (canRead && enabled && now?.data && now.fetchStatus === 'idle' && counted(now.data.items) < Math.min(want.count, now.data.total)) void query.refetch()
  }, [listed, canRead, enabled])

  function more(upTo?: number) {
    const now = client.getQueryState<Page>(queryKey)
    if (!now?.data || !canRead) return
    const count = upTo ?? counted(now.data.items) + block
    // Already on its way. A refresh that goes less far starts again, so that one answer does for both.
    if (now.fetchStatus !== 'idle' && want.count >= count) return
    want.count = Math.max(want.count, count)
    void query.refetch()
  }
  return { query, more, loading: query.isFetching && want.count > loaded, failed: query.isError && !query.isFetching, old: query.isPlaceholderData }
}
