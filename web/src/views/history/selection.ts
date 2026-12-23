// Picking services for an export (D78, D99). While someone is picking, each has
// a box to tick. The ticks last through scrolling, sorting, filtering and other
// screens, belong to one account, and are gone once picking stops, so none can
// be exported unseen.
import type { HistoryItem } from '../../api/types'
import { Store, useStore } from '../../lib/store'
import { session } from '../../session/session'
import type { ExportChoices } from './export'

export type Selection = ReadonlyMap<string, HistoryItem>
export interface Picking {
  items: Selection
  /** What was chosen in the export dialog before picking, such as leaving out costs. */
  choices?: ExportChoices
  /** The ticks that are in a file already. */
  exported?: Selection
  /** The last file left something out, and the next one starts with everything again (D77). */
  leftOut?: boolean
  /** How often the ticks were cleared. */
  cleared?: number
}
const NONE: Selection = new Map()
const picking = new Store<Picking | null>(null)
session.subscribe((now, before) => {
  if (now.identity !== before.identity) picking.set(null)
})

/** Null while nobody is picking. */
export const usePicking = () => useStore(picking)
export const useSelection = () => usePicking()?.items ?? NONE

let asked = false
export function startPicking(choices: ExportChoices) {
  asked = true
  picking.set({ items: NONE, ...picking.get(), choices })
}
export function stopPicking() {
  asked = true
  picking.set(null)
}
/** Whether someone just asked to start or stop, so that the focus goes along. Not when it ends by itself. True once. */
export function justAsked() {
  const was = asked
  asked = false
  return was
}
/** A file has arrived. `exported` are the ticks that are known to be in it. */
export function noteExport(exported: Selection, leftOut: boolean) {
  const now = picking.get()
  if (now) picking.set({ items: now.items, cleared: now.cleared, exported: new Map([...(now.exported ?? NONE), ...exported]), leftOut })
}

function change(to: (items: Map<string, HistoryItem>) => void) {
  const now = picking.get()
  if (!now) return
  const items = new Map(now.items)
  to(items)
  picking.set({ ...now, items })
}
export function clearSelection() {
  const now = picking.get()
  if (now) picking.set({ ...now, items: NONE, cleared: (now.cleared ?? 0) + 1 })
}
export const select = (chosen: HistoryItem[], selected: boolean) =>
  change((items) => {
    for (const item of chosen) {
      if (selected) items.set(item.task.id, item)
      else items.delete(item.task.id)
    }
  })
export const deselect = (ids: string[]) =>
  change((items) => {
    for (const id of ids) items.delete(id)
  })
