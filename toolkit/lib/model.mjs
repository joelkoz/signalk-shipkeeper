// The owner's facts in each record, split into the values that are compared as
// one (D51). Identifiers, timestamps, derived values and forecasts are left out.
import { ToolkitError, same } from './util.mjs'

/** In the order records can be created. Notes of incidents come with their incident, and are compared one by one like any record. */
export const TYPES = [
  'shipkeeperSystems',
  'shipkeeperLocations',
  'shipkeeperParties',
  'shipkeeperDocuments',
  'shipkeeperModels',
  'shipkeeperTemplates',
  'shipkeeperComponents',
  'shipkeeperMeters',
  'shipkeeperDefinitions',
  'shipkeeperTasks',
  'shipkeeperIncidents',
  'shipkeeperIncidentNotes'
]
export const LABELS = {
  shipkeeperSystems: ['system', 'systems'],
  shipkeeperLocations: ['location', 'locations'],
  shipkeeperParties: ['party', 'people and organizations'],
  shipkeeperDocuments: ['document', 'documents'],
  shipkeeperModels: ['model', 'models'],
  shipkeeperTemplates: ['recommendation', 'recommendations'],
  shipkeeperMeters: ['meter', 'meters'],
  shipkeeperComponents: ['component', 'components'],
  shipkeeperDefinitions: ['schedule', 'schedules'],
  shipkeeperTasks: ['task', 'tasks and services'],
  shipkeeperIncidents: ['incident', 'incidents'],
  shipkeeperIncidentNotes: ['note', 'notes of incidents']
}
const TARGETS = { component: 'shipkeeperComponents', system: 'shipkeeperSystems', location: 'shipkeeperLocations' }
export const targetType = (kind) => TARGETS[kind]

/** A schedule that a unit inherits is known by its unit and recommendation, since each server numbers it itself. */
export const inheritedId = (componentId, templateId) => `inherited:${componentId}:${templateId}`
export function inheritedParts(id) {
  const [kind, componentId, templateId] = id.split(':')
  return kind === 'inherited' ? { componentId, templateId } : null
}

const value = (label, fallback) => ({ label, fallback })
const ref = (label, type) => ({ label, fallback: null, ids: (v, map) => (v === null ? null : map(type, v)) })
const withMeter = (label, fallback) => ({
  label,
  fallback,
  ids: (v, map) => (v?.meterId ? { ...v, meterId: map('shipkeeperMeters', v.meterId) } : v)
})
const set = (label, type) => ({ label, set: true, fallback: [], ids: (v, map) => v.map((id) => map(type, id)) })

/** Terms of a schedule. Intervals, units and a fixed anchor only make sense together. */
const TERMS = {
  title: value('title'),
  description: value('instructions', null),
  recurrence: value('how often it recurs')
}

/**
 * Every compared value. `fallback` is what a new record has before anyone sets
 * it. `ids` maps the identifiers inside a value.
 */
