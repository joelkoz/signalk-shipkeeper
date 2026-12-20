import { useRoute } from '../../app/router'
import { ListDetail } from '../../components/ListDetail'
import { ScheduleDetail } from './ScheduleDetail'
import { ScheduleList } from './ScheduleList'

/** Every schedule, one of them, or both when there is room. */
export default function SchedulesView() {
  const route = useRoute('schedules', 'schedule')
  const selected = route.name === 'schedule' ? route.params.id : null
  return (
    <ListDetail label="Schedule list" selected={selected} list={(beside) => <ScheduleList search={route.search} selected={selected} beside={beside} />}>
      {selected && <ScheduleDetail key={selected} id={selected} />}
    </ListDetail>
  )
}
