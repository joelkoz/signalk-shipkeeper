import { useRecords } from '../../api/queries'
import type { Collection } from '../../api/types'
import { ErrorState } from '../../components/states'

/** What names and readings are looked up from. */
export const NAMES = ['shipkeeperComponents', 'shipkeeperSystems', 'shipkeeperLocations', 'shipkeeperParties', 'shipkeeperMeters'] as const satisfies readonly Collection[]

/** The first of these collections that could not be loaded at all. The list must not change between renders. */
export function useLoadProblem(types: readonly Collection[]): { error: Error; retry(): void } | null {
  const queries = types.map((type) => useRecords(type as 'shipkeeperTasks'))
  const failed = queries.filter((q) => q.error !== null && q.data === undefined)
  return failed.length ? { error: failed[0]!.error!, retry: () => failed.forEach((q) => void q.refetch()) } : null
}
/** Says so when supporting records fail to load, instead of leaving gaps unexplained. */
export function LoadProblem({ types, what }: { types: readonly Collection[]; what: string }) {
  const problem = useLoadProblem(types)
  return problem && <ErrorState {...problem} what={what} />
}
