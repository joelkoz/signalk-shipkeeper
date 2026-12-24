import {
  IconAddressBook, IconAlertCircle, IconCalendarEvent, IconChecklist, IconEngine, IconFileText, IconHistory, IconLayoutDashboard,
  IconRepeat, IconSettings
} from '@tabler/icons-react'
import type { ComponentType } from 'react'
import { type RouteName, link } from './router'

export interface Destination {
  label: string
  icon: ComponentType<{ size?: number; stroke?: number; 'aria-hidden'?: boolean }>
  href: string
  /** Routes that belong to this destination, to mark it as current. */
  routes: RouteName[]
  /** On phones these four stay in the bottom bar, and the rest are under More. */
  primary?: boolean
}
export const DESTINATIONS: Destination[] = [
  { label: 'Dashboard', icon: IconLayoutDashboard, href: link('dashboard'), routes: ['dashboard'], primary: true },
  { label: 'Tasks', icon: IconChecklist, href: link('work'), routes: ['work', 'task', 'newTask', 'editTask'], primary: true },
  { label: 'Upcoming', icon: IconCalendarEvent, href: link('upcoming'), routes: ['upcoming'] },
  { label: 'Equipment', icon: IconEngine, href: link('equipment'), routes: [
    'equipment', 'component', 'meter', 'newComponent', 'editComponent', 'changeModel', 'retire', 'replace', 'system', 'location', 'models', 'model', 'newModel',
    'newRecommendation', 'recommendation'
  ], primary: true },
  { label: 'Schedules', icon: IconRepeat, href: link('schedules'), routes: ['schedules', 'schedule', 'newSchedule', 'editSchedule', 'scheduleModel', 'scheduleRule', 'editRule', 'scheduleTarget', 'reviewConflict'] },
  { label: 'History', icon: IconHistory, href: link('history'), routes: ['history', 'service', 'newService'], primary: true },
  { label: 'Incidents', icon: IconAlertCircle, href: link('incidents'), routes: ['incidents', 'incident'] },
  { label: 'Documents', icon: IconFileText, href: link('documents'), routes: ['documents', 'document'] },
  { label: 'People', icon: IconAddressBook, href: link('people'), routes: ['people', 'person'] },
  { label: 'Settings', icon: IconSettings, href: link('settings'), routes: ['settings', 'generation', 'generationRun'] }
]
