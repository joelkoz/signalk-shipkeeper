import { useLayoutEffect } from 'react'
import { link, navigate, prefillOf, useRoute } from '../../app/router'
import { ListDetail, NEW, useListSearch } from '../../components/ListDetail'
import { CanceledList } from './CanceledList'
import { type WorkSearch, fromCriteria, hasFilters } from './criteria'
import { NewTask } from './NewTask'
import { usePreferences } from './preferences'
import { TaskDetail } from './TaskDetail'
import { WorkList } from './WorkList'

/**
 * The Work list beside a task. One view serves all these routes, so resizing
 * never discards a form or the filters.
 */
export default function WorkView() {
  const route = useRoute('work', 'task', 'editTask', 'newTask')
  const preferences = usePreferences()
  const adding = route.name === 'newTask'
  const search = useListSearch<WorkSearch>(route.name, route.search, adding)
  const taskId = route.name === 'task' || route.name === 'editTask' ? route.params.id : null

  // Opening Work with no filters of its own applies the default, if there is one (D60).
  const { defaultFilterId, savedFilters } = preferences.value
  const preset = savedFilters.find((f) => f.id === defaultFilterId)
  const open = route.name === 'work' && !search.state && !search.all && !search.saved && !hasFilters(search)
  useLayoutEffect(() => {
    if (open && preset) navigate(link('work', { ...fromCriteria(preset.criteria), saved: preset.id }), { replace: true })
  }, [open, preset])

  const canceled = search.state === 'canceled'
  return (
    <ListDetail
      label="Task list"
      tab={canceled ? 'canceled' : 'work'}
      routes={['work', 'task', 'editTask']}
      selected={adding ? NEW + prefillOf(route) : taskId}
      list={
        canceled ? (
          <CanceledList search={search} selected={taskId} />
        ) : (
          <WorkList
            search={search}
            preferences={preferences}
            selected={taskId}
            waiting={!preferences.ready || (open && preset !== undefined)}
          />
        )
      }
    >
      {adding ? <NewTask search={route.search} /> : taskId !== null && <TaskDetail id={taskId} search={search} editing={route.name === 'editTask'} />}
    </ListDetail>
  )
}
