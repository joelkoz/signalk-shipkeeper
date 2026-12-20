import { useLayoutEffect } from 'react'
import { link, navigate, useRoute } from '../../app/router'
import { ListDetail } from '../../components/ListDetail'
import { CanceledList } from './CanceledList'
import { fromCriteria, hasFilters } from './criteria'
import { usePreferences } from './preferences'
import { TaskDetail } from './TaskDetail'
import { WorkList } from './WorkList'

/**
 * The Work list, a task, or both side by side when there is room. One view
 * serves all three routes, so resizing never discards a form or the filters.
 */
export default function WorkView() {
  const route = useRoute('work', 'task', 'editTask')
  const preferences = usePreferences()
  const { search } = route
  const taskId = route.name === 'work' ? null : route.params.id

  // Opening Work with no filters of its own applies the default, if there is one (D60).
  const { defaultFilterId, savedFilters } = preferences.value
  const preset = savedFilters.find((f) => f.id === defaultFilterId)
  const open = route.name === 'work' && !search.state && !search.all && !search.saved && !hasFilters(search)
  useLayoutEffect(() => {
    if (open && preset) navigate(link('work', { ...fromCriteria(preset.criteria), saved: preset.id }), { replace: true })
  }, [open, preset])

  return (
    <ListDetail
      label="Work list"
      selected={taskId}
      list={(beside) =>
        search.state === 'canceled' ? (
          <CanceledList search={search} selected={taskId} narrow={beside} />
        ) : (
          <WorkList
            search={search}
            preferences={preferences}
            selected={taskId}
            narrow={beside}
            waiting={!preferences.ready || (open && preset !== undefined)}
          />
        )
      }
    >
      {taskId !== null && <TaskDetail id={taskId} search={search} editing={route.name === 'editTask'} />}
    </ListDetail>
  )
}