export const GROUPS = {
  shipkeeperSystems: { name: value('name'), parent: ref('parent system', 'shipkeeperSystems') },
  shipkeeperLocations: { name: value('name'), parent: ref('parent location', 'shipkeeperLocations') },
  shipkeeperParties: { kind: value('kind'), name: value('name') },
  shipkeeperDocuments: {
    title: value('title'),
    documentType: value('type'),
    edition: value('edition', null),
    party: ref('from or with', 'shipkeeperParties'),
    locator: value('where it is kept', null),
    /** Only for a text that can be edited, and null for any other document (D113). */
    readOnly: value('whether it is read only', null),
    /** The digest of such a text. The text itself is among the files of the workspace. */
    text: value('text', null)
  },
  shipkeeperModels: {
    manufacturer: value('manufacturer'),
    modelNumber: value('model number'),
    variant: value('variant', null),
    manuals: set('manuals', 'shipkeeperDocuments')
  },
  shipkeeperTemplates: {
    ...TERMS,
    sources: {
      label: 'sources',
      set: true,
      fallback: [],
      ids: (v, map) => v.map((s) => ({ ...s, documentId: map('shipkeeperDocuments', s.documentId) }))
    }
  },
  shipkeeperMeters: {
    name: value('name'),
    component: ref('equipment it measures', 'shipkeeperComponents'),
    quantity: value('what it measures'),
    source: value('where readings come from'),
    maxAge: value('age limit', null),
    offsets: value('counter changes', []),
    reading: value('current reading', null)
  },
  shipkeeperComponents: {
    name: value('name'),
    model: ref('model', 'shipkeeperModels'),
    parent: ref('part of', 'shipkeeperComponents'),
    location: ref('location', 'shipkeeperLocations'),
    systems: set('systems', 'shipkeeperSystems'),
    serialNumber: value('serial number', null),
    installedOn: value('installation date', null),
    notes: value('notes', null),
    links: value('links', []),
    /** Those about the unit itself (D128). The manuals are with its model. */
    documents: set('documents', 'shipkeeperDocuments'),
    lifecycle: value('status', { status: 'installed', removedOn: null })
  },
  shipkeeperDefinitions: {
    ...TERMS,
    meter: ref('meter', 'shipkeeperMeters'),
    calendarLeadDays: value('days of notice', 0),
    usageLead: value('usage notice', 0),
    readMeter: ref('meter to read', 'shipkeeperMeters'),
    reminder: value('whether it is a reminder to read that meter', false),
    category: value('category', null),
    severity: value('severity', null),
    priority: value('priority', 'normal'),
    start: withMeter('starting point', { choice: 'unresolved' }),
    paused: value('paused', false)
  },
  shipkeeperTasks: {
    title: value('title'),
    description: value('description', null),
    target: { label: 'what it is for', ids: (v, map) => (v?.id ? { ...v, id: map(TARGETS[v.kind], v.id) } : v) },
    parent: ref('step of', 'shipkeeperTasks'),
    category: value('category', null),
    severity: value('severity', null),
    priority: value('priority', 'normal'),
    assignee: ref('responsible', 'shipkeeperParties'),
    notes: value('notes', null),
    readMeter: ref('meter to read', 'shipkeeperMeters'),
    deadline: withMeter('deadline', null),
    lifecycle: value('state', { state: 'pending' }),
    serviceDate: value('service date', null),
    reading: withMeter('service reading', null),
    performer: ref('done by', 'shipkeeperParties'),
    serviceNotes: value('service notes', null),
    cost: value('cost', null),
    fixedDate: value('scheduled date it satisfied', null),
    evidence: set('supporting documents', 'shipkeeperDocuments')
  },
  shipkeeperIncidents: {
    title: value('title'),
    status: value('status', 'open'),
    /** The moment, or only the day. The day of a moment follows from it, and from the calendar of each server. */
    start: value('when it started', null),
    summary: value('what happened', null),
    /** The text and how sure anyone is of it only make sense together. */
    cause: value('cause', { certainty: 'unknown', text: null }),
    involved: { label: 'what is involved', set: true, fallback: [], ids: (v, map) => v.map((t) => ({ kind: t.kind, id: map(TARGETS[t.kind], t.id) })) },
    tasks: set('tasks and services', 'shipkeeperTasks'),
    documents: set('documents', 'shipkeeperDocuments')
  },
  shipkeeperIncidentNotes: {
    incident: ref('incident', 'shipkeeperIncidents'),
    title: value('title'),
    notedOn: value('date', null),
    /** The digest, as for a document. */
    text: value('text')
  }
}
/** Whether a record has a value. The priority of a task that ShipKeeper raised is read as normal, and is high as well (D125). */
export const has = (record, group, value) => same(value, record.values[group]) || (group === 'priority' && value === 'high' && record.info.raised === true)
/** Facts that exist only once a task is completed. */
export const SERVICE_GROUPS = ['serviceDate', 'reading', 'performer', 'serviceNotes', 'cost', 'fixedDate']
export const TERM_GROUPS = ['title', 'description', 'recurrence']

// Reading records from the API

function field(record, name, type) {
  // A missing field is unknown. Treating it as empty could clear a real value.
  if (record[name] === undefined) {
    throw new ToolkitError(`The server left ${name} out of ${LABELS[type][0]} ${record.id}, so its answer is incomplete. If it runs an older ShipKeeper, update it to the version that the other server runs`)
  }
  return record[name]
}

