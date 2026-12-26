// Scheduling rules. Pure functions of a definition's terms, its credited
// services and the owner's decisions. Nothing here reads a clock or writes.
import { addDays, addInterval, additionalMissed, daysBetween, isFixed, nextFixedAfter } from './dates.js'
import type {
  DueEvaluation,
  DuePoints,
  InitialBaseline,
  Instant,
  LocalDate,
  Priority,
  Procedure,
  Quality,
  Reason,
  ServiceReading,
  Severity,
  UsageStatus,
  DateStatus,
  WorkStatus
} from './types.js'

/** A completed task credited to the definition. */
export interface CreditedService {
  taskId: string
  serviceDate: LocalDate | null
  dateQuality: Quality
  reading: ServiceReading | null
  /** The fixed occurrence this service satisfied, if any. */
  fixedDate: LocalDate | null
  /** The due points of the occurrence this service closed, if any. */
  satisfied?: DuePoints | null
  recordedAt?: Instant
  /** Why its reading earns no credit, when the meter's owner has yet to accept it or threw it out. */
  withheld?: 'held' | 'dismissed' | null
}

/**
 * Due points set by a skip. Each holds only while the baseline it was measured
 * from still stands, so a newer or corrected date or reading replaces it. The
 * basis names the value, not the task, so deleting a duplicate entry keeps a skip.
 */
export interface SkipState {
  calendar: { date: LocalDate; basis: string } | null
  usage: { value: number; basis: string; meterId: string } | null
  fixed: LocalDate | null
  /** The decidedAt of a skipped "due now" decision. */
  dueNow: Instant | null
}
export const NO_SKIP: SkipState = { calendar: null, usage: null, fixed: null, dueNow: null }

export interface ScheduleInputs {
  procedure: Procedure
  meterId: string | null
  initial: InitialBaseline
  services: CreditedService[]
  skip: SkipState
  /** The vessel's date when the owner chose the starting point. */
  decidedDate?: LocalDate | null
}

export interface Schedule {
  due: DuePoints
  calendarServiceId: string | null
  usageServiceId: string | null
  nextFixedDate: LocalDate | null
  /** Identify the baselines behind each due point, for SkipState. */
  calendarBasis: string | null
  usageBasis: string | null
  reasons: Reason[]
}

export const UNRESOLVED: InitialBaseline = {
  choice: 'unresolved',
  decidedAt: null,
  date: null,
  dateQuality: 'unknown',
  meterId: null,
  cumulativeReading: null,
  usageQuality: 'unknown'
}

export const NO_DUE: DuePoints = {
  date: null,
  dateQuality: 'unknown',
  meterId: null,
  usage: null,
  usageQuality: 'unknown',
  dueNowAt: null
}

/**
 * Thresholds are sums of decimal readings, so compare them with a tolerance far
 * below anything a meter can show. Otherwise 0.1 + 0.2 would miss 0.3.
 */
const reached = (value: number, threshold: number) =>
  value >= threshold || threshold - value <= Math.max(1, Math.abs(threshold)) * 1e-9
const tidy = (value: number) => Number(value.toPrecision(15))

export function latestDated(services: CreditedService[]): CreditedService | null {
  let latest: CreditedService | null = null
  for (const s of services) {
    if (s.serviceDate === null) continue
    if (!latest || s.serviceDate > latest.serviceDate!) latest = s
    else if (s.serviceDate === latest.serviceDate) {
      // Same day: prefer the known date, then a stable choice.
      const better =
        s.dateQuality !== latest.dateQuality ? s.dateQuality === 'actual' : s.taskId > latest.taskId
      if (better) latest = s
    }
  }
  return latest
}

type UsageBaseline =
  | { found: true; taskId: string; value: number; quality: Quality }
  | { found: false; reason: Reason | null }

/**
 * The latest service for usage purposes (D15, D42). Dates order dated services.
 * An undated service has no date, but cumulative usage only grows, so a higher
 * reading places it after the latest dated one.
 */
