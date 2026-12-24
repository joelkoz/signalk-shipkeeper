// Links from a unit to something else on the Signal K server (D110), as a form holds
// them. The server checks the same, and has the last word.
import type { Component } from '../api/types'

type Link = Component['links'][number]
export interface LinkEntry {
  kind: Link['kind']
  target: string
  label: string
}
export const LINK_KINDS: Record<Link['kind'], { name: string; target: string; example: string; form: RegExp; help: string }> = {
  signalkPath: {
    name: 'Signal K path', target: 'Path', example: 'electrical.batteries.house.voltage', form: /^(?!vessels\.)[^\s/.]+(\.[^\s/.]+)*$/,
    help: 'Write the path with dots and without the vessel, such as electrical.batteries.house.voltage'
  },
  signalkResource: {
    name: 'Signal K resource', target: 'Type and ID', example: 'waypoints/3f2a', form: /^[^\s/]+\/\S(.*\S)?$/,
    help: 'Write the type and the ID with a slash between, such as waypoints/3f2a'
  }
}
export const newLink = (): LinkEntry => ({ kind: 'signalkPath', target: '', label: '' })
export const linkEntries = (links: Link[]): LinkEntry[] => links.map(({ kind, target, label }) => ({ kind, target, label: label ?? '' }))
const isEmpty = ({ target, label }: LinkEntry) => !target.trim() && !label.trim()
/** What to send. A row that was added and never filled in is no link. */
export const linksOf = (entries: LinkEntry[]): Link[] =>
  entries.filter((e) => !isEmpty(e)).map(({ kind, target, label }) => ({ kind, target: target.trim(), label: label.trim() || null }))

/** What is wrong with each row, or null. */
export const linkProblems = (entries: LinkEntry[]): (string | null)[] =>
  entries.map((entry, i) => {
    if (isEmpty(entry)) return null
    const target = entry.target.trim()
    const { form, help } = LINK_KINDS[entry.kind]
    if (!form.test(target)) return help
    return entries.slice(0, i).some((e) => e.kind === entry.kind && e.target.trim() === target) ? 'This is in the list already' : null
  })
/** For a form's own checks. */
export const linkErrors = (entries: LinkEntry[]) => (linkProblems(entries).some(Boolean) ? { links: 'Check the marked links' } : {})
