import { ActionIcon, VisuallyHidden } from '@mantine/core'
import { IconAlertOctagon, IconAlertTriangle, IconChevronDown, IconChevronRight, IconClock, IconHelpCircle } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../lib/store'
import { Tag } from '../../components/labels'
import classes from './Equipment.module.css'
import { type Node, allNodes, chosenRow, openRows, setOpen } from './tree'
import type { Summary } from './UnitRow'

interface TreeProps {
  tree: Node[]
  /** From the top down to the selected row. */
  here: Node[]
  /** Starts with everything open, to show why each row is there. */
  unfolded: boolean
  marks: ReadonlyMap<string, Summary> | undefined
  /** The readings of each unit's own meters, by unit ID. */
  readings?: ReadonlyMap<string, string>
  href(node: Node): string
}

export function EquipmentTree({ tree, here, unfolded, marks, readings, href }: TreeProps) {
  const kept = useStore(openRows)
  // Folding while searching is for this search only.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const isOpen = (key: string) => (unfolded ? !folded.has(key) : kept.has(key))
  const fold = (key: string, open: boolean) => {
    if (!unfolded) return setOpen([key], open)
    const next = new Set(folded)
    open ? next.delete(key) : next.add(key)
    setFolded(next)
  }
  // Arriving at a row opens what it is in. That can still be folded afterwards.
  const above = here.slice(0, -1).map((n) => n.key).join(' ')
  useEffect(() => {
    if (above && !unfolded) setOpen(above.split(' '), true)
  }, [above, unfolded])
  const current = here.at(-1)?.key
  // Once the way to it is open, the selected row is scrolled into the list's sight, once.
  const root = useRef<HTMLUListElement>(null)
  const shown = useRef<string | undefined>(undefined)
  useEffect(() => {
    const row = root.current?.querySelector<HTMLElement>('[aria-current="true"]')
    const pane = row?.closest<HTMLElement>('[data-list-pane]')
    if (!row || !pane || shown.current === current) return
    shown.current = current
    const [a, b] = [row.getBoundingClientRect(), pane.getBoundingClientRect()]
    if (a.top < b.top || a.bottom > b.bottom) pane.scrollTop += a.top - b.top - b.height / 3
  })

  const row = (node: Node) => {
    const open = isOpen(node.key)
    const folds = node.children.length > 0
    return (
      <li key={node.key}>
        <div className={classes.branch} data-selected={node.key === current || undefined} data-context={!node.match || undefined} data-kind={node.kind === 'component' ? 'unit' : 'place'}>
          <span className={classes.fold}>
            {folds && (
              <ActionIcon color="gray" aria-expanded={open} aria-label={`Within ${node.name}`} onClick={() => fold(node.key, !open)}>
                {open ? <IconChevronDown size={20} /> : <IconChevronRight size={20} />}
              </ActionIcon>
            )}
          </span>
          {node.kind === 'none' ? (
            <span className={classes.branchLink}>{node.name}</span>
          ) : (
            <a className={classes.branchLink} href={href(node)} aria-current={node.key === current ? 'true' : undefined} onClick={() => chosenRow.set(node.key)}>
              <span>{node.name}</span>
              {node.unit && readings?.get(node.id) && <span className={classes.reading}><VisuallyHidden>, </VisuallyHidden>{readings.get(node.id)}</span>}
              {node.unit?.status === 'retired' && <Tag>Retired</Tag>}
              {marks && <Mark node={node} covers={folds && !open} marks={marks} />}
            </a>
          )}
        </div>
        {folds && open && <ul>{node.children.map(row)}</ul>}
      </li>
    )
  }
  return <ul ref={root} className={classes.tree} aria-label="Equipment" data-tree>{tree.map(row)}</ul>
}

/** The most pressing thing about a unit. A folded row also speaks for the units in it. */
function Mark({ node, covers, marks }: { node: Node; covers: boolean; marks: ReadonlyMap<string, Summary> }) {
  const ids = new Set((covers ? allNodes([node]) : [node]).flatMap((n) => (n.unit ? [n.id] : [])))
  const total = { overdue: 0, critical: 0, due: 0 }
  for (const id of ids) {
    const s = marks.get(id)
    if (s) for (const kind of ['overdue', 'critical', 'due'] as const) total[kind] += s[kind]
  }
  const within = covers && !(node.unit && ids.size === 1) ? ' within' : ''
  const own = node.unit ? marks.get(node.id) : undefined
  const [Icon, color, words] = total.overdue
    ? [IconAlertOctagon, 'overdue', `${total.overdue} overdue${within}`]
    : total.critical
      ? [IconAlertTriangle, 'overdue', `${total.critical} critical${within}`]
      : total.due
        ? [IconClock, 'due', `${total.due} due now${within}`]
        : own?.uncertain
          ? [IconHelpCircle, 'uncertain', `${own.uncertain} uncertain`]
          : []
  if (!Icon) return null
  return (
    <span className={classes.rowMark} style={{ color: `var(--status-${color})` }} title={words}>
      <Icon size={18} stroke={1.9} aria-hidden />
      <VisuallyHidden>, {words}</VisuallyHidden>
    </span>
  )
}
