import { type UseQueryResult, useQuery } from '@tanstack/react-query'

/** The part of the app that formats Markdown. Loaded on first use, and as a query so that a failure offers to try again. */
export const useMarkdown = (): UseQueryResult<typeof import('./MarkdownText'), Error> =>
  useQuery({ queryKey: ['code', 'markdown'], queryFn: () => import('./MarkdownText'), staleTime: Infinity })