function usageBaseline(services: CreditedService[], meterId: string): UsageBaseline {
  const value = (s: CreditedService) =>
    s.reading?.meterId === meterId ? s.reading.cumulativeReading : null
  const highest = (list: CreditedService[]) =>
    list.reduce<CreditedService | null>((best, s) => {
      const v = value(s)
      if (v === null) return best
      const b = best && value(best)!
      if (b === null || v > b) return s
      if (v < b) return best
      // Equal readings: prefer a known one, then a choice that ignores input order.
      const [q, r] = [s.reading!.quality, best!.reading!.quality]
      return (q !== r ? q === 'actual' : s.taskId > best!.taskId) ? s : best
    }, null)
  const found = (s: CreditedService): UsageBaseline => ({
    found: true,
    taskId: s.taskId,
    value: value(s)!,
    quality: s.reading!.quality
  })

  if (services.length === 0) return { found: false, reason: null }
  const latest = latestDated(services)
  const undated = highest(services.filter((s) => s.serviceDate === null))
  if (!latest) {
    return undated ? found(undated) : { found: false, reason: 'latestServiceHasNoReading' }
  }
  const sameDay = highest(services.filter((s) => s.serviceDate === latest.serviceDate))
  if (!sameDay) {
    const withheld = latest.withheld
    if (withheld) {
      return { found: false, reason: withheld === 'held' ? 'serviceReadingUnderReview' : 'serviceReadingDismissed' }
    }
    // An undated reading can't be placed before or after a service with none.
    return { found: false, reason: undated ? 'ambiguousServiceOrder' : 'latestServiceHasNoReading' }
  }
  return found(undated && value(undated)! > value(sameDay)! ? undated : sameDay)
}

/** Whether a service with no usable reading came after the owner chose a starting point. */
function followsDecision(s: CreditedService, initial: InitialBaseline, decidedDate: LocalDate | null): boolean {
  // It closed work that was counted from that starting point.
  if (
    s.satisfied?.usage != null &&
    initial.cumulativeReading !== null &&
    s.satisfied.usage > initial.cumulativeReading &&
    s.recordedAt !== undefined &&
    initial.decidedAt !== null &&
    s.recordedAt >= initial.decidedAt
  ) {
    return true
  }
  if (s.serviceDate === null || initial.decidedAt === null) return false
  if (initial.date !== null) return s.serviceDate > initial.date
  const decided = decidedDate ?? initial.decidedAt.slice(0, 10)
  if (s.serviceDate !== decided) return s.serviceDate > decided
  return s.recordedAt !== undefined && s.recordedAt > initial.decidedAt
}

/**
 * The owner's starting usage is one more piece of evidence (D14): later service
 * replaces it, and older history entered afterwards does not.
 */
function usageFromInitial(
  initial: InitialBaseline,
  meterId: string,
  services: CreditedService[],
  service: UsageBaseline,
  decidedDate: LocalDate | null
): boolean {
  if (initial.choice !== 'baseline' || initial.meterId !== meterId || initial.cumulativeReading === null) return false
  if (service.found) return service.value < initial.cumulativeReading
  return !services.some((s) => followsDecision(s, initial, decidedDate))
}

