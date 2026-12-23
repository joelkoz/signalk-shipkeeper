// The services ticked for an export (D78). They stay ticked while scrolling,
// sorting, filtering or opening a record, and belong to one account.
import type { HistoryItem } from '../../api/types'
import { Store, useStore } from '../../lib/store'
import { session } from '../../session/session'

export type Selection = ReadonlyMap<string, HistoryItem>
const NONE: Selection = new Map()
const selection = new Store<Selection>(NONE)
session.subscribe((now, before) => {
  if (now.identity !== before.identity) selection.set(NONE)
})

export const useSelection = () => useStore(selection)
export const clearSelection = () => selection.set(NONE)
export function select(items: HistoryItem[], selected: boolean) {
  const next = new Map(selection.get())
  for (const item of items) {
    if (selected) next.set(item.task.id, item)
    else next.delete(item.task.id)
  }
  selection.set(next)
}
export function deselect(ids: string[]) {
  const next = new Map(selection.get())
  for (const id of ids) next.delete(id)
  selection.set(next)
}
