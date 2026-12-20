import {
  IconAddressBook, IconCalendarEvent, IconChecklist, IconEngine, IconFileText, IconGauge, IconHistory, IconLayoutDashboard,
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
  { label: 'Work', icon: IconChecklist, href: link('work'), routes: ['work', 'task', 'newTask', 'editTask'], primary: true },
  { label: 'Upcoming', icon: IconCalendarEvent, href: link('upcoming'), routes: ['upcoming'] },
  { label: 'Equipment', icon: IconEngine, href: link('equipment'), routes: [
    'equipment', 'component', 'newComponent', 'editComponent', 'changeModel', 'retire', 'replace', 'places', 'models', 'model', 'newModel',
    'newRecommendation', 'recommendation'
  ], primary: true },
  { label: 'Schedules', icon: IconRepeat, href: link('schedules'), routes: ['schedules', 'schedule', 'newSchedule', 'editSchedule', 'reviewConflict'] },
  { label: 'Meters', icon: IconGauge, href: link('meters'), routes: ['meters', 'meter', 'newMeter', 'editMeter'] },
  { label: 'History', icon: IconHistory, href: link('history'), routes: ['history', 'service', 'newService'], primary: true },
  { label: 'Documents', icon: IconFileText, href: link('documents'), routes: ['documents', 'document'] },
  { label: 'People', icon: IconAddressBook, href: link('people'), routes: ['people'] },
  { label: 'Settings', icon: IconSettings, href: link('settings'), routes: ['settings', 'generation', 'generationRun'] }
]
