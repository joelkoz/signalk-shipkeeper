import { Button } from '@mantine/core'
import { useEffect, useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import type { RelatedDocument } from '../../api/types'
import { link, useReading } from '../../app/router'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { QueryProblem, QueryState } from '../../components/states'
import { setClosed } from '../../lib/closed-sections'
import { capitalized } from '../../lib/files'
import equipment from '../equipment/Equipment.module.css'
import { dateWords } from '../history/ServiceText'
import classes from './Documents.module.css'
import { OpenDocument } from './OpenDocument'

const SHOWN = 10
/** Uses named in one row. An invoice can cover many services. */
const NAMED = 3
const LEADS = { pending: 'Open task', returned: 'Back in the forecast', canceled: 'Canceled task' }

/** What there is to read about a unit or place: its manuals, and the documents of the work on it (D89). */
export function RelatedDocuments({ target, exact = false, fold }: { target: { kind: 'component' | 'system' | 'location'; id: string }; exact?: boolean; fold?: string }) {
  const { kind, id } = target
  const query = useOperation('listRelatedDocuments', { targetKind: kind, targetId: id, includeSubcomponents: !exact })
  const { data: units } = useRecords('shipkeeperComponents')
  // Kept for this record only, as the same panel shows the next one.
  const [all, setAll] = useState<string | null>(null)
  // Going back to one that is open brings back the list it was opened from.
  const open = useReading()?.id
  const place = query.data?.findIndex((r) => r.document.id === open) ?? -1
  useEffect(() => {
    if (place >= SHOWN) setAll(id)
    if (place >= 0 && fold) setClosed(fold, false)
  }, [place, id, fold])
  const nameOf = (componentId: string) => units?.find((u) => u.id === componentId)?.displayName ?? '…'
  const uses = ({ manualFor, tasks }: RelatedDocument) => {
    const own = manualFor.some((m) => m.componentIds.includes(id))
    const parts = [...new Set(manualFor.flatMap((m) => m.componentIds).filter((c) => c !== id).map(nameOf))]
    const named = [
      ...(own ? ['Manual for this model'] : parts.length ? [`Manual for ${parts.slice(0, NAMED).join(', ')}${parts.length > NAMED ? ` and ${parts.length - NAMED} more` : ''}`] : []),
      ...tasks.map((t) => {
        const work = t.target.id === id ? t.title : `${t.title} (${t.targetName})`
        if (t.state === 'completed') return `${work}, ${dateWords(t.serviceDate)}${t.dateQuality === 'estimated' ? ' (estimated)' : ''}`
        return `${LEADS[t.state]}: ${work}`
      })
    ]
    return [...named.slice(0, NAMED), ...(named.length > NAMED ? [`and ${named.length - NAMED} more`] : [])]
  }
  return (
    <Panel title="Documents" count={query.data?.length} flush fold={fold} problem={<QueryProblem query={query} what="documents" />}>
      <QueryState query={query} what="documents">
        {(list) =>
          list.length === 0 ? (
            <p className={equipment.none}>
              {kind === 'component' ? 'None yet. What you add to its tasks shows here, with the manuals of its model.' : `None yet. What you add to tasks for the ${kind} itself shows here.`}
            </p>
          ) : (
            <>
              <ul className={rows.list} aria-label="Documents">
                {(all === id ? list : list.slice(0, SHOWN)).map((r) => (
                  <li key={r.document.id} className={classes.entry}>
                    <a href={link('document', { id: r.document.id })} className={rows.row}>
                      <span className={rows.title}>{r.document.title}</span>
                      <span className={rows.target}>{capitalized(r.document.type)}</span>
                      {uses(r).map((use, i) => <span key={i} className={rows.due}>{use}</span>)}
                    </a>
                    <OpenDocument document={r.document} />
                  </li>
                ))}
              </ul>
              {all !== id && list.length > SHOWN && <Button variant="subtle" fullWidth onClick={() => setAll(id)}>Show all {list.length}</Button>}
            </>
          )
        }
      </QueryState>
    </Panel>
  )
}
