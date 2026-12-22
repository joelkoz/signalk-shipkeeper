import { type Search, prefillOf, useRoute } from '../../app/router'
import { ListDetail, NEW, useListSearch } from '../../components/ListDetail'
import { EditSchedule } from './EditSchedule'
import { EditRule, ModelSchedules, RuleDetail, TargetSchedules } from './HeadingDetail'
import { NewSchedule } from './NewSchedule'
import { ScheduleDetail } from './ScheduleDetail'
import { ScheduleList } from './ScheduleList'

/** What shows each kind of row in the list, and the forms that edit one. */
const DETAILS = {
  schedule: ScheduleDetail, editSchedule: EditSchedule, scheduleModel: ModelSchedules, scheduleRule: RuleDetail, editRule: EditRule, scheduleTarget: TargetSchedules
}
const ROWS = Object.keys(DETAILS) as (keyof typeof DETAILS)[]

/** Every schedule, under its headings, beside the one that is selected. */
export default function SchedulesView() {
  const route = useRoute('schedules', 'newSchedule', ...ROWS)
  const adding = route.name === 'newSchedule'
  const search = useListSearch<Search<'schedules'>>(route.name, route.search, adding)
  const selected = route.name === 'schedules' || route.name === 'newSchedule' ? null : route.params.id
  const Detail = route.name === 'schedules' || route.name === 'newSchedule' ? null : DETAILS[route.name]
  return (
    <ListDetail label="Schedule list" tab="schedules" routes={['schedules', ...ROWS]} selected={adding ? NEW + prefillOf(route) : selected} list={<ScheduleList search={search} selected={selected} />}>
      {adding ? <NewSchedule search={route.search} /> : Detail && selected && <Detail id={selected} search={search} />}
    </ListDetail>
  )
}
