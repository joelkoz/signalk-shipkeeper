import { Anchor } from '@mantine/core'
import { useState } from 'react'
import type { Intent } from '../../api/saving'
import { link } from '../../app/router'
import { toast } from '../../components/toast'
import { type Followed, type Follower, withFollowers } from './following'

export interface Followers {
  find(id: string): Follower | undefined
  keep(follower: Follower): void
  leave(id: string): void
  /** Saves the service, and with it the documents that go along with who did it. */
  along<R>(intent: Intent<R>, service: { documentIds: string[]; performerId: string | null }): Intent<Followed<R>>
}

/** The documents added in this form whose person nobody chose. */
export function useFollowers(): Followers {
  const [all, setAll] = useState<Follower[]>([])
  return {
    find: (id) => all.find((f) => f.id === id),
    keep: (follower) => setAll((now) => [...now, follower]),
    leave: (id) => setAll((now) => now.filter((f) => f.id !== id)),
    along: (intent, { documentIds, performerId }) => withFollowers(intent, all.filter((f) => documentIds.includes(f.id)), performerId)
  }
}

/** Names every document that still needs a look. It stays until closed, since the form is gone by then. */
export function reportMissed(missed: Follower[]) {
  if (!missed.length) return
  const [first, ...others] = missed
  toast.attention(others.length ? `Check who ${missed.length} documents are from` : `Check who ${first!.title} is from`, (
    <>
      {others.length ? 'These documents' : 'This document'} could not be changed along with who did the work.
      {missed.map((f) => (
        <Anchor key={f.id} href={link('document', { id: f.id })} inherit style={{ display: 'flex', alignItems: 'center', minHeight: 44 }}>
          Open {f.title}
        </Anchor>
      ))}
    </>
  ))
}