export function computeSchedule(input: ScheduleInputs): Schedule {
  const { procedure, meterId, initial, services, skip } = input
  const reasons: Reason[] = []
  const due: DuePoints = { ...NO_DUE }
  let calendarServiceId: string | null = null
  let usageServiceId: string | null = null
  let nextFixedDate: LocalDate | null = null
  let calendarBasis: string | null = null
  let usageBasis: string | null = null


  const rule = procedure.calendar
  if (isFixed(rule)) {
    nextFixedDate = rule.firstDate
    const advance = (date: LocalDate) => {
      const next = nextFixedAfter(rule, date)
      if (next > nextFixedDate!) nextFixedDate = next
    }
    for (const s of services) {
      if (s.fixedDate === null) continue
      const before: LocalDate | null = nextFixedDate
      advance(s.serviceDate !== null && s.serviceDate > s.fixedDate ? s.serviceDate : s.fixedDate)
      if (nextFixedDate !== before) calendarServiceId = s.taskId
    }
    if (skip.fixed !== null) advance(skip.fixed)
    due.date = nextFixedDate
    due.dateQuality = 'actual'
    calendarBasis = 'fixed'
  } else if (rule) {
    const latest = latestDated(services)
    const start = initial.choice === 'baseline' ? initial.date : null
    const base =
      latest && (start === null || latest.serviceDate! >= start)
        ? { date: latest.serviceDate!, quality: latest.dateQuality, basis: `service:${latest.serviceDate}` }
        : start !== null
          ? { date: start, quality: initial.dateQuality, basis: `initial:${start}` }
          : null
    if (base?.basis.startsWith('service')) calendarServiceId = latest!.taskId
    calendarBasis = base?.basis ?? (initial.choice === 'dueNow' ? `dueNow:${initial.decidedAt}` : 'none')
    if (skip.calendar && skip.calendar.basis === calendarBasis) {
      // With no baseline, the point comes from the owner's dated decision.
      due.date = skip.calendar.date
      due.dateQuality = base?.quality ?? 'actual'
    } else if (base) {
      due.date = addInterval(base.date, rule.interval, rule.unit)
      due.dateQuality = base.quality
    } else {
      reasons.push('missingCalendarBaseline')
    }
  }

  if (procedure.usage) {
    due.meterId = meterId
    if (meterId === null) {
      reasons.push('missingMeterBinding')
    } else {
      const service = usageBaseline(services, meterId)
      const base = usageFromInitial(initial, meterId, services, service, input.decidedDate ?? null)
        ? {
            value: initial.cumulativeReading!,
            quality: initial.usageQuality,
            basis: `initial:${initial.cumulativeReading}`
          }
        : service.found
          ? { value: service.value, quality: service.quality, basis: `service:${service.value}` }
          : null
      if (service.found && base?.basis.startsWith('service')) usageServiceId = service.taskId
      usageBasis = base?.basis ?? null
      if (base && skip.usage?.basis === usageBasis && skip.usage.meterId === meterId) {
        due.usage = skip.usage.value
        due.usageQuality = base.quality
      } else if (base) {
        due.usage = tidy(base.value + procedure.usage.interval)
        due.usageQuality = base.quality
      } else {
        reasons.push((!service.found && service.reason) || 'missingUsageBaseline')
      }
    }
  }

  // "Due now" stands in for missing history (D14), so it ends once a service sets
  // a starting point, or closes or skips the work it called for.
  if (
    initial.choice === 'dueNow' &&
    skip.dueNow !== initial.decidedAt &&
    calendarServiceId === null &&
    usageServiceId === null &&
    !services.some((s) => s.satisfied?.dueNowAt === initial.decidedAt)
  ) {
    due.dueNowAt = initial.decidedAt
    reasons.length = 0
    if (procedure.usage && meterId === null) reasons.push('missingMeterBinding')
  }

  // Undated work that closed this very due point is done, even if nobody knows
  // when or at what reading. The next point is then unknown. The old one is not
  // still due. Work with a known date or reading has already moved the point,
  // unless it was entered later with a date before the service counted from.
  const counted = latestDated(services)
  const contradicts = (s: CreditedService) =>
    s.serviceDate !== null &&
    counted !== null &&
    s.serviceDate < counted.serviceDate! &&
    s.recordedAt !== undefined &&
    counted.recordedAt !== undefined &&
    s.recordedAt > counted.recordedAt
  const beforeDecision = (s: CreditedService, basis: string | null) =>
    basis?.startsWith('initial') === true &&
    s.recordedAt !== undefined &&
    initial.decidedAt !== null &&
    s.recordedAt < initial.decidedAt
  const spent = (key: 'date' | 'usage') =>
    due[key] !== null &&
    services.some(
      (s) =>
        (contradicts(s) ||
          (s.serviceDate === null &&
            !(key === 'usage' && s.reading?.meterId === meterId && s.reading.cumulativeReading !== null))) &&
        !beforeDecision(s, key === 'date' ? calendarBasis : usageBasis) &&
        s.satisfied?.[key] != null &&
        s.satisfied[key]! >= due[key]!
    )
  if (rule?.kind === 'elapsed' && spent('date')) {
    due.date = null
    due.dateQuality = 'unknown'
    reasons.push('ambiguousServiceOrder')
  }
  if (spent('usage')) {
    due.usage = null
    due.usageQuality = 'unknown'
    reasons.push('ambiguousServiceOrder')
  }
  return { due, calendarServiceId, usageServiceId, nextFixedDate, calendarBasis, usageBasis, reasons: [...new Set(reasons)] }
}

