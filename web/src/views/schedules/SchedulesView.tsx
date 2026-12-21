import { type Search, prefillOf, useRoute } from '../../app/router'
import { ListDetail, NEW, useListSearch } from '../../components/ListDetail'
import { EditSchedule } from './EditSchedule'
import { NewSchedule } from './NewSchedule'
import { ScheduleDetail } from './ScheduleDetail'
import { ScheduleList } from './ScheduleList'

/** Every schedule beside one of them. */
export default function SchedulesView() {
  const route = useRoute('schedules', 'schedule', 'newSchedule', 'editSchedule')
  const adding = route.name === 'newSchedule'
  const search = useListSearch<Search<'schedules'>>(route.name, route.search, adding)
  const selected = route.name === 'schedule' || route.name === 'editSchedule' ? route.params.id : null
  return (
    <ListDetail label="Schedule list" tab="schedules" routes={['schedules', 'schedule', 'editSchedule']} selected={adding ? NEW + prefillOf(route) : selected} list={<ScheduleList search={search} selected={selected} />}>
      {adding ? (
        <NewSchedule search={route.search} />
      ) : (
        selected && (route.name === 'editSchedule' ? <EditSchedule id={selected} search={search} /> : <ScheduleDetail id={selected} search={search} />)
      )}
    </ListDetail>
  )
}
