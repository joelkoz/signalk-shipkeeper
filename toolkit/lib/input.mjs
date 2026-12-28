// Reads the owner's setup.json, reports everything wrong with it at once, and
// turns it into the records the API would hold.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, extname, isAbsolute, join } from 'node:path'
import { Ajv } from 'ajv'
import formats from 'ajv-formats'
import { linkProblems } from './links.mjs'
import { emptyDataset } from './dataset.mjs'
import { TYPES, fixedDates, inheritedId, recurrenceOf, setUnion, startOfIncident } from './model.mjs'
import { convert, storedQuantity, unitsFor } from './units.mjs'
import { ToolkitError, digestFile, isDate, isInside, readJson, same, tidy, writeText } from './util.mjs'

const MAX_FILE = 250 * 1024 * 1024
/** Of a text that can be edited. The server has the same limit. */
const MAX_TEXT = 1024 * 1024
const MEDIA_TYPES = {
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.html': 'text/html',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.heic': 'image/heic', '.webp': 'image/webp', '.gif': 'image/gif',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet'
}
/** Each list, the collection it fills and the fields that name other records. */
const LISTS = {
  systems: { type: 'shipkeeperSystems', refs: { parent: 'systems' } },
  locations: { type: 'shipkeeperLocations', refs: { parent: 'locations' } },
  parties: { type: 'shipkeeperParties', refs: {} },
  documents: { type: 'shipkeeperDocuments', refs: { party: 'parties' } },
  models: { type: 'shipkeeperModels', refs: { manuals: 'documents' } },
  recommendations: { type: 'shipkeeperTemplates', refs: { model: 'models' } },
  meters: { type: 'shipkeeperMeters', refs: { component: 'components' } },
  components: { type: 'shipkeeperComponents', refs: { model: 'models', parent: 'components', location: 'locations', systems: 'systems', replaces: 'components', documents: 'documents' } },
  schedules: { type: 'shipkeeperDefinitions', refs: { component: 'components', recommendation: 'recommendations', meter: 'meters', readMeter: 'meters' } },
  services: { type: 'shipkeeperTasks', refs: { schedule: 'schedules', performer: 'parties', assignee: 'parties', documents: 'documents', partOf: ['services', 'tasks'], followUpOf: 'services' } },
  tasks: { type: 'shipkeeperTasks', refs: { readMeter: 'meters', assignee: 'parties', documents: 'documents', partOf: ['services', 'tasks'], followUpOf: 'services' } },
  incidents: { type: 'shipkeeperIncidents', refs: { involved: ['components', 'systems', 'locations'], tasks: ['services', 'tasks'], documents: 'documents' } },
  observations: { refs: { meter: 'meters', component: 'components' } },
  questions: { refs: {} }
}
const TARGETS = { component: 'components', system: 'systems', location: 'locations' }

/**
 * The notes of every incident. A key counts only within its incident, so the
 * toolkit knows a note by both.
 */
export const notesIn = (data) =>
  (Array.isArray(data.incidents) ? data.incidents : []).flatMap((incident) => (Array.isArray(incident?.notes) ? incident.notes : []).map((note, index) => ({ ...note, key: `${incident.key}/${note.key}`, incident, index })))

export const loadInput = (workspace) => readJson(workspace.inputFile)

/**
 * The key of the meter a schedule uses: the one it names, or else the one of its
 * kind on its unit or the closest unit above it, as the server binds it (D84).
 * `list` gives the entries of a list of the file.
 */
