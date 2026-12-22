import { Group } from '@mantine/core'
import type { ReactNode } from 'react'
import { useRecords } from '../../api/queries'
import type { Document } from '../../api/types'
import { link } from '../../app/router'
import rows from '../../components/Row.module.css'
import { QueryState } from '../../components/states'
import { capitalized } from '../../lib/files'
import classes from './Documents.module.css'
import { OpenDocument } from './OpenDocument'
import { kept } from './types'

/** The documents linked to a record, each with a way to open it. */
export function DocumentList({ ids, action }: { ids: string[]; action?(document: Document): ReactNode }) {
  const documents = useRecords('shipkeeperDocuments')
  return (
    <QueryState query={documents} what="the documents" rows={ids.length}>
      {(all) => (
        <ul className={rows.list}>
          {all.filter((d) => ids.includes(d.id)).map((d) => (
            <li key={d.id} className={classes.entry}>
              <a href={link('document', { id: d.id })} className={rows.row}>
                <span className={rows.title}>{d.title}</span>
                <span className={rows.target}>{capitalized(d.type)} · {d.sourceKind === 'external' ? d.locator : kept(d)}</span>
              </a>
              {action ? <Group gap="xs" wrap="nowrap"><OpenDocument document={d} />{action(d)}</Group> : <OpenDocument document={d} />}
            </li>
          ))}
        </ul>
      )}
    </QueryState>
  )
}
