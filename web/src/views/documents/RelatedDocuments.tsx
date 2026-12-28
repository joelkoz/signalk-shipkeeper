import { Button, Group } from '@mantine/core'
import { useEffect, useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import type { Component, RelatedDocument } from '../../api/types'
import { link, useReading } from '../../app/router'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { QueryProblem, QueryState } from '../../components/states'
import { capitalized } from '../../lib/files'
import equipment from '../equipment/Equipment.module.css'
import { dateWords } from '../history/ServiceText'
import classes from './Documents.module.css'
import { OpenDocument } from './OpenDocument'
import { type Linking, useLinking } from './useLinking'

const SHOWN = 10
/** Uses named in one row. An invoice can cover many services. */
const NAMED = 3
const LEADS = { pending: 'Open task', returned: 'Back in the forecast', canceled: 'Canceled task' }

/** The same for a unit, whose own documents can be added and removed here (D128). Key it by the unit. */
export function UnitDocuments({ unit, exact, canEdit, fold }: { unit: Component; exact: boolean; canEdit: boolean; fold: string }) {
  const linking = useLinking({ ownerKind: 'component', owner: { id: unit.id, name: unit.displayName }, ids: unit.documentIds, canEdit, fold })
  return <RelatedDocuments target={{ kind: 'component', id: unit.id }} exact={exact} fold={fold} linking={linking} />
}

/** What there is to read about a unit or place: its manuals, what is about the unit itself, and the documents of the work on it (D89, D128). */
export function RelatedDocuments({ target, exact = false, fold, linking }: { target: { kind: 'component' | 'system' | 'location'; id: string }; exact?: boolean; fold: string; linking?: Linking }) {
  const { kind, id } = target
  const query = useOperation('listRelatedDocuments', { targetKind: kind, targetId: id, includeSubcomponents: !exact })
  const { data: units } = useRecords('shipkeeperComponents')
  // Kept for this record only, as the same panel shows the next one.
  const [all, setAll] = useState<string | null>(null)
  // Going back to one that is open brings back the list it was opened from, and one that was just added has to be seen.
  const open = useReading()?.id
  const beyond = query.data?.slice(SHOWN).some((r) => r.document.id === open || r.document.id === linking?.latest)
  useEffect(() => {
    if (beyond) setAll(id)
  }, [beyond, id])
  const nameOf = (componentId: string) => units?.find((u) => u.id === componentId)?.displayName ?? '…'
  /** Itself, and the names of its parts that are among these units. */
  const whose = (componentIds: string[], itself: string, lead: string) => {
    const parts = [...new Set(componentIds)].filter((c) => c !== id).map(nameOf)
    return [
      ...(componentIds.includes(id) ? [itself] : []),
      ...(parts.length ? [`${lead} ${parts.slice(0, NAMED).join(', ')}${parts.length > NAMED ? ` and ${parts.length - NAMED} more` : ''}`] : [])
    ]
  }
  const uses = ({ manualFor, componentIds, tasks }: RelatedDocument) => {
    const named = [
      ...whose(manualFor.flatMap((m) => m.componentIds), 'Manual for this model', 'Manual for'),
      ...whose(componentIds, 'Linked to this unit', 'Linked to'),
      ...tasks.map((t) => {
        const work = t.target.id === id ? t.title : `${t.title} (${t.targetName})`
        if (t.state === 'completed') return `${work}, ${dateWords(t.serviceDate)}${t.dateQuality === 'estimated' ? ' (estimated)' : ''}`
        return `${LEADS[t.state]}: ${work}`
      })
    ]
    return [...named.slice(0, NAMED), ...(named.length > NAMED ? [`and ${named.length - NAMED} more`] : [])]
  }
  const empty = {
    component: linking?.actions
      ? 'None yet. Add a photo of its label, a certificate or a note about it. The manuals of its model and what you add to its tasks show here too.'
      : 'None yet. What is added to its tasks shows here, with the manuals of its model.',
    system: 'None yet. What you add to tasks for the system itself shows here.',
    location: 'None yet. What you add to tasks for the location itself shows here.'
  }[kind]
  return (
    <Panel title="Documents" count={query.data?.length} flush fold={fold} actions={linking?.actions} problem={<QueryProblem query={query} what="documents" />} notice={linking?.notice}>
      <QueryState query={query} what="documents">
        {(list) =>
          list.length === 0 ? (
            <p className={equipment.none}>{empty}</p>
          ) : (
            <>
              <ul className={rows.list} aria-label="Documents">
                {(all === id ? list : list.slice(0, SHOWN)).map((r) => {
                  // A link through its model or its work is removed there.
                  const remove = linking && r.componentIds.includes(id) && linking.remove(r.document)
                  return (
                    <li key={r.document.id} className={classes.entry}>
                      <a href={link('document', { id: r.document.id })} className={rows.row}>
                        <span className={rows.title}>{r.document.title}</span>
                        <span className={rows.target}>{capitalized(r.document.type)}</span>
                        {uses(r).map((use, i) => <span key={i} className={rows.due}>{use}</span>)}
                      </a>
                      {remove ? <Group gap="xs" wrap="nowrap"><OpenDocument document={r.document} />{remove}</Group> : <OpenDocument document={r.document} />}
                    </li>
                  )
                })}
              </ul>
              {all !== id && list.length > SHOWN && <Button variant="subtle" fullWidth onClick={() => setAll(id)}>Show all {list.length}</Button>}
            </>
          )
        }
      </QueryState>
      {linking?.entry}
    </Panel>
  )
}