export function meterKeyOf(list, s) {
  if (s.meter !== undefined) return s.meter
  const terms = s.recommendation ? list('recommendations').find((r) => r.key === s.recommendation) : s
  const quantity = terms?.usage?.quantity
  const unitKey = s.component ?? (s.target?.kind === 'component' ? s.target.key : undefined)
  if (!quantity?.kind || !unitKey) return undefined
  const kind = JSON.stringify(storedQuantity(quantity))
  const seen = new Set()
  for (let c = list('components').find((x) => x.key === unitKey); c && !seen.has(c.key); c = list('components').find((x) => x.key === c.parent)) {
    seen.add(c.key)
    const own = list('meters').find((m) => m.component === c.key && m.quantity?.kind && JSON.stringify(storedQuantity(m.quantity)) === kind)
    if (own) return own.key
  }
  return undefined
}
/** The calendar date at an instant, where the sandbox keeps its calendar. */
const localDate = (date, timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
const zoneOf = (workspace) => workspace.read('sandbox.json', {}).current?.timeZone

let schemaCheck
function checkSchema(data) {
  if (!schemaCheck) {
    const ajv = new Ajv({ allErrors: true, strict: false, verbose: false })
    ;(formats.default ?? formats)(ajv, ['uuid'])
    ajv.addFormat('date', isDate)
    ajv.addFormat('instant', (t) => /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(t) && isDate(t.slice(0, 10)) && !Number.isNaN(Date.parse(t)))
    schemaCheck = ajv.compile(JSON.parse(readFileSync(new URL('../setup.schema.json', import.meta.url), 'utf8')))
  }
  return schemaCheck(data) ? [] : schemaCheck.errors
}

/** A copy without the values that have the wrong form, so that the other rules can still be checked. */
function wellFormed(data, errors) {
  const copy = structuredClone(data)
  for (const e of errors) {
    if (['required', 'additionalProperties', 'anyOf'].includes(e.keyword)) continue
    const path = e.instancePath.slice(1).split('/').filter(Boolean)
    const last = path.pop()
    const parent = path.reduce((v, k) => v?.[k], copy)
    if (last === undefined || !parent || typeof parent !== 'object') continue
    // A key in an unusual form still names its record.
    if (last === 'key' && typeof parent.key === 'string' && path.length === 2) continue
    if (Array.isArray(parent)) parent[last] = undefined
    else delete parent[last]
  }
  // Members that are missing altogether were reported, and empty list items hold nothing to check.
  return JSON.parse(JSON.stringify(copy), (_, v) => (Array.isArray(v) ? v.filter((x) => x !== null) : v))
}

/** Every problem in the input, each with the record and field it concerns. Writes nothing. */
export function validateInput(data, workspace) {
  const problems = []
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [{ key: 'setup.json', field: '', message: 'Must be an object' }]
  const related = (a, b) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
  const malformed = []
  const problem = (record, field, message) => {
    const key = typeof record === 'string' ? record : record.key
    // One mistake in the form of a value is enough to report about it.
    if (malformed.some((m) => m.key === key && related(m.field, field))) return
    if (!problems.some((p) => p.key === key && p.field === field && p.message === message)) problems.push({ key, field, message })
  }
  const schemaProblems = checkSchema(data)
  for (const e of schemaProblems) {
    if (e.keyword === 'anyOf') continue
    const [list, index, ...rest] = e.instancePath.slice(1).split('/')
    const record = data[list]?.[index]
    const key = typeof record?.key === 'string' ? record.key : index === undefined ? 'setup.json' : `${list}[${index}]`
    const field = [...(index === undefined && list ? [list] : rest), e.params.missingProperty ?? e.params.additionalProperty].filter(Boolean).join('.')
    const message =
      e.keyword === 'required' ? 'This is required'
      : e.keyword === 'additionalProperties' ? 'Unknown field'
      : e.keyword === 'enum' ? `Must be one of ${e.params.allowedValues.join(', ')}`
      : e.params.format === 'date' ? 'Must be a real date, as YYYY-MM-DD'
      : e.params.format === 'instant' ? 'Must be a date and time with a time zone, such as 2026-05-01T09:00:00Z'
      : e.keyword === 'pattern' && e.params.pattern === '\\S' ? 'Must not be empty'
      : e.keyword === 'type' && e.params.type === 'null' ? null
      : `Is not valid: ${e.message}`
    if (message) problem(key, field, message)
  }
  malformed.push(...problems)
  data = wellFormed(data, schemaProblems)

  const list = (name) => (Array.isArray(data[name]) ? data[name].filter((r) => r && typeof r === 'object' && typeof r.key === 'string') : [])
  const index = new Map()
  for (const name of Object.keys(LISTS)) {
    for (const record of list(name)) {
      if (index.has(record.key)) problem(record, 'key', `Also used in ${index.get(record.key).list}. Every key must be unique.`)
      else index.set(record.key, { list: name, record })
    }
  }
  const ids = new Map()
  for (const record of Object.keys(LISTS).flatMap(list)) {
    if (!record.id) continue
    if (record.recommendation) problem(record, 'id', 'An inherited schedule is found by its component and recommendation')
    else if (ids.has(record.id)) problem(record, 'id', `${ids.get(record.id)} already has this ID. One record can't be two things.`)
    else ids.set(record.id, record.key)
  }
  for (const { id, key, incident, index: at } of notesIn(data)) {
    if (!id) continue
    if (ids.has(id)) problem(incident, `notes.${at}.id`, `${ids.get(id)} already has this ID. One record can't be two things.`)
    else ids.set(id, key)
  }
  const find = (name, key) => (index.get(key)?.list === name ? index.get(key).record : undefined)
  const refer = (record, field, key, names) => {
    if (key == null || typeof key !== 'string') return undefined
    const wanted = [names].flat()
    const found = index.get(key)
    if (!found) problem(record, field, `There is no ${wanted.join(' or ')} record with the key ${key}`)
    else if (!wanted.includes(found.list)) problem(record, field, `${key} is in ${found.list}, not ${wanted.join(' or ')}`)
    else return found.record
    return undefined
  }
  const document = (record, field, key) => {
    if (refer(record, field, key, 'documents')?.private) problem(record, field, `${key} is private, so it can't be linked. Use it under source instead.`)
  }
  for (const [name, { refs }] of Object.entries(LISTS)) {
    for (const record of list(name)) {
      for (const [field, names] of Object.entries(refs)) {
        for (const key of [record[field]].flat()) names === 'documents' ? document(record, field, key) : refer(record, field, key, names)
      }
      for (const s of Array.isArray(record.source) ? record.source : []) refer(record, 'source.document', s?.document, 'documents')
      if (record.target?.kind && record.target.kind !== 'vessel') {
        if (!record.target.key) problem(record, 'target.key', 'This is required')
        else refer(record, 'target.key', record.target.key, TARGETS[record.target.kind])
      } else if (record.target?.key) problem(record, 'target.key', 'The vessel needs no key')
    }
  }
  for (const r of list('recommendations')) for (const s of r.sources ?? []) document(r, 'sources.document', s?.document)
  for (const q of list('questions')) if (q.about && !index.has(q.about)) problem(q, 'about', `There is no record with the key ${q.about}`)

  const loops = (names, field) => {
    for (const record of names.flatMap(list)) {
      const seen = new Set()
      let next = record
      while (next && !seen.has(next.key)) {
        seen.add(next.key)
        next = names.map((n) => find(n, next[field])).find(Boolean)
      }
      if (next?.key === record.key) problem(record, field, `This goes round in a circle: ${[...seen, record.key].join(' > ')}`)
    }
  }
  for (const [names, field] of [[['systems'], 'parent'], [['locations'], 'parent'], [['components'], 'parent'], [['components'], 'replaces'], [['services', 'tasks'], 'partOf'], [['services', 'tasks'], 'followUpOf']]) loops(names, field)
  // A job can only follow a finished one, and is finished after its steps. A step is entered after the job it belongs to.
  const jobs = ['services', 'tasks'].flatMap(list)
  const before = (at) => {
    const [state, key] = [at.slice(0, 4), at.slice(5)]
    const job = jobs.find((j) => j.key === key)
    if (state === 'done') return [`open ${key}`, ...jobs.filter((j) => j.partOf === key).map((j) => `done ${j.key}`)]
    return [...(job?.partOf ? [`open ${job.partOf}`] : []), ...(job?.followUpOf ? [`done ${job.followUpOf}`] : [])]
  }
  for (const job of jobs) {
    if (!job.followUpOf || problems.some((p) => p.key === job.key && ['partOf', 'followUpOf'].includes(p.field))) continue
    const seen = new Set([`done ${job.followUpOf}`])
    for (const at of seen) for (const next of before(at)) seen.add(next)
    if (seen.has(`open ${job.key}`)) problem(job, 'followUpOf', `${job.followUpOf} can't be finished before this, because this is one of its steps, or comes before one. Take out partOf or followUpOf.`)
  }

  const zone = zoneOf(workspace)
  const today = localDate(new Date(), zone)
  const notFuture = (record, field, date) => {
    if (typeof date === 'string' && isDate(date) && date > today) problem(record, field, 'Cannot be in the future')
  }
  const usable = (quantity) => quantity?.kind && (quantity.kind !== 'custom' || (quantity.unit && quantity.name))
  const amount = (record, field, quantity, measure, { positive = false } = {}) => {
    if (!measure || typeof measure.value !== 'number' || typeof measure.unit !== 'string' || !usable(quantity)) return null
    const value = convert(quantity, measure.value, measure.unit)
    if (value === null) problem(record, `${field}.unit`, `${measure.unit} does not measure ${quantity.kind}. Use ${unitsFor(quantity).join(', ')}.`)
    else if (quantity.kind === 'cycles' && !Number.isInteger(value)) problem(record, `${field}.value`, 'Must be a whole number')
    else if (positive && value <= 0) problem(record, `${field}.value`, 'Must be more than zero')
    return value
  }
  const checkQuantity = (record, field, quantity) => {
    if (!quantity?.kind) return
    for (const part of ['name', 'unit']) {
      if (quantity.kind === 'custom' && !quantity[part]) problem(record, `${field}.${part}`, 'A custom quantity needs this')
      if (quantity.kind !== 'custom' && quantity[part]) problem(record, `${field}.${part}`, 'Only a custom quantity has this. Give units with each amount.')
    }
  }
  const checkTerms = (record) => {
    const { calendar, usage } = record
    if (!calendar && !usage) problem(record, 'calendar', 'Give a calendar or a usage interval')
    if (calendar?.kind === 'elapsed') {
      for (const part of ['interval', 'unit']) if (!calendar[part]) problem(record, `calendar.${part}`, 'An elapsed interval needs this')
      if (calendar.firstDate) problem(record, 'calendar.firstDate', 'Only a fixed schedule has a first date')
    } else if (calendar?.kind) {
      if (!calendar.firstDate) problem(record, 'calendar.firstDate', 'A fixed schedule needs its first date')
      for (const part of ['interval', 'unit']) if (calendar[part]) problem(record, `calendar.${part}`, 'Only an elapsed interval has this')
    }
    if (usage) {
      checkQuantity(record, 'usage.quantity', usage.quantity)
      amount(record, 'usage.interval', usage.quantity, usage.interval, { positive: true })
    }
  }

  for (const d of list('documents')) {
    if (d.file && d.locator) problem(d, 'locator', 'Give either a file or a locator, not both')
    if (!d.file && !d.locator && !d.private) problem(d, 'file', 'Give a file to upload, or a locator that says where it is')
    if (typeof d.file === 'string') {
      const found = attachment(workspace, d.file)
      if (found.problem) problem(d, 'file', found.problem)
    }
  }
  list('recommendations').forEach(checkTerms)

  const measured = new Map()
  for (const m of list('meters')) {
    checkQuantity(m, 'quantity', m.quantity)
    // A unit has at most one meter of each kind (D17).
    if (m.component && usable(m.quantity)) {
      const kind = `${m.component}|${JSON.stringify(storedQuantity(m.quantity))}`
      if (measured.has(kind)) problem(m, 'component', `${measured.get(kind)} already measures this on ${m.component}`)
      else measured.set(kind, m.key)
    }
    if (m.sourceMode === 'manual' && m.path) problem(m, 'path', 'A manual meter has no Signal K path')
    if (m.sourceMode && m.sourceMode !== 'manual') {
      if (!m.path) problem(m, 'path', 'A connected meter needs its Signal K path')
      else if (/^vessels\./.test(m.path)) problem(m, 'path', 'Leave out the vessel. Meters read this vessel only.')
      if (m.sourceMode === 'signalk' && m.currentReading) problem(m, 'currentReading', 'This meter is read only from Signal K, so a reading cannot be entered')
    }
    if (m.currentReading) {
      amount(m, 'currentReading', m.quantity, m.currentReading)
      if (Date.parse(m.currentReading.observedAt) > Date.now()) problem(m, 'currentReading.observedAt', 'Cannot be in the future')
    }
    const changes = Array.isArray(m.changes) ? m.changes : []
    changes.forEach((c, i) => {
      const at = `changes.${i}`
      const needs = c.kind === 'adjustment' ? ['offset'] : ['finalCumulative', 'initialPhysical']
      for (const part of ['offset', 'finalCumulative', 'initialPhysical']) {
        if (needs.includes(part) && !c[part]) problem(m, `${at}.${part}`, `A counter ${c.kind} needs this`)
        if (!needs.includes(part) && c[part]) problem(m, `${at}.${part}`, `A counter ${c.kind} does not have this`)
        if (c[part]) amount(m, `${at}.${part}`, m.quantity, c[part])
      }
      if (Date.parse(c.effectiveAt) > Date.now()) problem(m, `${at}.effectiveAt`, 'Cannot be in the future')
      if (i > 0 && !(Date.parse(changes[i - 1].effectiveAt) < Date.parse(c.effectiveAt))) problem(m, `${at}.effectiveAt`, 'List changes in order, each at its own time')
    })
  }

  const replaced = new Map()
  for (const c of list('components')) {
    const parent = find('components', c.parent)
    if (parent?.retired && !c.retired) problem(c, 'parent', `${parent.key} is retired, so nothing installed can be part of it`)
    // A unit is entered before the one that replaced it.
    const above = new Set()
    for (let p = parent; p && !above.has(p); p = find('components', p.parent)) above.add(p)
    const seen = new Set()
    for (const p of above) for (let o = find('components', p.replaces); o && !seen.has(o); o = find('components', o.replaces)) seen.add(o)
    if (seen.has(c)) problem(c, 'parent', `It was replaced before ${parent.key} was there, so it can't have been part of it`)
    const old = find('components', c.replaces)
    if (old && !old.retired) problem(c, 'replaces', `Mark ${old.key} as retired if this unit replaced it`)
    if (old && replaced.has(old.key)) problem(c, 'replaces', `${old.key} was already replaced by ${replaced.get(old.key)}`)
    if (old) replaced.set(old.key, c.key)
    notFuture(c, 'retired.on', c.retired?.on)
    if (c.retired?.on && c.installedOn && c.retired.on < c.installedOn) problem(c, 'retired.on', 'Must not be before the unit was installed')
    for (const { at, message } of linkProblems(Array.isArray(c.links) ? c.links : [])) problem(c, `links.${at}.target`, message)
  }
  // A replaced unit's meters went to its replacement (D17), so a meter names the newest unit.
  for (const m of list('meters')) {
    if (replaced.has(m.component)) problem(m, 'component', `${m.component} was replaced by ${replaced.get(m.component)}. Name the newest unit. The meter moves to it with each replacement.`)
  }

  const pairs = new Map()
  for (const s of list('schedules')) {
    const inherited = s.component || s.recommendation
    let terms = s
    if (inherited) {
      for (const part of ['component', 'recommendation']) if (!s[part]) problem(s, part, 'An inherited schedule needs its component and its recommendation')
      for (const part of ['target', 'title', 'description', 'calendar', 'usage']) if (s[part] !== undefined) problem(s, part, 'This comes from the recommendation')
      const unit = find('components', s.component)
      terms = find('recommendations', s.recommendation)
      if (unit && terms && unit.model !== terms.model) problem(s, 'recommendation', `${s.recommendation} is for the model ${terms.model}, but ${unit.key} is ${unit.model ? `the model ${unit.model}` : 'of no known model'}`)
      const pair = `${s.component}|${s.recommendation}`
      if (pairs.has(pair)) problem(s, 'component', `${pairs.get(pair)} already describes this schedule`)
      pairs.set(pair, s.key)
    } else {
      if (!s.target) problem(s, 'target', 'Say what this is for, or name a component and its recommendation')
      if (!s.title) problem(s, 'title', 'This is required')
      checkTerms(s)
    }
    const quantity = terms?.usage?.quantity
    const meter = find('meters', s.meter)
    // A schedule that exists already may have what its entry leaves out.
    const lacks = (part) => terms && !terms[part] && !(s.id && terms[part] === undefined)
    // The server gives such a schedule the meter of its kind on its equipment (D84), so none can't be kept.
    const unitKey = s.component ?? (s.target?.kind === 'component' ? s.target.key : undefined)
    if (s.meter === null && quantity && usable(quantity)) {
      const seen = new Set()
      for (let c = find('components', unitKey); c && !seen.has(c); c = find('components', c.parent)) {
        seen.add(c)
        const own = list('meters').find((m) => m.component === c.key && usable(m.quantity) && same(storedQuantity(m.quantity), storedQuantity(quantity)))
        if (own) {
          problem(s, 'meter', `It uses ${own.key}, the meter of its kind on ${c.key}. Leave the meter out, or name one.`)
          break
        }
      }
    }
    if (s.meter && lacks('usage')) problem(s, 'meter', 'This schedule has no usage interval')
    else if (meter && quantity && usable(quantity) && usable(meter.quantity) && !same(storedQuantity(quantity), storedQuantity(meter.quantity))) problem(s, 'meter', `${meter.key} measures ${meter.quantity.kind}, not ${quantity.kind}`)
    if (s.calendarLeadDays && lacks('calendar')) problem(s, 'calendarLeadDays', 'This schedule has no calendar interval')
    if (s.usageLead && lacks('usage')) problem(s, 'usageLead', 'This schedule has no usage interval')
    if (quantity) amount(s, 'usageLead', quantity, s.usageLead)
    // An amount has to be converted before the sandbox's terms are known.
    else if (terms && terms.usage === undefined && s.id && (s.usageLead || s.baseline?.usage)) problem(s, 'usage', 'Give the usage interval too, because it says what these amounts count')
    if (s.reminder) {
      if (inherited) problem(s, 'reminder', 'Only a schedule of your own can be a reminder to read a meter')
      if (s.readMeter === null || (s.readMeter === undefined && !s.id)) problem(s, 'readMeter', 'Name the meter to read')
      if (s.usage || (s.calendar && s.calendar.kind !== 'elapsed')) problem(s, 'calendar', 'A reminder to read a meter repeats a set time after each reading, and in no other way')
    }
    const b = s.baseline
    if (b) {
      if (b.choice === 'baseline' && !b.date && !b.usage) problem(s, 'baseline', 'Give a starting date or usage')
      if (b.choice !== 'baseline') for (const part of ['date', 'usage']) if (b[part]) problem(s, `baseline.${part}`, 'Only the choice baseline has this')
      if (b.dateQuality && !b.date) problem(s, 'baseline.dateQuality', 'There is no date to describe')
      if (b.usageQuality && !b.usage) problem(s, 'baseline.usageQuality', 'There is no usage to describe')
      if (b.date && (lacks('calendar') || (terms?.calendar && terms.calendar.kind !== 'elapsed'))) problem(s, 'baseline.date', 'This schedule has no elapsed calendar interval')
      if (b.usage && (lacks('usage') || (terms && !meterKeyOf(list, s)))) problem(s, 'baseline.usage', 'This needs a usage interval and a meter')
      if (b.usage && quantity) amount(s, 'baseline.usage', quantity, b.usage)
      notFuture(s, 'baseline.date', b.date)
    }
  }

  for (const s of list('services')) {
    const schedule = find('schedules', s.schedule)
    const terms = schedule && (schedule.recommendation ? find('recommendations', schedule.recommendation) : schedule)
    if (s.schedule && s.target) problem(s, 'target', 'This comes from the schedule')
    if (s.schedule && s.followUpOf) problem(s, 'followUpOf', 'A service either counts toward a schedule or follows another one. Leave one of the two out.')
    if (!s.schedule) for (const part of ['target', 'title']) if (!s[part]) problem(s, part, 'A task without a schedule needs this')
    if (s.dateQuality === 'unknown' && s.serviceDate) problem(s, 'serviceDate', 'Leave the date out when its quality is unknown')
    if (s.dateQuality && s.dateQuality !== 'unknown' && !s.serviceDate) problem(s, 'serviceDate', `An ${s.dateQuality} date is required. Use the quality unknown if there is none.`)
    notFuture(s, 'serviceDate', s.serviceDate)
    if (s.cost != null && !s.currency) problem(s, 'currency', 'A cost needs its currency')
    if (s.cost == null && s.currency) problem(s, 'cost', 'Enter an amount, or leave the currency out')
    if (s.currency && !Intl.supportedValuesOf('currency').includes(s.currency)) problem(s, 'currency', `${s.currency} is not a currency code`)
    if (s.fixedDate) {
      const known = terms?.calendar !== undefined || !schedule?.id
      if (schedule && known && (!terms?.calendar || terms.calendar.kind === 'elapsed')) problem(s, 'fixedDate', 'This schedule has no fixed dates')
      else if (!schedule) problem(s, 'fixedDate', 'Only a scheduled task has a fixed date')
      else if (isDate(terms?.calendar?.firstDate ?? '') && !fixedDates(terms.calendar, s.fixedDate).includes(s.fixedDate)) problem(s, 'fixedDate', 'This is not one of the scheduled dates')
    }
    const r = s.reading
    if (!r) continue
    const meter = r.meter ? refer(s, 'reading.meter', r.meter, 'meters') : find('meters', schedule && meterKeyOf(list, schedule))
    if (!r.meter && !meter && r.quality !== 'unknown') problem(s, 'reading.meter', 'Name the meter. The schedule has none.')
    if (r.quality === 'unknown') {
      if (r.value !== undefined) problem(s, 'reading.value', 'Leave the value out when its quality is unknown')
    } else if (r.quality) {
      if (r.value === undefined) problem(s, 'reading.value', `An ${r.quality} reading needs its value`)
      if (!r.unit) problem(s, 'reading.unit', 'This is required')
      if (meter) {
        const physical = amount(s, 'reading', meter.quantity, r)
        // Without changes here, the sandbox knows which counters there were.
        const counter = physical === null || !meter.changes ? null : counterFor(meter, s, zone)
        // It can name one that was confirmed in the webapp, which populate looks up.
        if (counter?.problem && !r.counter) problem(s, 'reading.counter', counter.problem)
        else if (counter && !counter.problem && physical + counter.offset < 0) problem(s, 'reading.value', 'Total usage cannot be negative')
        if (terms?.usage?.quantity && usable(terms.usage.quantity) && usable(meter.quantity) && !same(storedQuantity(terms.usage.quantity), storedQuantity(meter.quantity))) problem(s, 'reading.meter', `${meter.key} does not measure what this schedule counts`)
      }
    }
  }
  for (const w of list('tasks')) {
    if (find('components', w.target?.kind === 'component' ? w.target.key : undefined)?.retired) problem(w, 'target.key', 'This unit is retired, so it needs no tasks')
    if (find('services', w.partOf)) problem(w, 'partOf', `${w.partOf} is finished. An open task can't be a step of it.`)
    if (w.due) {
      const isOpen = w.id && (w.due.date === undefined || w.due.usage === undefined)
      if (!w.due.date && !w.due.usage && !isOpen) problem(w, 'due', 'Give a date or a usage')
      const meter = refer(w, 'due.meter', w.due.meter, 'meters')
      if (w.due.usage && !w.due.meter) problem(w, 'due.meter', 'A usage deadline needs its meter')
      if (meter) amount(w, 'due.usage', meter.quantity, w.due.usage)
    }
  }
  const isPrivate = privateTexts(workspace, list('documents'))
  for (const i of list('incidents')) {
    notFuture(i, 'startedOn', i.startedOn)
    if (Date.parse(i.startedAt) > Date.now()) problem(i, 'startedAt', 'Cannot be in the future')
    if (i.startedAt && i.startedOn) problem(i, 'startedOn', 'Give the moment or the day, not both. The day follows from the moment.')
    if (i.cause && (!i.causeCertainty || i.causeCertainty === 'unknown')) problem(i, 'causeCertainty', 'Say whether this cause is suspected or confirmed')
    if (!i.cause && i.causeCertainty && i.causeCertainty !== 'unknown') problem(i, 'cause', `Say what the ${i.causeCertainty} cause is`)
    const seen = new Set()
    ;(i.notes ?? []).forEach((n, at) => {
      if (n.key && seen.has(n.key)) problem(i, `notes.${at}.key`, `The incident has another note with the key ${n.key}`)
      seen.add(n.key)
      notFuture(i, `notes.${at}.notedOn`, n.notedOn)
      for (const s of n.source ?? []) refer(i, `notes.${at}.source.document`, s?.document, 'documents')
      if ((n.text === undefined) === (n.file === undefined)) problem(i, `notes.${at}.text`, 'Give either the text itself or a file that has it')
      else {
        const { problem: wrong, text } = textOf(workspace, n)
        if (!wrong && isPrivate(text)) problem(i, `notes.${at}.${n.file === undefined ? 'text' : 'file'}`, 'This is the text of a private document. Put what the note may say in a text of its own.')
        if (wrong) problem(i, `notes.${at}.${n.file === undefined ? 'text' : 'file'}`, wrong)
      }
    })
  }
  for (const o of list('observations')) {
    notFuture(o, 'observedOn', o.observedOn)
    const meter = find('meters', o.meter)
    if (meter) amount(o, 'value', meter.quantity, o.value === undefined ? null : o)
  }
  return problems
}

/** Finds a file named in the input, refusing anything outside the workspace. */
export function attachment(workspace, file) {
  if (isAbsolute(file)) return { problem: 'Use a path relative to the workspace' }
  const path = join(workspace.root, file)
  if (!isInside(workspace.root, path)) return { problem: 'The file is outside the workspace' }
  if (!existsSync(path)) return { problem: `There is no file ${file}` }
  const real = realpathSync(path)
  // A link could otherwise pull in any file on the computer.
  if (!isInside(workspace.root, real) || isInside(workspace.state, real)) return { problem: 'The file is outside the workspace' }
  const details = statSync(real)
  if (!details.isFile()) return { problem: `${file} is not a file` }
  if (details.size === 0) return { problem: 'The file is empty' }
  if (details.size > MAX_FILE) return { problem: 'The file is larger than 250 MB' }
  return { path: real }
}

const digestOf = (content) => createHash('sha256').update(content).digest('hex')
/**
 * Whether a text is that of a private document, whatever its file is called. One that was marked
 * once stays private, also without its entry, until the same file is listed without the mark.
 */
function privateTexts(workspace, documents) {
  const digests = (list) => list.flatMap(({ file }) => {
    const { path } = typeof file === 'string' ? attachment(workspace, file) : {}
    return path && statSync(path).size <= MAX_TEXT ? [digestOf(readFileSync(path))] : []
  })
  const open = digests(documents.filter((d) => !d.private))
  const marked = (workspace.read('private.json', null)?.documents ?? []).flatMap((m) => m.digests)
  const hidden = new Set([...digests(documents.filter((d) => d.private)), ...marked.filter((d) => !open.includes(d))])
  return (text) => hidden.has(digestOf(text))
}

/** The Markdown text of a note, given as it is or in a file. Nothing in it is changed, so it can be compared with what comes back. */
function textOf(workspace, { text, file }) {
  if (file !== undefined) {
    const { path, problem } = attachment(workspace, file)
    if (problem) return { problem }
    if (statSync(path).size > MAX_TEXT) return { problem: 'The file is larger than 1 MB' }
    try {
      // With a byte order mark, if there is one. The server keeps it too.
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path))
    } catch {
      return { problem: 'The file is not a text in UTF-8' }
    }
  }
  if (!text.trim()) return { problem: 'The text is empty' }
  if (text.includes('\0') || !text.isWellFormed()) return { problem: 'The text has characters that cannot be stored' }
  return Buffer.byteLength(text) > MAX_TEXT ? { problem: 'The text is larger than 1 MB' } : { text }
}

