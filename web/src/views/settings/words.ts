import type { GenerationRun } from '../../api/types'

type Counts = Pick<GenerationRun, 'createdCount' | 'reactivatedCount' | 'reusedCount' | 'forecastCount' | 'skippedCount' | 'failedCount'>

/** While Run now, or turning automatic tasks on, is under way. Either waits up to 20 seconds for the meters (D70). */
export const READING = 'Reading the meters connected to Signal K, then checking every schedule. This can take up to 20 seconds.'
/** After a run that went on without some meters. */
export const PENDING = 'Some meters have not been read yet, so their last known readings were used, if any. Their schedules are checked again if a new reading arrives.'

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
  return run.createdCount + run.reactivatedCount ? 'Succeeded' : 'Succeeded, no new tasks'
}
/** "2 created · 1 already on the list · 3 skipped". Leaves out what did not happen. */
export function countsText(c: Counts): string {
  const parts: [number, string][] = [
    [c.createdCount, 'created'], [c.reactivatedCount, 'brought back'], [c.reusedCount, 'already a task'], [c.forecastCount, 'not due yet'],
    [c.skippedCount, 'skipped'], [c.failedCount, 'failed']
  ]
  return parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(' · ') || 'No active schedules'
}
