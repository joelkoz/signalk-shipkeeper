import { Alert, Button, Stack } from '@mantine/core'
import type { UseQueryResult } from '@tanstack/react-query'

/** Why a decision is locked: what it rests on was shown, but could not be checked again. */
export function CheckFailed({ query }: { query: UseQueryResult<unknown, Error> }) {
  if (!query.isError || query.data === undefined) return null
  return (
    <Alert color="yellow" title="Could not check for changes" role="alert">
      <Stack gap="sm" align="flex-start">
        What you see may be out of date, so it cannot be confirmed yet. Your entries are still here.
        <Button variant="default" loading={query.isFetching} onClick={() => void query.refetch()}>
          Try again
        </Button>
      </Stack>
    </Alert>
  )
}