const quantityOf = ({ kind, unit, name }) => ({ kind, unit, name: name ?? null })
export const recurrenceOf = ({ calendar, usage }) => ({
  calendar: calendar && {
    kind: calendar.kind,
    interval: calendar.interval ?? null,
    unit: calendar.unit ?? null,
    firstDate: calendar.firstDate ?? null
  },
  usage: usage && { quantity: quantityOf(usage.quantity), interval: usage.interval }
})
const termsOf = (p) => ({ title: p.title, description: p.description, recurrence: recurrenceOf(p) })
/** A service with no known reading says the same thing whether or not a meter was bound at the time. */
const serviceReadingOf = (r) =>
  r === null || r.quality === 'unknown'
    ? null
    : { meterId: r.meterId, quality: r.quality, physical: r.physicalReading, cumulative: r.cumulativeReading }
const startOf = (i) =>
  i.choice === 'baseline'
    ? {
        choice: i.choice,
        date: i.date,
        dateQuality: i.date === null ? null : i.dateQuality,
        meterId: i.meterId,
        usage: i.cumulativeReading,
        usageQuality: i.cumulativeReading === null ? null : i.usageQuality
      }
    : { choice: i.choice }
const offsetOf = (o) =>
  o.kind === 'adjustment'
    ? { kind: o.kind, effectiveAt: o.effectiveAt, reason: o.reason, offset: o.offset }
    : { kind: o.kind, effectiveAt: o.effectiveAt, reason: o.reason, finalCumulative: o.finalCumulative, initialPhysical: o.initialPhysical }

/**
 * The service whose own evidence a schedule's review is about. After an undo the
 * review names a later service too, but only as the one that covers the work.
 */
export const serviceUnderReview = (conflict) =>
  conflict?.proposedService?.input.id ?? (conflict?.cause === 'correction' ? conflict.serviceTaskId : null) ?? null

const dueOf = (due) => due && { date: due.date ?? null, meterId: due.meterId ?? null, usage: due.usage ?? null, dueNow: Boolean(due.dueNowAt) }

/** When Signal K last showed the same number, if that was later. */
const confirmed = ({ confirmedAt }) => (confirmedAt ? { confirmedAt } : {})

