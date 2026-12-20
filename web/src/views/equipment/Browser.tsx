import { ActionIcon, Anchor } from '@mantine/core'
import { IconChevronDown, IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { useEffect } from 'react'
import { useLayout } from '../../app/layout'
import { link } from '../../app/router'
import { useStore } from '../../lib/store'
import { type Branch, DIMENSIONS, type Dimension, openBranches, setOpen, trail } from './branches'
import classes from './Equipment.module.css'

interface BrowserProps {
  dimension: Dimension
  branches: Branch[]
  selected: string | undefined
  /** The address that browses a branch, or everything. */
  href(id: string | undefined): string
}

/** Browses one hierarchy: a tree where there is room, one level at a time on phones. */
export function Browser(props: BrowserProps) {
  const { dimension, branches } = props
  const compact = useLayout() === 'compact'
  const words = DIMENSIONS.find((d) => d.value === dimension)!
  if (!branches.length) return <p className={classes.none}>{words.none}</p>
  return compact ? <Level {...props} all={words.all} /> : <Tree {...props} all={words.all} />
}

const OpenUnit = ({ branch }: { branch: Branch }) => (
  <Anchor href={link('component', { id: branch.id })} inherit fw={400} display="inline-flex" mih={44} px="xs" style={{ alignItems: 'center' }} aria-label={`Open ${branch.name}`}>
    Open
  </Anchor>
)

function Tree({ dimension, branches, selected, href, all }: BrowserProps & { all: string }) {
  const open = useStore(openBranches)
  // Arriving at a branch shows where it is. It can still be folded afterwards.
  const path = trail(branches, selected).map((b) => b.id).join()
  useEffect(() => {
    if (path) setOpen(path.split(','), true)
  }, [path])

  const row = (branch: Branch) => {
    const expanded = open.has(branch.id)
    const current = branch.id === selected
    return (
      <li key={branch.id}>
        <div className={classes.branch} data-selected={current || undefined}>
          <span className={classes.fold}>
            {branch.children.length > 0 && (
              <ActionIcon color="gray" aria-expanded={expanded} aria-label={`Within ${branch.name}`} onClick={() => setOpen([branch.id], !expanded)}>
                {expanded ? <IconChevronDown size={20} /> : <IconChevronRight size={20} />}
              </ActionIcon>
            )}
          </span>
          <a className={classes.branchLink} href={href(branch.id)} aria-current={current ? 'true' : undefined}>
            {branch.name}
          </a>
          {dimension === 'assembly' && <OpenUnit branch={branch} />}
        </div>
        {expanded && branch.children.length > 0 && <ul>{branch.children.map(row)}</ul>}
      </li>
    )
  }
  return (
    <ul className={classes.tree}>
      <li>
        <div className={classes.branch} data-selected={!selected || undefined}>
          <span className={classes.fold} />
          <a className={classes.branchLink} href={href(undefined)} aria-current={selected ? undefined : 'true'}>
            {all}
          </a>
        </div>
      </li>
      {branches.map(row)}
    </ul>
  )
}

function Level({ dimension, branches, selected, href, all }: BrowserProps & { all: string }) {
  const path = trail(branches, selected)
  const here = path.at(-1)
  const parent = path.at(-2)
  const children = here ? here.children : branches
  return (
    <>
      {here && (
        <ul className={classes.level}>
          <li>
            <a className={`${classes.step} ${classes.up}`} href={href(parent?.id)}>
              <IconChevronLeft size={20} aria-hidden />
              <span>{parent?.name ?? all}</span>
            </a>
          </li>
          <li className={classes.here}>
            {here.name}
            {dimension === 'assembly' && <OpenUnit branch={here} />}
          </li>
        </ul>
      )}
      {children.length > 0 && (
        <ul className={classes.level} aria-label={here ? `Within ${here.name}` : all}>
          {children.map((b) => (
            <li key={b.id}>
              <a className={classes.step} href={href(b.id)}>
                <span>{b.name}</span>
                <IconChevronRight size={18} aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
