// Runs unseen while a chart plotter is open, and puts the number of critical
// tasks on the button (D126). Kept apart from the panel, so that nothing large loads for it.
import { connectExtension } from 'signalk-plotterext-bus/extension'
import { call } from '../api/client'
import { ApiError } from '../api/errors'
import { CHANGED } from './topics'

const EVERY_MS = 60_000

async function start() {
  const host = await connectExtension()
  if (!host.hasCapability('buttons.decorations')) return
  let shown: number | null = null
  let asked = 0
  async function look() {
    if (document.visibilityState === 'hidden') return
    const mine = ++asked
    // Without an answer the last number stays. Someone who may not see the tasks sees no number either.
    const count = await call('listOutstandingTasks', { severity: 'critical', view: 'flat', pageSize: 1 }).then(
      (page) => page.total,
      (error) => (error instanceof ApiError && (error.status === 401 || error.status === 403) ? 0 : null)
    )
    if (count === null || count === shown || mine !== asked) return
    await host.call('buttons.decorate', { ids: ['open'], badge: count })
    shown = count
  }
  const quietly = () => void look().catch(() => {})
  if (host.hasCapability('events.publish')) await host.subscribe([CHANGED], quietly)
  document.addEventListener('visibilitychange', quietly)
  setInterval(quietly, EVERY_MS)
  quietly()
}
// Opened outside a chart plotter there is nobody to tell.
void start().catch(() => {})