function offsetsOf(meter) {
  const quantity = storedQuantity(meter.quantity)
  const stored = (m) => convert(quantity, m.value, m.unit)
  return (meter.changes ?? []).map((c) => {
    const effectiveAt = new Date(c.effectiveAt).toISOString()
    return c.kind === 'adjustment'
      ? { kind: c.kind, effectiveAt, reason: c.reason.trim(), offset: stored(c.offset) }
      : { kind: c.kind, effectiveAt, reason: c.reason.trim(), finalCumulative: stored(c.finalCumulative), initialPhysical: stored(c.initialPhysical) }
  })
}
/** Which counter a service reading came from, and the offset it had. */
function counterFor(meter, service, zone) {
  try {
    return counterAmong(offsetsOf(meter), service, zone)
  } catch {
    return null
  }
}
/** The counters that a meter had on a date, or on any. */
function periodsOf(offsets, date, zone) {
  const periods = [null, ...offsets].map((o, i) => ({
    name: o ? o.effectiveAt : 'original',
    offset: !o ? 0 : o.kind === 'adjustment' ? o.offset : tidy(o.finalCumulative - o.initialPhysical),
    from: o && localDate(new Date(o.effectiveAt), zone),
    through: offsets[i] ? localDate(new Date(offsets[i].effectiveAt), zone) : null
  }))
  return periods.filter((p) => !date || ((!p.from || p.from <= date) && (!p.through || date <= p.through)))
}
function counterAmong(offsets, service, zone) {
  const possible = periodsOf(offsets, service.serviceDate, zone)
  const { counter } = service.reading
  if (counter) {
    const wanted = counter === 'original' ? counter : Number.isNaN(Date.parse(counter)) ? null : new Date(counter).toISOString()
    return possible.find((p) => p.name === wanted) ?? { problem: `That counter was not in use at the service. Use one of: ${possible.map((p) => p.name).join(', ')}` }
  }
  return possible.length === 1 ? possible[0] : { problem: `The counter was changed, and the date does not settle which one this is. Use one of: ${possible.map((p) => p.name).join(', ')}` }
}

