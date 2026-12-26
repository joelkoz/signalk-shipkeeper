import type { GenerationRun, GenerationStatus } from '../../api/types'
import { PRIORITY } from '../../lib/words'

type Counts = Pick<GenerationRun, 'createdCount' | 'reactivatedCount' | 'raisedCount' | 'reusedCount' | 'forecastCount' | 'skippedCount' | 'failedCount'>

/** While Run now, or turning automatic tasks on, is under way. Either waits up to 20 seconds for the meters (D70). */
export const READING = 'Reading the meters connected to Signal K, then checking every schedule. This can take up to 20 seconds.'
/** After a run that went on without some meters. While automatic tasks are off, only those that the run is still waiting for check their schedules (D124). */
export const pendingText = (automatic: boolean) =>
  `Some meters have not been read yet, so their last known readings were used, if any. ${automatic ? 'Their schedules are checked again if a new reading arrives.' : 'If one is still being read, its schedules are checked when it answers. For any other, choose Run now again once it has a reading.'}`

/** What a run would change in the task list, as the start of a sentence. */
export function dueText({ createdCount: made, reactivatedCount: back, raisedCount: raised }: Pick<Counts, 'createdCount' | 'reactivatedCount' | 'raisedCount'>): string {
  const tasks = (n: number, one: string, more: string) => `${n} ${n === 1 ? `task ${one}` : `tasks ${more}`}`
  const parts = [
    made > 0 && `${tasks(made, 'is', 'are')} created now`, back > 0 && `${tasks(back, 'comes', 'come')} back to the task list`,
    raised > 0 && `${tasks(raised, 'is', 'are')} raised to ${PRIORITY.high}`
  ].filter(Boolean)
  return [parts.slice(0, -1).join(', '), ...parts.slice(-1)].filter(Boolean).join(' and ') || 'No tasks are due now'
}

/** What happens next after a failure, such as "Retry 2 of 3 at 12:35 AM." Null when that is only the next check (D73). */
export function nextText({ settings, retry }: Pick<GenerationStatus, 'settings' | 'retry'>, at: (instant: string) => string): string | null {
  // Nothing comes by itself then (D124).
  if (!settings.enabled) return 'Automatic tasks are off, so nothing is checked again until someone chooses Run now or turns them on.'
  if (!retry) return null
  if (retry.nextRetryAt === null || retry.nextAttempt === null) return 'Automatic retries are used up.'
  return `Retry ${retry.nextAttempt} of 3 at ${at(retry.nextRetryAt)}.`
}

export function triggerText({ trigger, attempt }: Pick<GenerationRun, 'trigger' | 'attempt'>): string {
  if (trigger === 'retry') return `Automatic retry ${attempt} of 3`
  return {
    enable: 'Automatic tasks turned on', startup: 'Signal K server started', nightly: 'Nightly check', manual: 'Run now',
    meter: 'New meter reading', change: 'Records changed'
  }[trigger]
}
export function outcomeText(run: Pick<GenerationRun, 'outcome'> & Counts): string {
  if (run.outcome === 'running') return 'Running'
  if (run.outcome === 'failed') return 'Failed'
  if (run.outcome === 'partial') return 'Partly failed'
  return run.createdCount + run.reactivatedCount + run.raisedCount ? 'Succeeded' : 'Succeeded, no new tasks'
}
/** "2 created · 1 already on the list · 3 skipped". Leaves out what did not happen. */
export function countsText(c: Counts): string {
  const parts: [number, string][] = [
    [c.createdCount, 'created'], [c.reactivatedCount, 'brought back'], [c.raisedCount, `raised to ${PRIORITY.high}`], [c.reusedCount, 'already a task'], [c.forecastCount, 'not due yet'],
    [c.skippedCount, 'skipped'], [c.failedCount, 'failed']
  ]
  return parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(' · ') || 'No active schedules'
}
