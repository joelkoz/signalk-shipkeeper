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
const newTask = view(() => import('../views/work/NewTaskView'))
const reviewConflict = view(() => import('../views/work/ConflictView'))
const upcoming = view(() => import('../views/upcoming/UpcomingView'))
const equipment = view(() => import('../views/equipment/EquipmentView'))
const componentForm = view(() => import('../views/equipment/ComponentFormView'))
const changeModel = view(() => import('../views/equipment/ChangeModelView'))
const retire = view(() => import('../views/equipment/RetireView'))
const places = view(() => import('../views/equipment/PlacesView'))
const models = view(() => import('../views/equipment/ModelsView'))
const model = view(() => import('../views/equipment/ModelView'))
const recommendation = view(() => import('../views/equipment/RecommendationView'))
const schedules = view(() => import('../views/schedules/SchedulesView'))
const newSchedule = view(() => import('../views/schedules/NewScheduleView'))
const editSchedule = view(() => import('../views/schedules/EditScheduleView'))
const meters = view(() => import('../views/meters/MetersView'))
const meterForm = view(() => import('../views/meters/MeterFormView'))
const more = view(() => import('./MoreView'))
const history = view(() => import('../views/history/HistoryView'))
const newService = view(() => import('../views/history/NewServiceView'))
const documents = view(() => import('../views/documents/DocumentsView'))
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
  newTask,
  editTask: work,
  task: work,
  upcoming,
  equipment,
  component: equipment,
  newComponent: componentForm,
  editComponent: componentForm,
  changeModel,
  retire,
  replace: retire,
  places,
  models,
  newModel: models,
  model,
  newRecommendation: recommendation,
  recommendation,
  schedules,
  schedule: schedules,
  newSchedule,
  editSchedule,
  reviewConflict,
  meters,
  meter: meters,
  newMeter: meterForm,
  editMeter: meterForm,
  history,
  newService,
  service: history,
  documents,
  document: documents,
  people,
  settings,
  generation,
  generationRun
}
