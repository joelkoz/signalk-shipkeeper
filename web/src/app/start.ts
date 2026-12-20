// Connects the session, the change stream and the query cache.
import { QueryClient } from '@tanstack/react-query'
import { observeRequests } from '../api/client'
import { ApiError } from '../api/errors'
import { applyChanges, refreshAll } from '../api/queries'
import { Live, setLive } from '../session/live'
import { checkSession, session, watchSession } from '../session/session'
import { startRouter } from './router'
import { watchVesselDay } from './vessel-day'

export const client = new QueryClient({
  defaultOptions: {
    queries: {
      // Without internet the browser calls itself offline, though the boat answers.
      networkMode: 'always',
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: (failures, error) => !(error instanceof ApiError) && failures < 2,
      retryDelay: (attempt) => 500 * 2 ** attempt
    },
    mutations: { networkMode: 'always' }
  }
})

const REACH_MS = 5000

export function startApp() {
  startRouter()
  const recheck = () => void checkSession().catch(() => {})
  const live = new Live(() => `${window.location.origin.replace(/^http/, 'ws')}/signalk/v1/stream?subscribe=none`, {
    onChanges: (changes) => void applyChanges(client, changes),
    onReconnect() {
      recheck()
      void refreshAll(client)
    },
    onFailure: recheck,
    reachable: () =>
      fetch('/plugins/signalk-shipkeeper/status', { cache: 'no-store', signal: AbortSignal.timeout(REACH_MS) }).then(
        // Any answer from the server counts, even a refusal. A proxy speaking for it does not.
        ({ status }) => status !== 502 && status !== 504,
        () => false
      )
  })
  setLive(live)
  observeRequests({ answered: live.heard, unanswered: live.probe, denied: recheck })

  session.subscribe((now, before) => {
    if (!now.canRead) live.stop()
    else if (before.canRead && before.identity !== null) live.restart()
    else live.start()
    if (before.identity !== null && before.identity !== now.identity) {
      void client.cancelQueries()
      // Anything on screen stays, even while signed out, because a draft may depend on it.
      client.removeQueries({ predicate: (query) => query.getObserversCount() === 0 })
      if (now.canRead) void refreshAll(client)
    }
  })
  watchSession()
  watchVesselDay(client)
  recheck()
}
