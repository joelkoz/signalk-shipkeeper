// Which screen serves each route. To add one, write it in `views/` with a
// default export and change its line here. Routes that share a screen keep it
// mounted while moving between them, so its state survives.
import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import type { RouteName } from './router'

type View = LazyExoticComponent<ComponentType>
type Load = () => Promise<{ default: ComponentType }>
const loads: Load[] = []
function view(load: Load): View {
  loads.push(load)
  return lazy(load)
}
const dashboard = view(() => import('../views/dashboard/DashboardView'))
const work = view(() => import('../views/work/WorkView'))
const reviewConflict = view(() => import('../views/work/ConflictView'))
const upcoming = view(() => import('../views/upcoming/UpcomingView'))
const equipment = view(() => import('../views/equipment/EquipmentView'))
const changeModel = view(() => import('../views/equipment/ChangeModelView'))
const retire = view(() => import('../views/equipment/RetireView'))
const models = view(() => import('../views/equipment/ModelsView'))
const schedules = view(() => import('../views/schedules/SchedulesView'))
const more = view(() => import('./MoreView'))
const history = view(() => import('../views/history/HistoryView'))
const documents = view(() => import('../views/documents/DocumentsView'))
const incidents = view(() => import('../views/incidents/IncidentsView'))
const people = view(() => import('../views/people/PeopleView'))
const settings = view(() => import('../views/settings/SettingsView'))
const generation = view(() => import('../views/settings/GenerationView'))
const generationRun = view(() => import('../views/settings/RunView'))

/** Fetches every view once the first is up, so they still open if the connection drops later. */
export const preloadViews = () => void Promise.allSettled(loads.map((load) => load()))

export const VIEWS: Record<RouteName, View> = {
  dashboard,
  more,
  work,
  newTask: work,
  editTask: work,
  task: work,
  upcoming,
  equipment,
  component: equipment,
  meter: equipment,
  newComponent: equipment,
  editComponent: equipment,
  system: equipment,
  location: equipment,
  changeModel,
  retire,
  replace: retire,
  models,
  newModel: models,
  model: models,
  newRecommendation: models,
  recommendation: models,
  schedules,
  schedule: schedules,
  newSchedule: schedules,
  editSchedule: schedules,
  scheduleModel: schedules,
  scheduleRule: schedules,
  editRule: schedules,
  scheduleTarget: schedules,
  reviewConflict,
  history,
  newService: history,
  service: history,
  documents,
  document: documents,
  incidents,
  incident: incidents,
  people,
  person: people,
  settings,
  generation,
  generationRun
}