/** IDs chosen for each input key. They are saved before anything is written with them. */
export function assignIds(data, workspace) {
  // No prototype, because a key may have any name, such as "constructor".
  const keys = Object.assign(Object.create(null), workspace.read('keys.json', { format: 1, keys: {} }).keys)
  const owners = new Map()
  for (const [name, { type }] of Object.entries(LISTS)) {
    if (!type) continue
    for (const record of data[name] ?? []) {
      if (type === 'shipkeeperDocuments' && record.private) continue
      const known = keys[record.key]
      if (known && known.type !== type) throw new ToolkitError(`The key ${record.key} was used for a different kind of record before. Choose a new key.`)
      if (type === 'shipkeeperDefinitions' && record.recommendation) continue
      const id = record.id ?? known?.id ?? randomUUID()
      const owner = owners.get(id)
      if (owner) throw new ToolkitError(`${owner} and ${record.key} both stand for the record ${id}. Correct the id of one of them.`)
      owners.set(id, record.key)
      keys[record.key] = { type, id }
    }
  }
  for (const { key, id: given } of notesIn(data)) {
    const id = given ?? keys[key]?.id ?? randomUUID()
    if (owners.has(id)) throw new ToolkitError(`${owners.get(id)} and ${key} both stand for the record ${id}. Correct the id of one of them.`)
    owners.set(id, key)
    keys[key] = { type: 'shipkeeperIncidentNotes', id }
  }
  for (const s of data.schedules ?? []) {
    if (s.recommendation) keys[s.key] = { type: 'shipkeeperDefinitions', id: inheritedId(keys[s.component].id, keys[s.recommendation].id) }
  }
  workspace.write('keys.json', { format: 1, keys })
  return keys
}

