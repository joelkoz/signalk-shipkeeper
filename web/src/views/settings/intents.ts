// Settings and runs carry no request ID, so a lost answer is settled by looking.
import { call } from '../../api/client'
import { ApiError, UnverifiedError } from '../../api/errors'
import { type Intent, keyOf } from '../../api/saving'
import type { Args, Result } from '../../api/types'

type Change = Omit<Args<'updateGenerationSettings'>, 'expectedRevision'>
export function settingsIntent(expectedRevision: number, change: Change): Intent<Result<'updateGenerationSettings'>> {
  const send = () => call('updateGenerationSettings', { expectedRevision, ...change })
  const look = async () => (await call('getGenerationStatus', {})).settings
  return {
    key: keyOf(['settings', expectedRevision, change]),
    send,
    async settle() {
      let settings = await look()
      if (settings.revision === expectedRevision) {
        try {
          return await send()
        } catch (error) {
          if (!(error instanceof ApiError && error.code === 'staleRevision')) throw error
          // The first request may have landed after that look.
          settings = await look()
        }
      }
      if (Object.entries(change).every(([k, v]) => settings[k as keyof Change] === v)) return { settings, run: null }
      // One edit later, it is someone else's. After more, ours may have been among them.
      if (settings.revision === expectedRevision + 1) {
        throw new ApiError(409, { code: 'staleRevision', message: 'Someone else changed the settings while you were saving. Check them and try again.' })
      }
      throw new UnverifiedError('Others changed the settings while you were saving, so it is not clear whether your change was saved first. Check them before trying again.')
    }
  }
}
/** Running twice creates nothing twice, so repeating it is how to get the answer. */
export function runIntent(): Intent<Result<'runGeneration'>> {
  const send = () => call('runGeneration', {})
  return { key: keyOf(['run']), send, settle: send }
}