const PARSERS = {
  shipkeeperSystems: (f) => ({ values: { name: f('name'), parent: f('parentSystemId') } }),
  shipkeeperLocations: (f) => ({ values: { name: f('name'), parent: f('parentLocationId') } }),
  shipkeeperParties: (f) => ({ values: { kind: f('kind'), name: f('displayName') } }),
  shipkeeperDocuments: (f) => ({
    values: { title: f('title'), documentType: f('type'), edition: f('documentRevision'), party: f('partyId'), locator: f('locator'), readOnly: f('readOnly'), text: f('memoId') === null ? null : f('contentDigest') },
    info: {
      sourceKind: f('sourceKind'),
      filename: f('originalFilename'),
      mediaType: f('mediaType'),
      length: f('byteLength'),
      digest: f('contentDigest'),
      memoId: f('memoId'),
      /** False if the server has lost the stored file. */
      available: f('available')
    }
  }),
  shipkeeperModels: (f, { links }) => ({
    values: {
      manufacturer: f('manufacturer'),
      modelNumber: f('modelNumber'),
      variant: f('variant'),
      manuals: links.map((l) => l.documentId)
    },
    info: { templateIds: f('templateIds') }
  }),
  shipkeeperTemplates: (f, { links }) => ({
    values: { ...termsOf(f('procedure')), sources: links.map((l) => ({ documentId: l.documentId, section: l.section })) },
    info: { modelId: f('modelId') }
  }),
  shipkeeperMeters: (f, { offsets, observations }) => {
    const current = observations.find((o) => o.id === f('currentObservationId'))
    return {
      values: {
        name: f('displayName'),
        component: f('componentId'),
        quantity: quantityOf(f('quantity')),
        source: { mode: f('sourceMode'), path: f('path') },
        maxAge: f('maxAgeSeconds'),
        offsets: offsets.map(offsetOf),
        // Live samples belong to the server that received them.
        reading: current?.source === 'manual' ? { physical: current.physicalReading, observedAt: current.observedAt } : null
      },
      info: {
        periods: offsets.map((o) => ({ id: o.id, offset: o.offset, effectiveAt: o.effectiveAt })),
        observations: observations
          .filter((o) => o.status === 'accepted')
          .map((o) => ({ physical: o.physicalReading, observedAt: o.observedAt, source: o.source, period: o.offsetId, total: o.cumulativeReading, ...confirmed(o) }))
          .reverse(),
        /** Readings that wait for someone to say which counter they came from. */
        waiting: observations
          .filter((o) => o.status === 'held')
          .map((o) => ({ id: o.id, physical: o.physicalReading, observedAt: o.observedAt, source: o.source, ...confirmed(o) }))
          .reverse(),
        physical: f('physicalReading'),
        observedAt: f('observedAt'),
        reviewPending: f('reviewPending')
      }
    }
  },
  shipkeeperComponents: (f) => ({
    values: {
      name: f('displayName'),
      model: f('modelId'),
      parent: f('parentComponentId'),
      location: f('locationId'),
      systems: f('systemIds'),
      serialNumber: f('serialNumber'),
      installedOn: f('installedOn'),
      notes: f('notes'),
      links: f('links').map(({ kind, target, label }) => ({ kind, target, label: label ?? null })),
      documents: f('documentIds'),
      lifecycle: { status: f('status'), removedOn: f('removedOn') }
    },
    info: { replacesId: f('replacesId') }
  }),
  shipkeeperDefinitions: (f) => ({
    values: {
      ...(f('templateId') === null ? termsOf(f('procedure')) : {}),
      meter: f('meterId'),
      calendarLeadDays: f('calendarLeadDays'),
      usageLead: f('usageLead'),
      readMeter: f('readingMeterId'),
      reminder: f('completedByReading'),
      category: f('category'),
      severity: f('severity'),
      priority: f('priority'),
      start: startOf(f('schedule').initial),
      ...(f('status') === 'retired' ? {} : { paused: f('status') === 'suspended' })
    },
    info: {
      actualId: f('id'),
      templateId: f('templateId'),
      target: f('target'),
      retired: f('status') === 'retired',
      title: f('procedure').title,
      /** The next date of a schedule with fixed dates. */
      nextFixedDate: f('schedule').nextFixedDate,
      skipped: f('schedule').calendarAfterSkip !== null || f('schedule').usageAfterSkip !== null,
      underReview: f('schedule').conflict !== null,
      /** What that review is about, as the owner sees it in a question. */
      review: f('schedule').conflict && { cause: f('schedule').conflict.cause, due: dueOf(f('schedule').conflict.proposedDue) },
      /** The service behind that review, entered or corrected. */
      reviewOf: serviceUnderReview(f('schedule').conflict)
    }
  }),
  shipkeeperTasks: (f) => {
    const state = f('state')
    const completion = f('completion')
    const due = f('due')
    const scheduled = f('occurrenceId') !== null
    return {
      values: {
        title: f('title'),
        description: f('description'),
        target: f('target').kind === 'vessel' ? { kind: 'vessel' } : { kind: f('target').kind, id: f('target').id },
        parent: f('parentTaskId'),
        category: f('category'),
        severity: f('severity'),
        // What ShipKeeper raised by itself (D125) is nobody's edit, on whichever side it is.
        priority: f('priorityRaised') ? 'normal' : f('priority'),
        assignee: f('assigneeId'),
        notes: f('notes'),
        // What to read matters only until the work is closed, and can't change after that.
        ...(['pending', 'returned'].includes(state) ? { readMeter: f('readingMeterId') } : {}),
        // The due points of scheduled work follow from its schedule.
        deadline: scheduled || due === null ? null : { date: due.date ?? null, meterId: due.meterId ?? null, usage: due.usage ?? null },
        // Only a skip or suspension says something about the schedule.
        lifecycle: state === 'canceled' ? { state, action: ['skip', 'suspend'].includes(f('cancellation').action) ? f('cancellation').action : null, reason: f('cancellation').reason } : { state },
        evidence: f('documentIds'),
        ...(completion
          ? {
              serviceDate: { date: completion.serviceDate, quality: completion.dateQuality },
              reading: serviceReadingOf(completion.reading),
              performer: completion.performerId,
              serviceNotes: completion.notes,
              cost: completion.cost === null ? null : { amount: completion.cost, currency: completion.currency },
              fixedDate: completion.fixedDate
            }
          : {})
      },
      info: {
        definitionId: f('definitionId'),
        followUpOf: f('followUpOfTaskId'),
        scheduled,
        backfilled: f('backfilled'),
        raised: f('priorityRaised') !== null,
        /** When open work is due, as the owner sees it in a question about it. */
        due: dueOf(due),
        /** Set if the reading came from the meter's own records, which keep their counter. */
        observation: completion?.reading?.observationId ?? null,
        /** The documents that reopening this work would unlink. Others were there before it was done. */
        evidenceIds: f('evidenceIds'),
        canceledBy: f('cancellation')?.action ?? null
      }
    }
  },
  shipkeeperIncidents: (f) => ({
    values: {
      title: f('title'),
      status: f('status'),
      start: startOfIncident(f('startedAt'), f('startedOn')),
      summary: f('summary'),
      cause: { certainty: f('causeCertainty'), text: f('cause') },
      involved: f('targets').map(({ kind, id }) => ({ kind, id })),
      tasks: f('taskIds'),
      documents: f('documentIds')
    },
    /** By the calendar of the server, also for a moment. */
    info: { day: f('startedOn') }
  }),
  shipkeeperIncidentNotes: (f, { incidentId, position, digest, length }) => ({
    values: { incident: incidentId, title: f('title'), notedOn: f('notedOn'), text: digest },
    /** `position` is its place among the notes of its incident. */
    info: { memoId: f('memoId'), position, digest, length }
  })
}
export const startOfIncident = (at, on) => (at ? { at } : on ? { on } : null)

