import { useRecords } from '../../api/queries'
import type { Task } from '../../api/types'
import { Panel } from '../../components/Panel'
import { QueryProblem } from '../../components/states'
import equipment from '../equipment/Equipment.module.css'
import { DocumentList } from './DocumentList'
import { useLinking } from './useLinking'

/** The documents of a task or service, from a photo of the problem to the invoice (D89). Changes save at once. */
export const TaskDocuments = ({ task, canEdit, fold }: { task: Pick<Task, 'id' | 'title' | 'state' | 'documentIds' | 'completion'>; canEdit: boolean; fold: string }) => (
  <LinkedDocuments
    ownerKind="task" task={task} canEdit={canEdit} performerId={task.completion?.performerId} fold={fold}
    empty={task.state === 'completed' ? 'None linked.' : 'None yet. Add a photo of the problem, a quote or instructions. They stay with the work once it is done.'}
  />
)

/** Documents linked to a task or an incident. `empty` is for someone who can add one. */
export function LinkedDocuments({ ownerKind, task, canEdit, empty, performerId, fold }: {
  ownerKind: 'task' | 'incident'
  task: { id: string; title: string; documentIds: string[] }
  canEdit: boolean
  empty: string
  performerId?: string | null
  fold: string
}) {
  const { documentIds: ids } = task
  const list = useRecords('shipkeeperDocuments')
  const linking = useLinking({ ownerKind, owner: { id: task.id, name: task.title }, ids, canEdit, performerId, fold })
  return (
    <Panel title="Documents" count={ids.length} flush fold={fold} actions={linking.actions} problem={ids.length > 0 && <QueryProblem query={list} what="the documents" />} notice={linking.notice}>
      {ids.length > 0 && <DocumentList ids={ids} action={canEdit ? linking.remove : undefined} />}
      {ids.length === 0 && <p className={equipment.none}>{canEdit ? empty : 'None linked.'}</p>}
      {linking.entry}
    </Panel>
  )
}