/** A meter's current state, as scheduling sees it. */
export interface MeterView {
  cumulative: number | null
  offset: number
  observedAt: Instant | null
  maxAgeSeconds: number | null
  /** The lowest value the counter in use has shown. Zero unless it was replaced. */
  counterStart?: number
}

/** Compares due points with the vessel date and meter (D12, D21, D38, D67). */
export function evaluateDue(
  due: DuePoints | null,
  procedure: Pick<Procedure, 'calendar' | 'usage'> | null,
  meter: MeterView | null,
  now: { instant: Instant; date: LocalDate }
): DueEvaluation {
  const points = due ?? NO_DUE
  const hasUsage = points.usage !== null || Boolean(procedure?.usage)
  const hasDate = points.date !== null || Boolean(procedure?.calendar)

  let dateStatus: DateStatus = hasDate ? 'unknown' : 'notApplicable'
  let missedCount = 0
  if (points.date !== null) {
    dateStatus = now.date > points.date ? 'overdue' : now.date === points.date ? 'due' : 'upcoming'
    const rule = procedure?.calendar ?? null
    if (isFixed(rule) && dateStatus === 'overdue') missedCount = additionalMissed(rule, points.date, now.date)
  }

  const current = meter?.cumulative ?? null
  const observedAt = hasUsage ? (meter?.observedAt ?? null) : null
  const stale =
    hasUsage &&
    meter !== null &&
    meter.observedAt !== null &&
    meter.maxAgeSeconds !== null &&
    Date.parse(now.instant) - Date.parse(meter.observedAt) > meter.maxAgeSeconds * 1000
  let usageStatus: UsageStatus = hasUsage ? 'unknown' : 'notApplicable'
  let remainingUsage: number | null = null
  let physicalDue: number | null = null
  if (points.usage !== null && meter) {
    const physical = tidy(points.usage - meter.offset)
    physicalDue = physical >= (meter.counterStart ?? 0) ? physical : null
    if (current !== null) {
      if (reached(current, points.usage)) {
        const past = tidy(current - points.usage)
        usageStatus = reached(points.usage, current) ? 'due' : 'overdue'
        remainingUsage = usageStatus === 'due' ? 0 : -past
      } else {
        usageStatus = stale ? 'stale' : 'upcoming'
        remainingUsage = tidy(points.usage - current)
      }
    }
  }

  const uncertain = (s: UsageStatus) => s === 'unknown' || s === 'stale'
  let status: WorkStatus
  if (dateStatus === 'overdue' || usageStatus === 'overdue') status = 'overdue'
  else if (dateStatus === 'due' || usageStatus === 'due' || points.dueNowAt !== null) status = 'due'
  else if (uncertain(dateStatus) || uncertain(usageStatus)) status = 'uncertain'
  else if (dateStatus === 'upcoming' || usageStatus === 'upcoming') status = 'upcoming'
  else status = 'undated'

  return { dateStatus, usageStatus, status, remainingUsage, physicalDue, observedAt, stale, missedCount }
}

export const isDue = (e: DueEvaluation) => e.status === 'due' || e.status === 'overdue'

/**
 * Whether work should appear: a threshold is reached, or a known one is inside
 * its lead window. A stale reading below the threshold never starts work (D21, D23).
 */
export function shouldCreate(
  due: DuePoints,
  evaluation: DueEvaluation,
  lead: { calendarLeadDays: number; usageLead: number },
  vesselDate: LocalDate
): boolean {
  if (isDue(evaluation)) return true
  if (due.date !== null && vesselDate >= addDays(due.date, -lead.calendarLeadDays)) return true
  return (
    evaluation.usageStatus === 'upcoming' &&
    evaluation.remainingUsage !== null &&
    reached(lead.usageLead, evaluation.remainingUsage)
  )
}

