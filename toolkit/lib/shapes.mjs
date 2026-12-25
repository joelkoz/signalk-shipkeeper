// Checks a value the owner typed into decisions.json. A value in the wrong form
// could otherwise clear the one it was meant to correct.
import { LINK_KINDS, linkProblems } from './links.mjs'
import { isDate } from './util.mjs'

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v) => (typeof v === 'string' && v.trim() ? null : 'Use some text in quotes')
const date = (v) => (isDate(v) ? null : 'Use a date such as "2026-05-01"')
const whole = (v) => (Number.isInteger(v) && v >= 0 ? null : 'Use a whole number')
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? null : 'Use a number')
const oneOf = (...choices) => (v) => (choices.includes(v) ? null : `Use one of ${choices.map((c) => JSON.stringify(c)).join(', ')}`)
const orNull = (check) => (v, known) => (v === null ? null : check(v, known))
const record = (type) => (v, known) => (typeof v === 'string' && known(type, v) ? null : 'Use the ID of an existing record')
/** Exactly these members, each in its own form. */
const object = (members, rule) => (v, known) => {
  const form = `Use the same form as the other values: ${Object.keys(members).join(', ')}`
  if (!isObject(v) || Object.keys(v).some((k) => !Object.hasOwn(members, k))) return form
  for (const [name, check] of Object.entries(members)) {
    if (v[name] === undefined) return form
    const problem = check(v[name], known)
    if (problem) return `${name}: ${problem}`
  }
  return rule?.(v) ?? null
}
const QUALITY = oneOf('actual', 'estimated')
const CATEGORY = orNull(oneOf('maintenance', 'repair', 'inspection', 'upgrade', 'administrative'))
const SEVERITY = orNull(oneOf('cosmetic', 'minor', 'major', 'critical'))
const PRIORITY = oneOf('low', 'normal', 'high', 'urgent')
const quantity = object({ kind: oneOf('runtime', 'distance', 'cycles', 'volume', 'custom'), unit: text, name: orNull(text) })
const positive = (check) => (v) => check(v) ?? (v > 0 ? null : 'Must be more than zero')
const recurrence = object(
  {
    calendar: orNull(
      object(
        { kind: oneOf('elapsed', 'fixedMonthly', 'fixedAnnual'), interval: orNull(positive(whole)), unit: orNull(oneOf('day', 'week', 'month', 'year')), firstDate: orNull(date) },
        (c) => (c.kind === 'elapsed' ? c.interval !== null && c.unit !== null && c.firstDate === null : c.interval === null && c.unit === null && c.firstDate !== null) ? null : 'An elapsed interval has an interval and unit. A fixed one has only firstDate.'
      )
    ),
    usage: orNull(object({ quantity, interval: positive(amount) }))
  },
  (r) => (r.calendar || r.usage ? null : 'Give a calendar or a usage interval')
)
/** Only a review aboard can leave a reading without one, so it can't be typed. */
const total = (v) => (v === null ? 'Give the total, which is the counter reading plus what earlier counters added. To leave the reading as it is aboard, choose vessel' : amount(v))
/** As the server stores them, so that what comes back can be compared with it. */
const exact = (v) => text(v) ?? (v === v.trim() ? null : 'Leave out the spaces around it')
const link = object({ kind: oneOf(...LINK_KINDS), target: exact, label: orNull(exact) })
const links = (v, known) => {
  if (!Array.isArray(v)) return 'Use a list of links, or [] for none'
  return v.map((l) => link(l, known)).find(Boolean) ?? linkProblems(v)[0]?.message ?? null
}
/** What an incident says in short. Longer texts belong in a note. */
const short = (v) => exact(v) ?? (v.length > 4000 ? 'Use at most 4,000 characters' : null)
/** As the server writes it, so that what comes back can be compared with it. */
const instant = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v ? null : 'Use a moment such as "2026-05-01T09:00:00.000Z"')
const terms = { title: text, description: orNull(text), recurrence }

const SHAPES = {
  shipkeeperSystems: { name: text, parent: orNull(record('shipkeeperSystems')) },
  shipkeeperLocations: { name: text, parent: orNull(record('shipkeeperLocations')) },
  shipkeeperParties: { kind: oneOf('person', 'organization'), name: text },
  shipkeeperDocuments: { title: text, documentType: text, edition: orNull(text), party: orNull(record('shipkeeperParties')), locator: text },
  shipkeeperModels: { manufacturer: text, modelNumber: text, variant: orNull(text) },
  shipkeeperTemplates: terms,
  shipkeeperMeters: { name: text, component: record('shipkeeperComponents'), maxAge: orNull(positive(whole)) },
  shipkeeperComponents: {
    name: text,
    parent: orNull(record('shipkeeperComponents')),
    location: record('shipkeeperLocations'),
    serialNumber: orNull(text),
    installedOn: orNull(date),
    notes: orNull(text),
    links
  },
  shipkeeperDefinitions: { ...terms, meter: orNull(record('shipkeeperMeters')), calendarLeadDays: whole, usageLead: amount, readMeter: orNull(record('shipkeeperMeters')), category: CATEGORY, severity: SEVERITY, priority: PRIORITY },
  shipkeeperTasks: {
    title: text,
    description: orNull(text),
    parent: orNull(record('shipkeeperTasks')),
    category: CATEGORY,
    severity: SEVERITY,
    priority: PRIORITY,
    assignee: orNull(record('shipkeeperParties')),
    notes: orNull(text),
    readMeter: orNull(record('shipkeeperMeters')),
    serviceDate: object({ date: orNull(date), quality: oneOf('actual', 'estimated', 'unknown') }, (v) =>
      (v.date === null) === (v.quality === 'unknown') ? null : 'An unknown date is null, and only then'
    ),
    reading: orNull(object({ meterId: record('shipkeeperMeters'), quality: QUALITY, physical: amount, cumulative: total })),
    performer: orNull(record('shipkeeperParties')),
    serviceNotes: orNull(text),
    cost: orNull(
      object({
        amount: (v) => (typeof v === 'string' && /^\d{1,12}(\.\d{1,4})?$/.test(v) ? null : 'Use an amount in quotes, such as "250.00"'),
        currency: (v) => (Intl.supportedValuesOf('currency').includes(v) ? null : 'Use a currency code such as "USD"')
      })
    )
  },
  shipkeeperIncidents: {
    title: exact,
    status: oneOf('open', 'watching', 'closed'),
    start: orNull((v) => (isObject(v) && Object.keys(v).length === 1 && ((v.at && instant(v.at) === null) || (v.on && date(v.on) === null)) ? null : 'Use {"at": "2026-05-01T09:00:00.000Z"} for a moment, or {"on": "2026-05-01"} for a day')),
    summary: orNull(short),
    cause: object({ certainty: oneOf('unknown', 'suspected', 'confirmed'), text: orNull(short) }, (v) => ((v.text === null) === (v.certainty === 'unknown') ? null : 'An unknown cause has no text, and any other needs one'))
  },
  shipkeeperIncidentNotes: { incident: record('shipkeeperIncidents'), title: exact, notedOn: orNull(date) }
}

/** Whether an owner can supply a value of their own for this. */
export const takesValue = (type, group) => Boolean(SHAPES[type]?.[group])

/** What is wrong with a value, or null. `known(type, id)` says whether a record exists. */
export function shapeProblem(type, group, value, known) {
  if (value === undefined) return 'Add the value to use'
  return SHAPES[type][group](value, known)
}
