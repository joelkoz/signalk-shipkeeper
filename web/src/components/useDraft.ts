// A form's unsaved values, kept apart from server data. If the record changes
// elsewhere the draft stays, and saving waits until the person has chosen.
import { type FormErrors, type UseFormReturnType, useForm } from '@mantine/form'
import { useEffect, useRef, useState } from 'react'
import { keyOf } from '../api/saving'
import { looksTheSame } from '../lib/shown'
import { guardDraft } from '../app/router'
import { isIdList, mergeList } from '../lib/lists'

type Values = Record<string, unknown>
/** What a decision rests on, in words: `{ Notes: 'Do not skip' }`. */
export type Subject = Record<string, string>
export interface Change {
  label: string
  before: string
  after: string
}
export interface Draft<V extends Values, R = number> {
  form: UseFormReturnType<V>
  /** The revision these entries are based on. Send it as the expected revision. */
  revision: R
  /** The record changed elsewhere, so saving waits for the person to choose. */
  outdated: boolean
  /** For a decision about a record, what changed in it. Null for a form that edits the record. */
  changes: Change[] | null
  keepMine(): void
  takeLatest(): void
  /** Whether closing would lose something. */
  unsaved(): boolean
  /** Call once saved, so leaving does not ask about the entries. */
  done(): void
}

/**
 * A form that edits a record gives the stored `values` and `revision`. For
 * something new, give revision 0 and fixed values.
 *
 * A form that decides something about a record, such as completing or canceling
 * it, gives fixed starting `values` and the `subject` the person is looking at.
 * A newer revision then asks first, showing what changed. If nothing in the
 * subject changed it is taken over silently, so name everything the form shows.
 *
 * Keep this above anything that depends on the layout.
 */
export function useDraft<V extends Values, R = number>(options: {
  values: V
  revision: R
  validate?: (values: V) => FormErrors
  subject?: Subject
  /** How to keep mine without undoing what someone else did to the same list. Lists of IDs need nothing here. */
  merge?: { [K in keyof V]?: (base: V[K], mine: V[K], latest: V[K]) => V[K] }
}): Draft<V, R> {
  const { values, revision, validate, subject, merge } = options
  const [base, setBase] = useState({ values, revision })
  const [outdated, setOutdated] = useState(false)
  const form = useForm<V>({ initialValues: base.values, validate: validate as never })
  const latest = useRef({ values, revision })
  latest.current = { values, revision }

  const rebase = (next: V) => {
    const source = latest.current
    setBase(source)
    form.setInitialValues(source.values)
    form.setValues(next)
    form.resetDirty(source.values)
    setOutdated(false)
  }
  const changed = (name: keyof V) => keyOf(form.getValues()[name]) !== keyOf(base.values[name])

  const finished = useRef(false)
  const unsaved = useRef<() => boolean>(() => false)
  unsaved.current = () => !finished.current && Object.keys(base.values).some(changed)
  useEffect(() => guardDraft(() => unsaved.current()), [])

  const newer = keyOf(revision) !== keyOf(base.revision)
  // Names can load after the dialog opens, which is not a change to the record.
  const seen = useRef(subject)
  if (!newer) seen.current = subject

  const stored = keyOf(values)
  useEffect(() => {
    if (subject) {
      if (!newer) return
      // Nothing to see, or a change that was taken back again.
      if (looksTheSame(subject, seen.current)) {
        setBase({ values: base.values, revision })
        setOutdated(false)
      } else setOutdated(true)
      return
    }
    if (!newer && stored === keyOf(base.values)) return
    const mine = form.getValues()
    const untouched = !Object.keys(base.values).some(changed)
    if (stored === keyOf(base.values) || untouched || stored === keyOf(mine)) rebase(untouched ? values : mine)
    else setOutdated(true)
    // Only a change to the stored record matters here.
  }, [keyOf(revision), stored])

  return {
    form,
    revision: base.revision,
    outdated,
    changes:
      subject && seen.current
        ? Object.keys(subject).flatMap((label) => {
            const [before, after] = [seen.current![label] ?? '', subject[label]!]
            return before === after ? [] : [{ label, before, after }]
          })
        : null,
    keepMine: () => {
      if (subject) {
        setBase({ values: base.values, revision })
        return setOutdated(false)
      }
      const merged = { ...latest.current.values }
      for (const name of Object.keys(merged) as (keyof V)[]) {
        if (!changed(name)) continue
        const [before, mine, now] = [base.values[name], form.getValues()[name], merged[name]]
        const own = merge?.[name]
        merged[name] = own ? own(before, mine, now) : isIdList(before) && isIdList(mine) && isIdList(now) ? (mergeList(before, mine, now) as V[keyof V]) : mine
      }
      rebase(merged)
    },
    takeLatest: () => rebase(latest.current.values),
    unsaved: () => unsaved.current(),
    done: () => void (finished.current = true)
  }
}