/** When a meter first showed more than a due point, from its totals with the newest first. Null if it does not now. */
export function passedAt(totals: Iterable<{ at: Instant; total: number }>, threshold: number): Instant | null {
  let since: Instant | null = null
  for (const { at, total } of totals) {
    if (reached(threshold, total)) break
    since = at
  }
  return since
}

/** Open work of a schedule, as far as raising its priority depends on it. */
export interface Raisable {
  priority: Priority
  severity: Severity | null
  /** Whether a run raised it before, whatever became of that. */
  wasRaised: boolean
  createdOn: LocalDate
  /** Its due date, and the day its meter first showed more than its due point. Null for one that is not overdue. */
  overdueSince: { date: LocalDate | null; usage: LocalDate | null }
}

/**
 * Whether serious work has been overdue for more than so many days and goes from
 * normal to high priority (D125). The days count from the task's own first day at
 * the earliest, or a backlog would be raised as soon as its tasks are created.
 */
export function shouldRaise(task: Raisable, afterDays: number, vesselDate: LocalDate): boolean {
  if (task.wasRaised || task.priority !== 'normal') return false
  if (task.severity !== 'major' && task.severity !== 'critical') return false
  const [since] = Object.values(task.overdueSince).filter((day) => day !== null).sort()
  if (since === undefined) return false
  return daysBetween(since > task.createdOn ? since : task.createdOn, vesselDate) > afterDays
}

/**
 * Skips one occurrence (D11, D13): each reached threshold moves one interval
 * from its own due point, and the others stay. Returns null if none is reached.
 * A skipped "due now" moves the calendar one interval from `decidedDate`, the day
 * of that decision. Its meter reading was never recorded, so usage stays unresolved.
 */
export function applySkip(
  procedure: Procedure,
  schedule: Pick<Schedule, 'calendarBasis' | 'usageBasis'>,
  due: DuePoints,
  evaluation: DueEvaluation,
  skip: SkipState,
  decidedDate: LocalDate | null
): { after: DuePoints; skip: SkipState } | null {
  const after: DuePoints = { ...due }
  const next: SkipState = { ...skip }
  let moved = false
  const rule = procedure.calendar
  if (due.date !== null && (evaluation.dateStatus === 'due' || evaluation.dateStatus === 'overdue')) {
    if (isFixed(rule)) {
      after.date = nextFixedAfter(rule, due.date)
      next.fixed = due.date
      moved = true
    } else if (rule) {
      after.date = addInterval(due.date, rule.interval, rule.unit)
      next.calendar = { date: after.date, basis: schedule.calendarBasis! }
      moved = true
    }
  }
  if (
    due.usage !== null &&
    due.meterId !== null &&
    procedure.usage &&
    (evaluation.usageStatus === 'due' || evaluation.usageStatus === 'overdue')
  ) {
    after.usage = tidy(due.usage + procedure.usage.interval)
    next.usage = {
      value: after.usage,
      basis: schedule.usageBasis!,
      meterId: due.meterId
    }
    moved = true
  }
  if (due.dueNowAt !== null) {
    after.dueNowAt = null
    next.dueNow = due.dueNowAt
    moved = true
    if (rule && !isFixed(rule) && due.date === null && decidedDate !== null) {
      after.date = addInterval(decidedDate, rule.interval, rule.unit)
      after.dateQuality = 'actual'
      next.calendar = { date: after.date, basis: schedule.calendarBasis! }
    }
  }
  return moved ? { after, skip: next } : null
}

export function sameDue(a: DuePoints | null, b: DuePoints | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.date === b.date &&
    a.dateQuality === b.dateQuality &&
    a.meterId === b.meterId &&
    a.usage === b.usage &&
    a.usageQuality === b.usageQuality &&
    a.dueNowAt === b.dueNowAt
  )
}
