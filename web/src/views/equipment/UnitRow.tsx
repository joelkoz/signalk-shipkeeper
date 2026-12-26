import { IconAlertOctagon, IconAlertTriangle, IconClock, IconHelpCircle } from '@tabler/icons-react'
import { useOperation } from '../../api/queries'
import type { Component, Result } from '../../api/types'
import { link } from '../../app/router'
import { Tag } from '../../components/labels'
import { modelText, targetValue } from '../../components/names'
import classes from './Equipment.module.css'

export type Summary = Result<'getMaintenanceSummaries'>[number]

/** Maintenance counts for the units on screen. Not knowing them must never look like having none. */
export function useSummaries(units: Component[]) {
  const { data, error, refetch } = useOperation('getMaintenanceSummaries', { componentIds: units.map((u) => u.id) }, { enabled: units.length > 0 })
  return { data: data && new Map(data.map((s) => [s.componentId, s])), error: data ? null : error, retry: () => void refetch() }
}

export function UnitRow({ unit, place, summary, href }: {
  unit: Component
  place: string | undefined
  summary: Summary | undefined
  href: string
}) {
  const identity = [modelText(unit), unit.serialNumber && `S/N ${unit.serialNumber}`].filter(Boolean).join(' · ')
  return (
    <div className={classes.unit}>
      <div>
        <a className={classes.name} href={href}>
          {unit.displayName}
        </a>
        {identity && <div className={classes.detail}>{identity}</div>}
      </div>
      <div className={classes.detail}>
        {unit.status === 'retired' && <Tag>Retired</Tag>} {place}
      </div>
      <div className={classes.marks}>{summary && <Marks unit={unit} summary={summary} />}</div>
    </div>
  )
}

/** What needs attention on this unit alone, each linked to the matching list. */
function Marks({ unit, summary }: { unit: Component; summary: Summary }) {
  // A due forecast without a task is counted too, and the work list would not show it.
  const ready = useOperation('listUpcoming', {}, { enabled: summary.overdue + summary.due + summary.critical > 0 }).data?.filter(
    (i) => i.target.kind === 'component' && i.target.id === unit.id
  )
  const target = targetValue({ kind: 'component', id: unit.id })
  const list = (kind: 'overdue' | 'due' | 'critical') => {
    // Until that is known, or if it can't be read, the unit itself has all of it.
    if (!ready) return link('component', { id: unit.id, exact: true })
    const waiting = ready.filter(({ forecast: { status }, severity }) => (kind === 'critical' ? severity === kind && (status === 'overdue' || status === 'due') : status === kind)).length
    if (waiting === 0) return link('work', { target, exact: true, ...(kind === 'critical' ? { severity: kind } : { status: kind }) })
    if (waiting === summary[kind]) return link('upcoming', { show: 'ready', component: unit.id, exact: true })
    return link('component', { id: unit.id, exact: true })
  }
  return (
    <>
      {summary.overdue > 0 && (
        <a className={classes.mark} style={{ color: 'var(--status-overdue)' }} href={list('overdue')}>
          <IconAlertOctagon size={18} stroke={1.9} aria-hidden />
          {summary.overdue} overdue
        </a>
      )}
      {summary.due > 0 && (
        <a className={classes.mark} style={{ color: 'var(--status-due)' }} href={list('due')}>
          <IconClock size={18} stroke={1.9} aria-hidden />
          {summary.due} due now
        </a>
      )}
      {summary.critical > 0 && (
        <a className={classes.mark} style={{ color: 'var(--status-overdue)' }} href={list('critical')}>
          <IconAlertTriangle size={18} stroke={1.9} aria-hidden />
          {summary.critical} critical
        </a>
      )}
      {summary.uncertain > 0 && (
        <a className={classes.mark} style={{ color: 'var(--status-uncertain)' }} href={link('upcoming', { show: 'unclear', component: unit.id, exact: true })}>
          <IconHelpCircle size={18} stroke={1.9} aria-hidden />
          {summary.uncertain} uncertain
        </a>
      )}
    </>
  )
}