export function parseRecord(type, record, extras = {}) {
  const { values, info = {} } = PARSERS[type]((name) => field(record, name, type), extras)
  return { type, id: record.id, revision: field(record, 'revision', type), values: sortSets(type, values), info }
}

const sortKey = (item) => (typeof item === 'string' ? item : item.kind ? `${item.kind}|${item.id}` : `${item.documentId}|${item.section ?? ''}`)
const sortSet = (items) =>
  [...new Map(items.map((i) => [sortKey(i), i])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, i]) => i)
function sortSets(type, values) {
  for (const [name, group] of Object.entries(GROUPS[type])) if (group.set && values[name]) values[name] = sortSet(values[name])
  return values
}
/** Items of a that are not in b. */
export const setDifference = (a, b) => {
  const other = new Set(b.map(sortKey))
  return a.filter((i) => !other.has(sortKey(i)))
}
export const setUnion = (a, b) => sortSet([...a, ...b])

/** The settings of a schedule that its terms or its meter can make useless. */
export const SETTINGS = ['meter', 'calendarLeadDays', 'usageLead', 'start']
/**
 * A schedule's settings without what its terms, or its meter, have no use for.
 * ShipKeeper keeps such leftovers when an interval goes away, and ignores them,
 * but refuses them from anyone else. So they are never compared or sent.
 * @param recurrence its terms
 * @param quantityOf what a meter counts, if that is known
 * @param meter the one the schedule has, which a starting reading must be from
 */
export function withoutLeftovers(values, recurrence, quantityOf, meter = values.meter) {
  if (!recurrence) return values
  const { calendar, usage } = recurrence
  const counts = (id) => Boolean(usage && id) && same(quantityOf(id) ?? usage.quantity, usage.quantity)
  const result = { ...values }
  if (values.meter && !counts(values.meter)) result.meter = null
  if (values.calendarLeadDays && !calendar) result.calendarLeadDays = 0
  if (values.usageLead && !usage) result.usageLead = 0
  const { start } = values
  if (start?.choice === 'baseline') {
    const hasDate = start.date != null && calendar?.kind === 'elapsed'
    const hasUsage = start.usage != null && start.meterId === meter && counts(meter)
    result.start = !hasDate && !hasUsage ? { choice: 'unresolved' } : {
      ...start,
      ...(hasDate ? {} : { date: null, dateQuality: null }),
      ...(hasUsage ? {} : { meterId: null, usage: null, usageQuality: null })
    }
  }
  return result
}
/** Every fixed date up to one past the given date. Short months use their last day. */
export function fixedDates(rule, through) {
  const [year, month, day] = rule.firstDate.split('-').map(Number)
  const stride = rule.kind === 'fixedMonthly' ? 1 : 12
  const dates = []
  for (let n = 0; dates.length < 5000; n++) {
    const index = year * 12 + month - 1 + n * stride
    const [y, m] = [Math.floor(index / 12), (index % 12) + 1]
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    dates.push(`${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`)
    if (dates.at(-1) > through) break
  }
  return dates
}