/**
 * The input as records. Anything left out stays undefined, also inside a value.
 * `completeInput` then fills it in, before anything is compared.
 */
export async function toDataset(data, keys, workspace) {
  const dataset = emptyDataset()
  const realReadings = []
  const id = (key) => (key == null ? key : keys[key].id)
  const idList = (list) => list?.map(id)
  const text = (value) => (typeof value === 'string' ? value.trim() : value)
  const lists = Object.fromEntries(Object.keys(LISTS).map((n) => [n, data[n] ?? []]))
  const find = (name, key) => lists[name].find((r) => r.key === key)
  const listOf = (name) => lists[name] ?? []
  const targetOf = (t) => t && (t.kind === 'vessel' ? { kind: 'vessel' } : { kind: t.kind, id: id(t.key) })
  const put = (type, record, values, info = {}) => {
    const given = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined))
    for (const set of ['systems', 'manuals', 'evidence', 'documents']) if (given[set]) given[set] = [...new Set(given[set])].sort()
    dataset.records[type][id(record.key)] = { type, id: id(record.key), key: record.key, revision: 0, values: given, info }
  }
  const measure = (quantity, m) => m && convert(storedQuantity(quantity), m.value, m.unit)
  const recurrence = ({ calendar, usage }) =>
    recurrenceOf({ calendar, usage: usage && { quantity: storedQuantity(usage.quantity), interval: measure(usage.quantity, usage.interval) } })
  const termsOf = (r) => ({ title: text(r.title), description: text(r.description), recurrence: recurrence(r) })

  for (const r of lists.systems) put('shipkeeperSystems', r, { name: text(r.name), parent: id(r.parent) })
  for (const r of lists.locations) put('shipkeeperLocations', r, { name: text(r.name), parent: id(r.parent) })
  for (const r of lists.parties) put('shipkeeperParties', r, { kind: r.kind, name: text(r.name) })
  for (const r of lists.documents) {
    if (r.private) continue
    const values = { title: text(r.title), documentType: text(r.type), edition: text(r.edition), party: id(r.party) }
    if (r.file) {
      const { path } = attachment(workspace, r.file)
      const { digest, length } = await keepFile(workspace, path)
      const mediaType = r.mediaType ?? MEDIA_TYPES[extname(r.file).toLowerCase()] ?? 'application/octet-stream'
      const isText = isEditable(path, mediaType, length)
      if (r.readOnly === false && !isText) throw new ToolkitError(`Document "${r.key}" can't have readOnly false. Only a Markdown text in UTF-8 with at most 1 MB can be edited`)
      const editing = isText ? { text: digest, readOnly: r.readOnly } : { text: null, readOnly: null }
      put('shipkeeperDocuments', r, { ...values, locator: null, ...editing }, { sourceKind: isText ? 'memo' : 'upload', filename: basename(r.file), mediaType, givenMediaType: r.mediaType !== undefined, length, digest })
    } else put('shipkeeperDocuments', r, { ...values, locator: text(r.locator), text: null, readOnly: null }, { sourceKind: 'external', filename: null, mediaType: null, length: null, digest: null })
  }
  for (const r of lists.models) put('shipkeeperModels', r, { manufacturer: text(r.manufacturer), modelNumber: text(r.modelNumber), variant: text(r.variant), manuals: idList(r.manuals) })
  for (const r of lists.recommendations) {
    const sources = r.sources?.map((s) => ({ documentId: id(s.document), section: text(s.section) }))
    put('shipkeeperTemplates', r, { ...termsOf(r), sources }, { modelId: id(r.model) })
  }
  for (const r of lists.meters) {
    const reading = r.currentReading && { physical: measure(r.quantity, r.currentReading), observedAt: new Date(r.currentReading.observedAt).toISOString() }
    if (reading) realReadings.push({ id: id(r.key), quantity: storedQuantity(r.quantity), ...reading })
    put('shipkeeperMeters', r, {
      name: text(r.name), component: id(r.component), quantity: storedQuantity(r.quantity), source: { mode: r.sourceMode, path: r.path ?? null }, maxAge: r.maxAge,
      offsets: r.changes && offsetsOf(r), reading
    }, { observations: reading ? [reading] : [] })
  }
  for (const r of lists.components) {
    put('shipkeeperComponents', r, {
      name: text(r.name), model: id(r.model), parent: id(r.parent), location: id(r.location), systems: idList(r.systems),
      serialNumber: text(r.serialNumber), installedOn: r.installedOn, notes: text(r.notes),
      links: r.links?.map((l) => ({ kind: l.kind, target: text(l.target), label: text(l.label) || null })),
      documents: idList(r.documents),
      lifecycle: r.retired && { status: 'retired', removedOn: r.retired.on }
    }, { replacesId: id(r.replaces) })
  }
  for (const r of lists.schedules) {
    const recommendation = find('recommendations', r.recommendation)
    const terms = recommendation ?? r
    const target = recommendation ? { kind: 'component', id: id(r.component) } : targetOf(r.target)
    const b = r.baseline
    const usage = b?.usage && measure(terms.usage.quantity, b.usage)
    const isRetired = target.kind === 'component' && lists.components.some((c) => id(c.key) === target.id && c.retired)
    put('shipkeeperDefinitions', r, {
      ...(recommendation ? {} : termsOf(r)),
      meter: id(r.meter), calendarLeadDays: r.calendarLeadDays, usageLead: r.usageLead && measure(terms.usage.quantity, r.usageLead),
      readMeter: id(r.readMeter), reminder: r.reminder,
      category: r.category, severity: r.severity, priority: r.priority, paused: r.paused,
      start: b && (b.choice === 'baseline'
        ? { choice: b.choice, date: b.date, dateQuality: b.dateQuality, meterId: usage == null ? undefined : id(meterKeyOf(listOf, r)), usage, usageQuality: b.usageQuality }
        : { choice: b.choice })
    }, { templateId: recommendation ? id(r.recommendation) : null, target, retired: isRetired || undefined, title: text(terms.title) })
  }
  for (const r of lists.services) {
    const schedule = find('schedules', r.schedule)
    const meterKey = r.reading?.meter ?? (schedule && meterKeyOf(listOf, schedule))
    const meter = find('meters', meterKey)
    const physical = r.reading && r.reading.quality !== 'unknown' ? measure(meter.quantity, r.reading) : null
    const cost = r.cost === undefined ? undefined : r.cost === null ? null : { amount: r.cost.replace(/^0+(?=\d)/, ''), currency: r.currency }
    put('shipkeeperTasks', r, {
      title: text(r.title), description: text(r.description), target: schedule ? undefined : targetOf(r.target), parent: id(r.partOf),
      category: r.category, severity: r.severity, priority: r.priority, assignee: id(r.assignee), notes: text(r.taskNotes), lifecycle: { state: 'completed' },
      serviceDate: { date: r.serviceDate ?? null, quality: r.dateQuality },
      reading: !r.reading ? undefined : physical === null ? null : { meterId: id(meterKey), quality: r.reading.quality, physical, cumulative: undefined },
      performer: id(r.performer), serviceNotes: text(r.notes), cost, fixedDate: r.fixedDate, evidence: idList(r.documents)
    }, { definitionId: id(r.schedule), followUpOf: id(r.followUpOf), scheduled: false, counter: r.reading?.counter, openFixedDate: r.fixedDate === undefined })
  }
  for (const r of lists.tasks) {
    const meter = find('meters', r.due?.meter)
    put('shipkeeperTasks', r, {
      title: text(r.title), description: text(r.description), target: targetOf(r.target), parent: id(r.partOf), category: r.category, severity: r.severity,
      priority: r.priority, assignee: id(r.assignee), notes: text(r.notes), readMeter: id(r.readMeter), evidence: idList(r.documents),
      deadline: r.due === undefined ? undefined : r.due === null ? null : { date: r.due.date, meterId: r.due.usage ? id(r.due.meter) : undefined, usage: r.due.usage && measure(meter.quantity, r.due.usage) }
    }, { followUpOf: id(r.followUpOf), scheduled: false })
  }
  for (const r of lists.incidents) {
    const isSilent = r.startedAt === undefined && r.startedOn === undefined
    put('shipkeeperIncidents', r, {
      title: text(r.title), status: r.status,
      start: isSilent ? undefined : startOfIncident(r.startedAt && new Date(r.startedAt).toISOString(), r.startedOn),
      summary: text(r.summary),
      cause: r.cause === undefined && r.causeCertainty === undefined ? undefined : { certainty: r.causeCertainty ?? 'unknown', text: text(r.cause) ?? null },
      involved: r.involved?.map((key) => ({ kind: Object.keys(TARGETS).find((k) => find(TARGETS[k], key)), id: id(key) })), tasks: idList(r.tasks), documents: idList(r.documents)
    }, { day: r.startedAt ? localDate(new Date(r.startedAt), zoneOf(workspace)) : (r.startedOn ?? null) })
  }
  for (const n of notesIn(data)) {
    const { text: content } = textOf(workspace, n)
    const { digest, length } = keepText(workspace, content)
    put('shipkeeperIncidentNotes', n, { incident: id(n.incident.key), title: text(n.title), notedOn: n.notedOn, text: digest }, { position: n.index, digest, length })
  }
  return { dataset, realReadings }
}

