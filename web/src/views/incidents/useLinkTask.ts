import type { Task } from '../../api/types'
import { useConfirm } from '../../components/confirm'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'

/** Links a task or service to an incident, or takes the link away after a question. True once it is done. */
export function useLinkTask(incidentId: string) {
  const confirm = useConfirm()
  const save = useSave()
  async function change(task: Task, linked: boolean) {
    if (!linked && !(await confirm({ title: 'Remove this link?', body: `${task.title} will no longer be linked to this incident. The ${task.completion ? 'service' : 'task'} itself stays.`, action: 'Remove link' }))) return false
    if (!(await save.operation('linkIncidentTask', { incidentId, taskId: task.id, linked }))) return false
    toast.success(linked ? 'Task linked.' : 'Link removed.')
    return true
  }
  return { save, change }
}
