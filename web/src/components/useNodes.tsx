import { ActionIcon, SegmentedControl } from '@mantine/core'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { type FoldStore, type Node, closedIn, setOpen, toNodes, visible } from '../lib/hierarchy'
import { useStore } from '../lib/store'

/** The view in an address, where the hierarchy is the one left out. */
export type ListView = 'flat' | undefined

/** Chooses between jobs with their steps beneath them, and every entry by itself (D62, D97). */
export function ViewControl({ view, onChange }: { view: ListView; onChange(view: ListView): void }) {
  return (
    <SegmentedControl
      aria-label="View"
      // In large text on a phone, one goes below the other instead of out of reach.
      style={{ flexWrap: 'wrap' }}
      value={view ?? 'hierarchy'}
      onChange={(next) => onChange(next === 'flat' ? 'flat' : undefined)}
      data={[
        { value: 'hierarchy', label: 'Hierarchy' },
        { value: 'flat', label: 'Flat' }
      ]}
    />
  )
}

/** The rows to show, in either view, and the control that folds a job. */
export function useNodes<T extends { task: { id: string; parentTaskId: string | null; title: string } }>(items: T[], { view, filters, folds, startClosed = false }: {
  view: ListView
  /** What is filtered by. Each set of filters keeps its own open and closed jobs. */
  filters: object
  /** What the person opened and closed in this list. */
  folds: FoldStore
  /** Jobs are closed until someone opens them. */
  startClosed?: boolean
}) {
  const key = JSON.stringify(filters)
  const flat = view === 'flat'
  const all: Node<T>[] = flat ? items.map((item) => ({ item, depth: 0, children: 0 })) : toNodes(items)
  const closed = closedIn(all, useStore(folds), key, startClosed)
  const fold = ({ item: { task }, children }: Node<T>) => {
    if (!children) return null
    const open = !closed.has(task.id)
    return (
      // Its arrow does not grow with the text, so it leaves that room to the row.
      <ActionIcon color="gray" style={{ width: 44, minWidth: 44 }} onClick={() => setOpen(folds, key, task.id, !open)} aria-expanded={open} aria-label={`Steps of ${task.title}`}>
        {open ? <IconChevronDown size={20} /> : <IconChevronRight size={20} />}
      </ActionIcon>
    )
  }
  return { all, nodes: flat ? all : visible(all, closed), closed, fold, flat }
}
/** How far a step is indented under its job. Large text on a phone needs the room itself, so there it does not grow with the text. */
export const indent = (depth: number) => ({ paddingInlineStart: `min(${Math.min(depth, 4)}rem, ${Math.min(depth, 4) * 4.2}vw)` })
