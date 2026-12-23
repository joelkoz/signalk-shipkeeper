// A document added while a service is being entered is stored before the service
// is. If nobody chose its person, it goes along with who did the work (D98).
import { readRecord } from '../../api/client'
import { ConnectionError } from '../../api/errors'
import { type Intent, recordIntent } from '../../api/saving'

export interface Follower {
  id: string
  title: string
  /** The person it was stored with. One that has another by now was changed by someone. */
  given: string | null
}
export interface Followed<R> {
  result: R
  /** Those that may still name someone else. */
  missed: Follower[]
}

/**
 * The same change, which then gives the followers its performer. They belong to
 * one save, so leaving the form halfway loses neither them nor the news of one
 * that failed. Nothing happens to them if the change itself is refused.
 */
export function withFollowers<R>(intent: Intent<R>, followers: Follower[], performerId: string | null): Intent<Followed<R>> {
  const then = async (result: R) => ({ result, missed: (await Promise.all(followers.map(async (f) => ((await follow(f, performerId)) ? [] : [f])))).flat() })
  const { settle } = intent
  return { ...intent, send: async () => then(await intent.send()), settle: settle && (async () => then(await settle())) }
}

/** Whether it is as it should be. Never throws, because the service is saved already. */
async function follow({ id, given }: Follower, partyId: string | null): Promise<boolean> {
  if (given === partyId) return true
  try {
    const stored = await readRecord('shipkeeperDocuments', id)
    if (!stored || stored.partyId !== given) return true
    const change = recordIntent('shipkeeperDocuments', id, { revision: stored.revision, partyId })
    await change.send().catch((error) => {
      if (!(error instanceof ConnectionError)) throw error
      return change.settle!()
    })
    return true
  } catch {
    return false
  }
}