/**
 * The date a service satisfied, under the terms its schedule has now. One from
 * earlier terms counts on in ShipKeeper, but can't be entered again. Then the last
 * date of the present terms by that time stands for it, with the same next date.
 */
export function usableFixedDate(date, serviceDate, recurrence) {
  if (!date || !recurrence) return date
  const { calendar } = recurrence
  if (!calendar || calendar.kind === 'elapsed') return null
  const dates = fixedDates(calendar, date)
  if (dates.includes(date)) return date
  const through = serviceDate > date ? serviceDate : date
  return fixedDates(calendar, through).findLast((d) => d <= through) ?? null
}
/** Every schedule and service of one dataset without leftovers from earlier terms. */
export function tidied({ records, ...rest }) {
  const quantityOf = (id) => records.shipkeeperMeters[id]?.values.quantity
  const termsOf = (d) => d && (d.values.recurrence ?? records.shipkeeperTemplates[d.info.templateId]?.values.recurrence)
  const each = (type, change) => Object.fromEntries(Object.entries(records[type]).map(([id, r]) => [id, { ...r, values: change(r) }]))
  return {
    ...rest,
    records: {
      ...records,
      shipkeeperDefinitions: each('shipkeeperDefinitions', (d) => withoutLeftovers(d.values, termsOf(d), quantityOf)),
      shipkeeperTasks: each('shipkeeperTasks', ({ values, info }) => (values.fixedDate ? { ...values, fixedDate: usableFixedDate(values.fixedDate, values.serviceDate?.date, termsOf(records.shipkeeperDefinitions[info.definitionId])) } : values))
    }
  }
}

// Moving a record between ID spaces

/** Rewrites every identifier in a record with `map(type, id)`. */
export function mapRecord(record, map) {
  const { type, info } = record
  const values = {}
  for (const [name, v] of Object.entries(record.values)) {
    const group = GROUPS[type][name]
    values[name] = v === undefined || !group.ids ? v : group.ids(v, map)
  }
  const links = {
    modelId: 'shipkeeperModels',
    replacesId: 'shipkeeperComponents',
    templateId: 'shipkeeperTemplates',
    definitionId: 'shipkeeperDefinitions',
    followUpOf: 'shipkeeperTasks'
  }
  const mapped = { ...info }
  for (const [name, linked] of Object.entries(links)) if (info[name] != null) mapped[name] = map(linked, info[name])
  if (info.templateIds) mapped.templateIds = info.templateIds.map((id) => map('shipkeeperTemplates', id))
  if (info.evidenceIds) mapped.evidenceIds = info.evidenceIds.map((id) => map('shipkeeperDocuments', id))
  if (info.due?.meterId) mapped.due = { ...info.due, meterId: map('shipkeeperMeters', info.due.meterId) }
  if (info.review?.due?.meterId) mapped.review = { ...info.review, due: { ...info.review.due, meterId: map('shipkeeperMeters', info.review.due.meterId) } }
  if (info.target?.id) mapped.target = { ...info.target, id: map(TARGETS[info.target.kind], info.target.id) }
  return { ...record, id: map(type, record.id), values: sortSets(type, values), info: mapped }
}

/** Every other record this one refers to, as type and ID pairs. */
export function references(record) {
  const found = []
  mapRecord(record, (type, id) => {
    if (type !== record.type || id !== record.id) found.push([type, id])
    return id
  })
  return found
}