/** A value that was left out is the one aboard, if there is any. Null is an answer. */
const or = (given, aboard, none = null) => (given !== undefined ? given : aboard !== undefined ? aboard : none)

/**
 * Left out means no opinion, so every gap in setup.json takes the value that the
 * sandbox has. This is the only place that decides it: nothing after this can
 * mistake a missing field for an empty one.
 */
export function completeInput(source, dest, zone) {
  const records = Object.fromEntries(TYPES.map((t) => [t, {}]))
  const problems = []
  /** A change confirmed in the webapp counts as much as one listed in setup.json. */
  const offsetsIn = (meterId) => {
    const listed = [records, dest.records].flatMap((r) => r.shipkeeperMeters[meterId]?.values.offsets ?? [])
    return [...new Map(listed.map((o) => [o.effectiveAt, o])).values()].sort((a, b) => (a.effectiveAt < b.effectiveAt ? -1 : 1))
  }
  for (const type of TYPES) {
    for (const record of Object.values(source.records[type])) {
      const aboard = dest.records[type][record.id]
      const values = { ...aboard?.values, ...record.values, ...completeParts(record.values, aboard?.values ?? {}) }
      const info = { ...record.info }
      if (type === 'shipkeeperDefinitions') info.retired = or(info.retired, aboard?.info.retired, false)
      // Work of an unknown date satisfies no scheduled one, unless setup.json once said so.
      if (info.neverFixed && values.serviceDate?.date === null && aboard?.values.serviceDate?.date) values.fixedDate = null
      for (const link of { shipkeeperComponents: ['replacesId'], shipkeeperTasks: ['definitionId', 'followUpOf'] }[type] ?? []) info[link] = or(info[link], aboard?.info[link])
      if (type === 'shipkeeperTasks' && values.reading && values.reading.cumulative !== null) {
        const { meterId, physical, cumulative } = values.reading
        const { date } = values.serviceDate
        const offsets = offsetsIn(meterId)
        const known = aboard?.values.reading
        // Without a reading in setup.json the sandbox's total stands, as long as its counter was in use on that date.
        // A corrected date, or a change listed later, can have settled on another one.
        if (cumulative === undefined || (date && !periodsOf(offsets, date, zone).some((p) => same(tidy(physical + p.offset), cumulative)))) {
          const counter = counterAmong(offsets, { serviceDate: date, reading: { counter: info.counter } }, zone)
          if (!counter.problem) values.reading = { ...values.reading, cumulative: tidy(physical + counter.offset) }
          else if (cumulative === undefined && !info.counter && known?.meterId === meterId && same(known.physical, physical)) values.reading = { ...values.reading, cumulative: known.cumulative }
          else problems.push(`${record.key} · reading.counter: ${counter.problem}`)
        }
      }
      records[type][record.id] = { ...record, values, info }
    }
  }
  if (problems.length) throw new ToolkitError(`setup.json has ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}, so nothing was written`, problems)
  return { ...source, records }
}
/** The same for values made of parts. */
function completeParts({ recurrence, lifecycle, start, deadline, sources }, aboard) {
  const parts = {}
  if (recurrence) {
    const before = aboard.recurrence ?? {}
    parts.recurrence = { calendar: or(recurrence.calendar, before.calendar), usage: or(recurrence.usage, before.usage) }
  }
  if (lifecycle?.status === 'retired') parts.lifecycle = { ...lifecycle, removedOn: or(lifecycle.removedOn, aboard.lifecycle?.status === 'retired' ? aboard.lifecycle.removedOn : undefined) }
  if (start?.choice === 'baseline') {
    const before = aboard.start?.choice === 'baseline' ? aboard.start : {}
    const [date, usage] = [or(start.date, before.date), or(start.usage, before.usage)]
    const quality = (value, given, old, was) => (value === null ? null : (given ?? (same(value, old) ? was : null) ?? 'actual'))
    parts.start = {
      choice: 'baseline', date, dateQuality: quality(date, start.dateQuality, before.date, before.dateQuality),
      meterId: usage === null ? null : or(start.meterId, before.meterId), usage, usageQuality: quality(usage, start.usageQuality, before.usage, before.usageQuality)
    }
  }
  if (deadline) {
    const before = aboard.deadline ?? {}
    const usage = or(deadline.usage, before.usage)
    const date = or(deadline.date, before.date)
    parts.deadline = date === null && usage === null ? null : { date, meterId: usage === null ? null : or(deadline.meterId, before.meterId), usage }
  }
  if (sources) {
    // A document cited without a section stands for the sections it is cited with.
    const cited = (s) => (s.section !== undefined ? [s] : (aboard.sources ?? []).filter((a) => a.documentId === s.documentId))
    parts.sources = setUnion(sources.flatMap((s) => (cited(s).length ? cited(s) : [{ ...s, section: null }])), [])
  }
  return parts
}

