// The one way to save anything. It sends a change once, finds out what happened
// if the answer is lost, and asks before saving under a different account.
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { refreshAll } from '../api/queries'
import { ApiError, UnverifiedError, outcomeOf } from '../api/errors'
import { type Intent, type Matches, type SaveStatus, accountName, operationIntent, perform, recordIntent, retryProblem } from '../api/saving'
import type { Args, Collection, RecordInput, Result, WriteId } from '../api/types'
import { currentPath } from '../app/router'
import { forget } from '../lib/last-viewed'
import { live, reconnected } from '../session/live'
import { confirmIdentity, session, useSession } from '../session/session'
import { useConfirm } from './confirm'
import { type HeldSave, useSaveInDialog } from './FormDialog'
import { toast } from './toast'

export interface SaveOptions<R> {
  /**
   * Tells a person who has left the page or closed the dialog how it ended. Give
   * it when "saved" would not be true for every result, or says too little.
   */
  late?(result: R): void
}
export interface Save extends HeldSave {
  /**
   * Resolves to the confirmed result, so go on to the next page or close the
   * dialog. Null means stay put: either it did not work and `error` says why,
   * or the person has left and a brief message has told them how it ended.
   */
  run<R>(intent: Intent<R>, options?: SaveOptions<R>): Promise<R | null>
  operation<K extends WriteId>(id: K, args: Args<K>, options?: SaveOptions<Result<K>>): Promise<Result<K> | null>
  record<C extends Collection>(type: C, id: string, record: RecordInput<C>, matches?: Matches<C>): Promise<{ id: string } | null>
  /** `preparing` is before anything is sent, while it is confirmed who is signed in. */
  status: 'idle' | 'preparing' | SaveStatus
  busy: boolean
  error: Error | null
  /** Someone else signed in since this was opened. */
  accountChanged: boolean
  reset(): void
}

interface Job {
  stopped: boolean
  sent: boolean
  /** The server's answer is in, and only the refresh is left. */
  answered: boolean
  /** Aborted once the person has left: closed the dialog, or the form went away before there was an answer. */
  gone: AbortController
  /** The unknown outcome this try was to settle, which stands if it is called off. */
  earlier: UnverifiedError | null
}
/** How a change ended, for a person who is no longer looking at it. */
const LEFT = {
  unsaved: 'Your earlier change was not saved.',
  unknown: 'It is not clear whether your earlier change was saved.',
  saved: 'Your earlier change had already been saved.'
}

