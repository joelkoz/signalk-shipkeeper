// Loading, empty and failed are different things, and none of them looks like a
// count of zero.
import { Button, Skeleton, Stack, Text } from '@mantine/core'
import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError, explain } from '../api/errors'
import { useOffline } from '../session/live'
import classes from './states.module.css'
import { StandIn } from './standIn'

export function LoadingState({ label = 'Loading', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <Stack gap="xs" p="md" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={40} />
      ))}
    </Stack>
  )
}

/** There really is nothing. Offer the next step in `action`. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={classes.state}>
      <Text fw={600}>{title}</Text>
      {children && <Text c="dimmed">{children}</Text>}
      {action}
    </div>
  )
}

/** It could not be loaded, so nothing is known about it. */
export function ErrorState({ error, retry, what = 'this' }: { error: unknown; retry?: () => void; what?: string }) {
  const offline = useOffline()
  const missing = error instanceof ApiError && error.code === 'notFound'
  return (
    <div className={classes.state} role="alert">
      <Text fw={600}>{missing ? 'Not found' : `Could not load ${what}`}</Text>
      <Text c="dimmed">{offline ? 'Not connected to the boat. This loads when the connection returns.' : explain(error)}</Text>
      {retry && !missing && !offline && (
        <Button variant="default" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  )
}

/**
 * Stands in while several queries are needed before anything can be shown. Says
 * so if one of them failed, instead of loading forever.
 */
export function PendingState({ queries, what, rows }: { queries: UseQueryResult<unknown, Error>[]; what: string; rows?: number }) {
  const failed = queries.filter((q) => q.error && q.data === undefined)
  if (!failed.length) return <LoadingState label={`Loading ${what}`} rows={rows} />
  return <ErrorState error={failed[0]!.error} what={what} retry={() => failed.forEach((q) => void q.refetch())} />
}

/** Whether QueryState shows the data. What was loaded before a record was deleted is not shown any more. */
export const isShown = (query: UseQueryResult<unknown, Error>) => query.data !== undefined && !(query.error instanceof ApiError && query.error.code === 'notFound')

/** Says so if there is nothing to show because loading failed. Also for a section that is closed, which otherwise hides it. */
export function QueryProblem({ query, what }: { query: UseQueryResult<unknown, Error>; what: string }) {
  return query.error && !isShown(query) ? <ErrorState error={query.error} what={what} retry={() => void query.refetch()} /> : null
}

/**
 * Shows a query's data, or its loading or error state. Data that was already
 * loaded stays visible when a refresh fails, and the connection notice explains
 * why it may be old.
 */
export function QueryState<T>(props: {
  query: UseQueryResult<T, Error>
  /** What is loading, for the messages: "tasks", "this task". */
  what: string
  rows?: number
  /** The page's heading and its way back, for while its own cannot be shown. */
  header?: ReactNode
  children: (data: T) => ReactNode
}) {
  const { query, what, rows, header, children } = props
  if (isShown(query)) return children(query.data as T)
  return (
    <>
      <StandIn value={true}>{header}</StandIn>
      {query.error ? <QueryProblem query={query} what={what} /> : <LoadingState label={`Loading ${what}`} rows={rows} />}
    </>
  )
}
