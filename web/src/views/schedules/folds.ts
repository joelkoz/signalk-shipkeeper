// Which groups of the schedule list are open, kept until the browser tab is
// closed, like the equipment tree's branches (D85).
import { Store } from '../../lib/store'

const KEY = 'shipkeeper:schedule-groups'
const read = (): string[] => {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}
export const openGroups = new Store<ReadonlySet<string>>(new Set(read()))
export function setGroupsOpen(keys: string[], open: boolean) {
  const next = new Set(openGroups.get())
  if (keys.every((key) => next.has(key) === open)) return
  for (const key of keys) open ? next.add(key) : next.delete(key)
  openGroups.set(next)
  sessionStorage.setItem(KEY, JSON.stringify([...next]))
}
