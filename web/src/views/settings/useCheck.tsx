// Checking the schedules by hand, and turning automatic tasks on and off. Settings and
// the warning on the dashboard share this (D36, D70, D124).
import { Stack } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { call } from '../../api/client'
import type { GenerationRun, GenerationStatus, Result } from '../../api/types'
import { currentPath } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { runIntent, settingsIntent } from './intents'
import { dueText, pendingText } from './words'

const ON = 'Automatic tasks are on.'
type Preview = Result<'previewGeneration'>

/** Briefly says how a run ended, where its result is not shown. `before` is what else the same change did. */
export function reportRun({ outcome, metersPending }: GenerationRun, automatic: boolean, before = '') {
  if (outcome === 'succeeded') toast.success([before, 'Every schedule was checked.', metersPending && pendingText(automatic)].filter(Boolean).join(' '))
  else toast.attention('Some schedules could not be checked', [before, 'Open Settings for details.'].filter(Boolean).join(' '))
}

/** What asks first, with the numbers of the run that follows. */
const ASKS = {
  switch: {
    title: 'Turn on automatic tasks?',
    action: 'Turn on',
    unread: 'Could not read the meters. Automatic tasks are still off.',
    uncounted: 'Could not count the tasks. Automatic tasks are still off.',
    left: ['Automatic tasks are still off', 'You left before you confirmed that they should be turned on.']
  },
  run: {
    title: 'Run now while automatic tasks are off?',
    action: 'Run now',
    unread: 'Could not read the meters. No tasks were created.',
    uncounted: 'Could not count the tasks. No tasks were created.',
    left: ['No tasks were created', 'You left before the check had started.']
  }
} as const

export function useCheck({ settings }: GenerationStatus, { previews }: { /** Preview is beside it. */ previews: boolean }) {
  const { enabled } = settings
  const confirm = useConfirm()
  const save = useSave()
  /** What is under way. A run, and turning automatic tasks on, wait for the meters. */
  const [doing, setDoing] = useState<'preview' | keyof typeof ASKS | null>(null)
  const [failed, setFailed] = useState<{ title: string; error: unknown } | null>(null)
  // It says that automatic tasks are off, which another device can change.
  useEffect(() => setFailed(null), [enabled])
  /** Aborted when this page goes away, even if the person is back on a new one by then. */
  const gone = useRef(new AbortController())
  useEffect(() => {
    const mine = (gone.current = new AbortController())
    return () => mine.abort()
  }, [])

  /** For what nobody has to know the end of, so trying again is harmless. */
  async function attempt<R>(title: string, work: () => Promise<R>): Promise<R | null> {
    setFailed(null)
    try {
      return await work()
    } catch (error) {
      setFailed({ title, error })
      return null
    }
  }
  const count = (title: string) => attempt(title, () => call('previewGeneration', {}))

  async function preview(): Promise<Preview | null> {
    setDoing('preview')
    const result = await count('Could not preview')
    setDoing(null)
    return result
  }
  /** Reads the meters before it counts, so that the numbers are those of the run that follows. */
  async function confirmed(what: keyof typeof ASKS): Promise<boolean> {
    const { title, action, unread, uncounted, left: [stopped, why] } = ASKS[what]
    const started = currentPath()
    const { signal } = gone.current
    const left = () => signal.aborted || currentPath() !== started
    setDoing(what)
    const read = await attempt(unread, () => call('readMeters', {}))
    const expected = read && (await count(uncounted))
    setDoing(null)
    // A question on another page would be about something they are no longer looking at.
    if (left()) toast.attention(stopped, why)
    if (!read || !expected || left()) return false
    // Nothing would be created, so there is nothing to agree to. A meter that is still being read could change that.
    if (what === 'run' && expected.createdCount + expected.reactivatedCount === 0 && !read.metersPending) return true
    const { skippedCount } = expected
    return confirm({
      title,
      body: (
        <Stack gap="sm">
          <div>
            {what === 'switch'
              ? 'Do this once you have entered the past service you know about. Every schedule is checked right away, then each night.'
              : 'Do this once you have entered the past service you know about. Otherwise you get tasks for work that was done long ago.'}
          </div>
          <div>
            <strong>{dueText(expected)}</strong>
            {skippedCount > 0 && `, and ${skippedCount} ${skippedCount === 1 ? 'schedule is' : 'schedules are'} skipped`}.{skippedCount > 0 && previews && ' Preview says why.'}
          </div>
          {what === 'run' && <div>Automatic tasks stay off, so nothing is created by itself after this run.</div>}
          {read.metersPending && (
            <div>Some meters have not been read yet, so more work may be due.{what === 'switch' && ' Its schedules are checked when the readings arrive.'}</div>
          )}
        </Stack>
      ),
      action
    }, signal)
  }
  /** Gives the run, or null if there was none or the person has left. */
  async function runNow(): Promise<GenerationRun | null> {
    if (!enabled && !(await confirmed('run'))) return null
    setDoing('run')
    const run = await save.run(runIntent(), { late: (result) => reportRun(result, enabled) })
    setDoing(null)
    return run
  }
  /** Gives the run that turning them on started. */
  async function turn(on: boolean): Promise<GenerationRun | null> {
    if (on && !(await confirmed('switch'))) return null
    if (on) setDoing('switch')
    const saved = await save.run(settingsIntent(settings.revision, { enabled: on }), on ? { late: ({ run }) => (run ? reportRun(run, true, ON) : toast.success(ON)) } : {})
    setDoing(null)
    if (saved) toast.success(on ? ON : 'Automatic tasks are off. Existing tasks stay.')
    return saved?.run ?? null
  }
  return { save, failed, preview, runNow, turn, doing, reading: doing === 'run' || doing === 'switch', busy: save.busy || doing !== null }
}
