import { useRecord } from '../../api/queries'
import type { Task } from '../../api/types'
import { usePane } from '../../components/ListDetail'
import { lastViewed } from '../../lib/last-viewed'

/**
 * For a list of tasks that runs over several pages: whether the task viewed last
 * can still be opened beside it when it is not on this page. It must still exist
 * and `fits` the list. `listed` stays undefined until that is known.
 */
export function useLastTask(listed: string[] | undefined, unfiltered: boolean, fits: (task: Task) => boolean) {
  const { pane, tab, selected } = usePane()
  const last = pane === 'list' && selected === null && unfiltered ? lastViewed(tab) : undefined
  const needed = last !== undefined && listed !== undefined && !listed.includes(last)
  const check = useRecord('shipkeeperTasks', needed ? last : null)
  if (!needed) return { listed, elsewhere: false }
  if (check.data) return { listed, elsewhere: fits(check.data) }
  return { listed: check.error ? listed : undefined, elsewhere: false }
}