/** Whether the server keeps a file as a text that can be edited (D113). It decides the same way, in src/files/text.ts. */
function isEditable(path, mediaType, length) {
  if (length > MAX_TEXT || !(/^text\/(x-)?markdown$/i.test(mediaType) || /\.(md|markdown)$/i.test(path))) return false
  const bytes = readFileSync(path)
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return false
  }
  return !bytes.includes(0)
}

/** Puts the text of a note there too. */
function keepText(workspace, content) {
  const digest = digestOf(content)
  const kept = workspace.file(digest)
  if (!existsSync(kept) || readFileSync(kept, 'utf8') !== content) writeText(kept, content)
  return { digest, length: Buffer.byteLength(content) }
}

/** Copies an attachment into the toolkit's own store, so later edits to it can't change a reviewed plan. */
async function keepFile(workspace, path) {
  const { digest } = await digestFile(path)
  const kept = workspace.file(digest)
  // A copy that was damaged since is replaced.
  if (!existsSync(kept) || (await digestFile(kept)).digest !== digest) {
    mkdirSync(workspace.path('files'), { recursive: true, mode: 0o700 })
    const temporary = `${kept}.${randomUUID()}.part`
    copyFileSync(path, temporary)
    renameSync(temporary, kept)
  }
  const copy = await digestFile(kept)
  if (copy.digest !== digest) throw new ToolkitError(`${path} changed while it was being read`)
  return copy
}