export function useSave(): Save {
  const client = useQueryClient()
  const confirm = useConfirm()
  const { identity } = useSession()
  const [status, setStatus] = useState<Save['status']>('idle')
  const [error, setError] = useState<Error | null>(null)
  const [owner, setOwner] = useState(identity)
  /** A change that was sent and never confirmed. Trying it again checks first. */
  const unsettled = useRef<{ intent: Intent<unknown>; sender: string; problem: UnverifiedError } | null>(null)
  const job = useRef<Job | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // The refresh can remove this form itself, as when its record was deleted. That is not leaving.
      if (job.current?.answered === false) job.current.gone.abort()
    }
  }, [])

  const stop = () => {
    const current = job.current
    if (!current || current.sent) return false
    current.stopped = true
    // Free at once, so the form can save again without waiting for what held this up.
    job.current = null
    setError(current.earlier)
    setStatus('idle')
    return true
  }
  const underway = () => job.current?.sent === true
  const leave = () => job.current?.gone.abort()
  useSaveInDialog({ stop, underway, leave }, status !== 'idle')

  async function run<R>(wanted: Intent<R>, { late }: SaveOptions<R> = {}): Promise<R | null> {
    if (job.current) return null
    const started = currentPath()
    const gone = new AbortController()
    if (!mounted.current) gone.abort()
    /** Decides everything that depends on the person still being here: results, navigation and questions. */
    const left = () => gone.signal.aborted || currentPath() !== started
    // The same change again, after a try whose outcome nobody knows.
    const earlier = unsettled.current?.intent.key === wanted.key ? unsettled.current : null
    const mine: Job = { stopped: false, sent: false, answered: false, gone, earlier: earlier?.problem ?? null }
    job.current = mine
    const fail = (problem: Error) => {
      setError(problem)
      const outcome = outcomeOf(problem)
      // Not knowing calls for a look, so that message waits to be closed.
      if (left()) outcome === 'unknown' ? toast.attention(LEFT.unknown, problem.message) : toast.failure(LEFT[outcome], problem)
      return null
    }
    /** Nothing was sent just now, which proves something only if nothing was sent before. */
    const unsent = (code: string, reason: string, rest = 'Nothing was sent, and your entries are still here.') =>
      fail(earlier ? new UnverifiedError(`${reason} It is still not clear whether your earlier try was saved.`) : new ApiError(0, { code, message: `${reason} ${rest}` }))
    setError(null)
    setStatus('preparing')
    try {
      if (live().connection.get() === 'lost') return unsent('offline', 'Not connected to the boat.')
      let sender = owner
      try {
        for (;;) {
          const now = await confirmIdentity()
          if (mine.stopped || left()) break
          const barred = earlier && retryProblem(earlier.intent, earlier.sender, now)
          if (barred) return fail(barred)
          if (now === sender) break
          // Asked again if the account changes while the question is open, so the answer fits who sends it.
          const agreed = await confirm(
            {
              title: 'Save under a different account?',
              body: `You started this as ${accountName(owner)}. It will be saved as ${accountName(now)}.`,
              action: `Save as ${accountName(now)}`
            },
            gone.signal
          )
          if (mine.stopped) return null
          if (!agreed && !left()) {
            setError(mine.earlier)
            return null
          }
          sender = now
        }
      } catch {
        return mine.stopped ? null : unsent('noAnswer', 'The boat did not answer.')
      }
      if (mine.stopped) return null
      if (left()) return unsent('left', 'You left before your change was sent.', 'It was not saved.')
      if (!session.get().canWrite) return unsent('forbidden', 'Your account can view but not change these records.')
      setOwner(sender)

      let trying = { intent: (earlier?.intent ?? wanted) as Intent<R>, sender: earlier?.sender ?? sender! }
      mine.sent = true
      const env = { reconnected, identity: confirmIdentity, onStatus: setStatus }
      let result: R
      try {
        result = await perform(trying.intent, env, sender!, earlier?.sender).catch((problem) => {
          if (!earlier || problem.code !== 'staleRevision') throw problem
          // That proves the earlier try was never stored. What is wanted now may rest on the newer record.
          trying = { intent: wanted, sender: sender! }
          return perform(wanted, env, sender!)
        })
      } catch (caught) {
        const problem = caught as ApiError
        if (problem instanceof UnverifiedError) unsettled.current = { ...trying, problem }
        else if (earlier) unsettled.current = null
        if (problem instanceof UnverifiedError || problem.code === 'staleRevision') void refreshAll(client)
        return fail(problem)
      }
      unsettled.current = null
      mine.answered = true
      await settled(refreshAll(client))
      if (!left()) return result
      if (late) late(result)
      else toast.success('Your earlier change was saved.')
      return null
    } finally {
      if (job.current === mine) {
        job.current = null
        setStatus('idle')
      }
    }
  }
  return {
    run,
    async operation(id, args, options) {
      const result = await run(operationIntent(id, args), options)
      if (result !== null && id === 'removeRecord') forget((args as unknown as Args<'removeRecord'>).id)
      return result
    },
    record: (type, id, record, matches) => run(recordIntent(type, id, record, matches)),
    status,
    busy: status !== 'idle',
    error,
    accountChanged: identity !== owner,
    stop,
    underway,
    leave,
    // Not knowing whether something was saved outlasts a correction to the form.
    reset: () => setError((e) => (e instanceof UnverifiedError ? e : null))
  }
}

/** Shows fresh data before moving on, without waiting long for it. */
const settled = (work: Promise<unknown>) => Promise.race([work.catch(() => {}), new Promise((done) => setTimeout(done, 2000))])
