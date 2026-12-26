// Connects the session, the change stream and the query cache.
import { QueryClient } from '@tanstack/react-query'
import { observeRequests } from '../api/client'
import { ApiError } from '../api/errors'
import { applyChanges, refreshAll } from '../api/queries'
import { type Changes, Live, setLive } from '../session/live'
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
  startData()
}

/** Everything but the router, for a page that keeps its own place (D126). `rest` ends the stream while nobody can see the page. */
export function startData(changed: (changes: Changes) => void = () => {}): { rest(resting: boolean): void } {
  let resting = false
  const recheck = () => void checkSession().catch(() => {})
  const live = new Live(() => `${window.location.origin.replace(/^http/, 'ws')}/signalk/v1/stream?subscribe=none`, {
    onChanges(changes) {
      changed(changes)
      void applyChanges(client, changes)
    },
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
    if (!now.canRead || resting) live.stop()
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
  return {
    rest(next) {
      if (next === resting) return
      resting = next
      if (resting) {
        live.stop()
        // Nothing is read either until it is back, such as when the day changes.
        live.begun.set(false)
      }
      // Reads everything again once it is open, so nothing that was missed stays on the screen.
      else if (session.get().canRead) live.start()
    }
  }
}
