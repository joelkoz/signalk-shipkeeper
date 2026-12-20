// Holds a record or review as it was when a form opened. What the form shows is
// then exactly what it sends, and a change made elsewhere is never taken over
// without asking.
import { Alert, Button, Stack } from '@mantine/core'
import { useEffect, useState } from 'react'
import { keyOf } from '../api/saving'
import { looksTheSame } from '../lib/shown'

export interface Opened<T> {
  value: T
  /** What is different now. Empty while nothing is. */
  changes: string[]
  /** Continues with how it is now. */
  accept(): void
}

/** `differences` names what changed, in words. `essence` picks what matters, leaving out readings that tick along. */
export function useOpened<T>(latest: T, differences: (before: T, now: T) => string[], essence: (value: T) => unknown = (v) => v): Opened<T> {
  const [value, setValue] = useState(latest)
  const newer = keyOf(essence(value)) !== keyOf(essence(latest))
  const changed = newer && !looksTheSame(essence(value), essence(latest))
  // Only a revision moved, so there is nothing to ask. What is sent still has to name it.
  useEffect(() => {
    if (newer && !changed) setValue(latest)
  }, [newer, changed])
  const found = changed ? differences(value, latest) : []
  return { value, changes: changed && !found.length ? ['Its details were changed.'] : found, accept: () => setValue(latest) }
}

/** Names what was added, removed or changed between two lists. */
export function listChanges<T>(before: readonly T[], now: readonly T[], id: (item: T) => string, name: (item: T) => string): string[] {
  const old = new Map(before.map((i) => [id(i), i]))
  const current = new Set(now.map(id))
  return [
    ...now.flatMap((i) => {
      const was = old.get(id(i))
      return !was ? [`${name(i)} was added.`] : looksTheSame(was, i) ? [] : [`${name(i)} was changed.`]
    }),
    ...before.filter((i) => !current.has(id(i))).map((i) => `${name(i)} is gone.`)
  ]
}

/**
 * For a draft based on an opened record. Accepting the current details already
 * answered the draft's own question: edited fields stay, and the rest follow.
 */
export function useAgreed(draft: { outdated: boolean; keepMine(): void }) {
  useEffect(() => {
    if (draft.outdated) draft.keepMine()
  }, [draft.outdated])
}

export function ChangedNotice({ opened, saving, children }: {
  opened: Opened<unknown>
  /** This form's own save also changes the record, and that is no news. */
  saving: boolean
  children?: string
}) {
  if (!opened.changes.length || saving) return null
  return (
    <Alert color="yellow" title="Something changed while this was open" role="alert">
      <Stack gap="sm" align="flex-start">
        <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }}>
          {opened.changes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        {children ?? 'What you entered is still here. Continue with the current details to save it.'}
        <Button variant="default" onClick={opened.accept}>
          Use the current details
        </Button>
      </Stack>
    </Alert>
  )
}
