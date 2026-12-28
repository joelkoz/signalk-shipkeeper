// Random but repeatable edits to a setup.json, the way an owner builds one up:
// records are added, changed, cleared, left out, corrected and moved.
export class Random {
  constructor(private state: number) {}
  next() {
    this.state = (this.state + 0x6d2b79f5) | 0
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  int = (n: number) => Math.floor(this.next() * n)
  chance = (p: number) => this.next() < p
  pick = <T>(items: readonly T[]): T => items[this.int(items.length)]!
}

export type Entry = Record<string, any> & { key: string }
export type Input = Record<string, any>
type Make = (r: Random, i: Input, e: Entry) => unknown
export const LISTS = ['systems', 'locations', 'parties', 'documents', 'models', 'recommendations', 'components', 'meters', 'schedules', 'services', 'tasks', 'incidents'] as const
export type List = (typeof LISTS)[number]

const runtime = { kind: 'runtime' }
const hours = (value: number) => ({ value, unit: 'h' })
const date = (r: Random, from = 2022, years = 4) => `${from + r.int(years)}-0${1 + r.int(9)}-1${r.int(10)}`
/** Any key of a list, or undefined if there is none. */
const ref = (list: List, test: (x: Entry, e: Entry) => boolean = () => true): Make => (r, i, e) => {
  const some = (i[list] ?? []).filter((x: Entry) => x.key !== e.key && test(x, e))
  return some.length ? r.pick(some as Entry[]).key : undefined
}
const refs = (list: List, test?: (x: Entry, e: Entry) => boolean): Make => (r, i, e) => [...new Set([ref(list, test)(r, i, e), ref(list, test)(r, i, e)])].filter((k) => k !== undefined)
const oneOf = (...items: unknown[]): Make => (r) => r.pick(items)
const word: Make = (r) => r.pick(['Alpha', 'Bravo', 'Cove', 'Delta', 'Eddy', 'Fathom', 'Gale', 'Halyard']) + r.int(1000)
const isPublic = (d: Entry) => !d.private
const calendar: Make = (r) => r.pick<any>([{ kind: 'elapsed', interval: 1 + r.int(12), unit: 'month' }, { kind: 'fixedAnnual', firstDate: `20${21 + r.int(3)}-0${1 + r.int(9)}-15` }, { kind: 'fixedMonthly', firstDate: `2025-0${1 + r.int(9)}-05` }])
const usage: Make = (r) => ({ quantity: runtime, interval: hours(50 * (1 + r.int(6))) })
const category = oneOf('maintenance', 'repair', 'inspection')
const severity = oneOf('minor', 'major')
const priority = oneOf('low', 'normal', 'high')
/** The counter changes, with a number high enough for whatever the meter shows. */
const changes: Make = (r) => Array.from({ length: 1 + r.int(2) }, (_, n) => ({ kind: 'replacement', effectiveAt: `2025-0${3 + 3 * n}-01T12:00:00Z`, reason: 'New counter', finalCumulative: hours(5000 + 5000 * n), initialPhysical: hours(0) }))
/** None at times, which clears them. */
const links: Make = (r, i, e) => Array.from({ length: r.int(3) }, (_, n) => (r.chance(0.5) ? { kind: 'signalkPath', target: `electrical.unit${n}.voltage`, ...(r.chance(0.5) ? { label: word(r, i, e) } : {}) } : { kind: 'signalkResource', target: `wiring/${n}` }))
const isLive = (c: Entry) => !c.retired
/** One of the dates of a service's schedule, or none, if it has fixed dates. */
const fixedDate: Make = (r, i, e) => {
  const schedule = i.schedules?.find((s: Entry) => s.key === e.schedule)
  const terms = schedule?.recommendation ? i.recommendations.find((x: Entry) => x.key === schedule.recommendation) : schedule
  const { kind, firstDate } = terms?.calendar ?? {}
  if (!firstDate) return undefined
  if (r.chance(0.2)) return null
  const [year, month, day] = firstDate.split('-').map(Number)
  const index = year * 12 + month - 1 + r.int(4) * (kind === 'fixedMonthly' ? 1 : 12)
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** A unit with no meter yet. Every meter here counts hours, and a unit has one of each kind at most (D17). */
const unmetered: Make = (r, i, e) => {
  const taken = new Set((i.meters ?? []).filter((m: Entry) => m.key !== e.key).map((m: Entry) => m.component))
  return ref('components', (x) => !x.retired && !taken.has(x.key))(r, i, e)
}

/** For each list: what an entry must give, and what it may. */
const FORMS: Record<List, { needs: Record<string, Make>; may: Record<string, Make>; nullable: string[] }> = {
  systems: { needs: { name: word }, may: { parent: ref('systems') }, nullable: ['parent'] },
  locations: { needs: { name: word }, may: { parent: ref('locations') }, nullable: ['parent'] },
  parties: { needs: { name: word, kind: oneOf('person', 'organization') }, may: {}, nullable: [] },
  documents: { needs: { title: word, type: oneOf('manual', 'invoice') }, may: { edition: word, party: ref('parties'), locator: word }, nullable: ['edition', 'party'] },
  models: { needs: { manufacturer: oneOf('Acme', 'Bolt'), modelNumber: word }, may: { variant: word, manuals: refs('documents', isPublic) }, nullable: ['variant'] },
  recommendations: { needs: { model: ref('models'), title: word }, may: { description: word, calendar, usage, sources: (r, i, e) => (refs('documents', isPublic)(r, i, e) as string[]).map((document, n) => ({ document, section: `${n + 1}` })) }, nullable: ['description', 'calendar', 'usage'] },
  meters: {
    needs: { name: word, quantity: () => runtime, sourceMode: () => 'manual', component: unmetered },
    may: { currentReading: (r) => ({ ...hours(4000 + r.int(900)), observedAt: `2026-0${1 + r.int(9)}-01T08:00:00Z` }), changes, maxAge: (r) => 3600 * (1 + r.int(5)) },
    nullable: ['maxAge']
  },
  components: {
    needs: { name: word, location: ref('locations'), systems: refs('systems') },
    may: { model: ref('models'), parent: ref('components', isLive), serialNumber: word, installedOn: (r) => date(r, 2015, 5), retired: (r) => (r.chance(0.5) ? { on: date(r) } : {}), replaces: ref('components', (x) => Boolean(x.retired)), notes: word, links, documents: refs('documents', isPublic) },
    nullable: ['model', 'parent', 'serialNumber', 'installedOn', 'notes']
  },
  schedules: {
    needs: {},
    may: {
      meter: ref('meters'), calendarLeadDays: (r) => 1 + r.int(20), usageLead: (r) => hours(1 + r.int(20)), readMeter: ref('meters'), category, severity, priority, paused: oneOf(true, false),
      title: word, description: word, calendar, usage,
      baseline: (r) => r.pick<any>([{ choice: 'dueNow' }, { choice: 'baseline', date: date(r) }, { choice: 'baseline', date: date(r), dateQuality: 'estimated' }, { choice: 'baseline', usage: hours(r.pick([0, 100, 200])) }, { choice: 'baseline', date: date(r), usage: hours(300) }])
    },
    nullable: ['meter', 'category', 'severity', 'description', 'calendar', 'usage']
  },
  services: {
    needs: { serviceDate: (r) => date(r, 2023, 3), dateQuality: oneOf('actual', 'estimated') },
    may: {
      title: word, description: word, reading: (r, i, e) => ({ meter: ref('meters')(r, i, e), quality: r.pick(['actual', 'estimated']), ...hours(100 + r.int(3000)) }),
      performer: ref('parties'), notes: word, taskNotes: word, cost: (r) => `${1 + r.int(500)}.50`, documents: refs('documents', isPublic), category, severity, priority, assignee: ref('parties'), fixedDate
    },
    nullable: ['description', 'performer', 'notes', 'taskNotes', 'category', 'severity', 'assignee']
  },
  tasks: {
    needs: { title: word },
    may: {
      description: word, notes: word, documents: refs('documents', isPublic), category, severity, priority, assignee: ref('parties'),
      due: (r, i, e) => r.pick<any>([{ date: '2027-03-01' }, { meter: ref('meters')(r, i, e), usage: hours(9000) }, { date: '2027-04-01', meter: ref('meters')(r, i, e), usage: hours(9500) }])
    },
    nullable: ['description', 'notes', 'category', 'severity', 'assignee', 'due']
  },
  incidents: {
    needs: { title: word },
    may: {
      status: oneOf('open', 'watching', 'closed'), startedOn: (r) => date(r), startedAt: (r) => `${date(r)}T0${r.int(10)}:30:00+02:00`, summary: word, cause: word, documents: refs('documents', isPublic),
      involved: (r, i, e) => [...new Set((['components', 'systems', 'locations'] as const).flatMap((list) => (r.chance(0.5) ? [ref(list)(r, i, e)] : [])))].filter((k) => k !== undefined),
      tasks: (r, i, e) => [...new Set((['services', 'tasks'] as const).map((list) => ref(list)(r, i, e)))].filter((k) => k !== undefined),
      notes: (r, i, e) => notes(r, i, e)
    },
    nullable: ['startedOn', 'summary']
  }
}
/** One more note, and at times a change to one or one less. Few days, so that some share one. */
const notes = (r: Random, i: Input, e: Entry) => {
  const now = structuredClone((e.notes ?? []) as Entry[])
  if (now.length && r.chance(0.3)) now.splice(r.int(now.length), 1)
  if (now.length && r.chance(0.5)) Object.assign(r.pick(now), r.pick<object>([{ text: `${word(r, i, e)}\n` }, { title: word(r, i, e) }, { notedOn: `2026-05-0${1 + r.int(3)}` }, { notedOn: null }]))
  if (!now.length || r.chance(0.7)) now.push({ key: `n${r.int(1e6)}`, title: word(r, i, e) as string, text: word(r, i, e), ...(r.chance(0.8) ? { notedOn: `2026-05-0${1 + r.int(3)}` } : {}) })
  return now
}
const target: Make = (r, i, e) => {
  const kind = r.pick(['vessel', 'component', 'system', 'location'] as const)
  const list = { component: 'components', system: 'systems', location: 'locations' } as const
  const key = kind === 'vessel' ? undefined : ref(list[kind], (x) => !x.retired)(r, i, e)
  return key === undefined ? { kind: 'vessel' } : { kind, key }
}

/** The identity of an entry, chosen once. */
function born(r: Random, i: Input, list: List, e: Entry) {
  if (list === 'schedules') {
    const units = (i.components ?? []).filter((c: Entry) => c.model)
    const unit = units.length && r.chance(0.6) ? r.pick(units as Entry[]) : null
    const advice = unit && (i.recommendations ?? []).filter((x: Entry) => x.model === unit.model && !(i.schedules ?? []).some((s: Entry) => s.component === unit.key && s.recommendation === x.key))
    if (advice?.length) return Object.assign(e, { component: unit!.key, recommendation: r.pick(advice as Entry[]).key })
    return Object.assign(e, { target: target(r, i, e), title: word(r, i, e) })
  }
  if (list === 'services') {
    const schedule = r.chance(0.7) ? ref('schedules')(r, i, e) : undefined
    return Object.assign(e, schedule ? { schedule } : { target: target(r, i, e), title: word(r, i, e) })
  }
  if (list === 'tasks') return Object.assign(e, { target: target(r, i, e) })
  return e
}
const isInherited = (e: Entry) => Boolean(e.recommendation)
const open = (list: List, e: Entry, field: string) => !(list === 'schedules' && isInherited(e) && ['title', 'description', 'calendar', 'usage'].includes(field)) && !(list === 'services' && e.schedule && field === 'title')

const give = (r: Random, i: Input, list: List, e: Entry, field: string) => {
  const { needs, may } = FORMS[list]
  const value = (needs[field] ?? may[field]!)(r, i, e)
  if (value !== undefined) e[field] = value
  if (field === 'cost') e.currency = 'EUR'
  if (field === 'cause') e.causeCertainty = r.pick(['suspected', 'confirmed'])
  // One of the two is given, and the other follows from it or is unknown.
  if (field === 'startedOn') delete e.startedAt
  if (field === 'startedAt') delete e.startedOn
  if (field === 'serviceDate' && e.dateQuality === 'unknown') e.dateQuality = 'actual'
}
export interface Edit {
  name: string
  seed: number
}
const entries = (i: Input) => LISTS.flatMap((list) => ((i[list] ?? []) as Entry[]).map((e) => ({ list, e })))

/** Every kind of edit. Each changes the input in place, and returns what it did, or null if it can't. */
export const EDITS: Record<string, (r: Random, i: Input) => string | null> = {
  add(r, i) {
    const list = r.pick(LISTS)
    const e = { key: `${list.slice(0, 4)}-${r.int(1e9).toString(36)}` } as Entry
    born(r, i, list, e)
    for (const field of Object.keys(FORMS[list].needs)) give(r, i, list, e, field)
    for (const field of Object.keys(FORMS[list].may)) if (field !== 'retired' && field !== 'replaces' && open(list, e, field) && r.chance(0.45)) give(r, i, list, e, field)
    if (list === 'documents' && !e.locator) e.file = `${e.key}.txt`
    ;(i[list] ??= []).push(e)
    return `add ${list} ${JSON.stringify(e)}`
  },
  change(r, i) {
    const all = entries(i)
    if (!all.length) return null
    const { list, e } = r.pick(all)
    const { needs, may } = FORMS[list]
    const fields = Object.keys({ ...needs, ...may }).filter((f) => open(list, e, f) && !['retired', 'replaces', 'model', 'quantity', 'sourceMode', 'component'].includes(f) && !(f === 'locator' && e.file))
    const field = r.pick(fields)
    give(r, i, list, e, field)
    return `change ${e.key}.${field} to ${JSON.stringify(e[field])}`
  },
  clear(r, i) {
    const some = entries(i).flatMap(({ list, e }) => FORMS[list].nullable.filter((f) => e[f] != null).map((f) => ({ e, f })))
    if (!some.length) return null
    const { e, f } = r.pick(some)
    e[f] = null
    return `clear ${e.key}.${f}`
  },
  leaveOut(r, i) {
    const some = entries(i).flatMap(({ list, e }) => Object.keys(FORMS[list].may).filter((f) => e[f] !== undefined && open(list, e, f) && f !== 'locator').map((f) => ({ e, f })))
    if (!some.length) return null
    const { e, f } = r.pick(some)
    delete e[f]
    if (f === 'cost') delete e.currency
    if (f === 'cause') delete e.causeCertainty
    return `leave out ${e.key}.${f}`
  },
  /** The same hours and dates, typed again. */
  correct(r, i) {
    const numbers = entries(i).flatMap(({ e }) => [[e, 'currentReading'], [e, 'reading'], [e, 'serviceDate']] as const).filter(([e, f]) => e[f])
    if (!numbers.length) return null
    const [e, f] = r.pick(numbers)
    if (f === 'serviceDate') Object.assign(e, { [f]: date(r, 2023, 3), dateQuality: 'actual' })
    else e[f] = { ...e[f], value: f === 'currentReading' ? 3000 + r.int(1900) : 100 + r.int(3000) }
    return `correct ${e.key}.${f} to ${JSON.stringify(e[f])}`
  },
  terms(r, i) {
    const some = [...(i.recommendations ?? []), ...(i.schedules ?? []).filter((s: Entry) => !isInherited(s))] as Entry[]
    if (!some.length) return null
    const e = r.pick(some)
    const part = r.pick(['calendar', 'usage'])
    e[part] = r.chance(0.4) ? null : (part === 'calendar' ? calendar : usage)(r, i, e)
    return `terms ${e.key}.${part} to ${JSON.stringify(e[part])}`
  },
  model(r, i) {
    const some = (i.components ?? []) as Entry[]
    if (!some.length) return null
    const e = r.pick(some)
    const model = r.chance(0.2) ? null : ref('models')(r, i, e)
    if (model === undefined || model === e.model) return null
    e.model = model
    return `model of ${e.key} to ${model}`
  },
  retire(r, i) {
    const some = ((i.components ?? []) as Entry[]).filter(isLive)
    if (!some.length) return null
    const e = r.pick(some)
    e.retired = r.chance(0.6) ? { on: date(r) } : {}
    if (r.chance(0.6)) {
      const { serialNumber, retired, replaces, installedOn, ...rest } = e
      i.components.push({ ...rest, key: `${e.key}-new`.slice(-40), serialNumber: word(r, i, e), replaces: e.key })
      return `replace ${e.key}`
    }
    return `retire ${e.key}`
  },
  /** A job that turns out to be done. */
  finish(r, i) {
    const some = (i.tasks ?? []) as Entry[]
    if (!some.length) return null
    const { due, notes, ...e } = r.pick(some)
    i.tasks = some.filter((x) => x.key !== e.key)
    ;(i.services ??= []).push({ ...e, ...(notes === undefined ? {} : { taskNotes: notes }), serviceDate: date(r, 2023, 3), dateQuality: 'actual' })
    return `finish ${e.key}`
  },
  /** What is found out about an incident. The first time, there is none yet. */
  investigate(r, i) {
    if (!i.incidents?.length) (i.incidents ??= []).push({ key: `inci-${r.int(1e9).toString(36)}`, title: word(r, i, {} as Entry) })
    const e = r.pick(i.incidents as Entry[])
    e.notes = notes(r, i, notes(r, i, e).length > 1 ? e : { ...e, notes: notes(r, i, e) })
    return `investigate ${e.key}: ${JSON.stringify(e.notes)}`
  },
  /** It was done on something else, which can be retired by now (D122). */
  retarget(r, i) {
    const some = ((i.services ?? []) as Entry[]).filter((s) => s.target)
    if (!some.length) return null
    const e = r.pick(some)
    const units = (i.components ?? []) as Entry[]
    e.target = units.length && r.chance(0.5) ? { kind: 'component', key: r.pick(units).key } : target(r, i, e)
    return `retarget ${e.key} to ${JSON.stringify(e.target)}`
  },
  /** A job that was not done after all. */
  reopen(r, i) {
    const some = ((i.services ?? []) as Entry[]).filter((s) => s.target)
    if (!some.length) return null
    const { key, title, target: on, description, taskNotes, documents } = r.pick(some)
    i.services = i.services.filter((x: Entry) => x.key !== key)
    ;(i.tasks ??= []).push(Object.fromEntries(Object.entries({ key, title, target: on, description, notes: taskNotes, documents }).filter(([, v]) => v !== undefined)))
    return `reopen ${key}`
  },
  private(r, i) {
    const some = ((i.documents ?? []) as Entry[]).filter((d) => !d.private)
    if (!some.length) return null
    const { key } = r.pick(some)
    i.documents.find((d: Entry) => d.key === key).private = true
    for (const { e } of entries(i)) {
      for (const f of ['documents', 'manuals']) if (e[f]) e[f] = e[f].filter((k: string) => k !== key)
      if (e.sources) e.sources = e.sources.filter((s: any) => s.document !== key)
    }
    return `make ${key} private`
  },
  /** An owner who no longer wants to see a private entry, or who renames it. */
  unlist(r, i) {
    const some = ((i.documents ?? []) as Entry[]).filter((d) => d.private)
    if (!some.length) return null
    const e = r.pick(some)
    const was = e.key
    if (r.chance(0.5)) i.documents = i.documents.filter((d: Entry) => d !== e)
    else {
      e.key = `${was}-x`
      if (r.chance(0.3)) delete e.file
    }
    return `${i.documents.includes(e) ? 'rename' : 'take out'} private ${was}`
  },
  /** Nobody knows any more when a job was done. */
  undate(r, i) {
    const some = ((i.services ?? []) as Entry[]).filter((s) => s.serviceDate)
    if (!some.length) return null
    const e = r.pick(some)
    e.dateQuality = 'unknown'
    delete e.serviceDate
    return `undate ${e.key}`
  },
  remove(r, i) {
    const all = entries(i).filter(({ e }) => !JSON.stringify(i).includes(`"${e.key}"`.repeat(1)) || JSON.stringify(i).split(`"${e.key}"`).length === 2)
    if (!all.length) return null
    const { list, e } = r.pick(all)
    i[list] = i[list].filter((x: Entry) => x !== e)
    return `remove ${e.key}`
  }
}

/** What an entry keeps when a job moves between `tasks` and `services`. */
function moved({ notes, taskNotes, ...e }: Entry, to: List): Partial<Entry> {
  const jobNotes = to === 'tasks' ? taskNotes : notes
  const kept = Object.fromEntries(Object.entries(e).filter(([f]) => f in FORMS.tasks.may && f !== 'due'))
  return structuredClone({ ...kept, ...(jobNotes === undefined ? {} : { [to === 'tasks' ? 'notes' : 'taskNotes']: jobNotes }) })
}

/**
 * What the owner has said so far: the file, with the fields it once gave and has
 * left out since. A record that is no longer in it is not expected anywhere.
 */
export function remember(said: Input, file: Input): Input {
  const next: Input = { format: 1 }
  const old = new Map(entries(said).map(({ list, e }) => [e.key, { list, e }]))
  for (const list of LISTS) {
    if (!file[list]) continue
    next[list] = (file[list] as Entry[]).map((e) => {
      const before = old.get(e.key)
      if (!before) return structuredClone(e)
      const merged: Entry = { ...(before.list === list ? structuredClone(before.e) : moved(before.e, list)), ...structuredClone(e) }
      if (e.startedOn !== undefined) delete merged.startedAt
      if (e.startedAt !== undefined) delete merged.startedOn
      // Those that were taken out stay where they were entered.
      if (Array.isArray(e.notes) && before.e.notes) {
        const given = new Map((e.notes as Entry[]).map((n) => [n.key, n]))
        const old = before.e.notes as Entry[]
        merged.notes = [...old.map((n) => ({ ...n, ...given.get(n.key) })), ...e.notes.filter((n: Entry) => !old.some((o) => o.key === n.key))]
      }
      if (e.cost === undefined && merged.cost === undefined) delete merged.currency
      if (e.dateQuality === 'unknown') delete merged.serviceDate
      if (e.retired && before.e.retired && e.retired.on === undefined) merged.retired = structuredClone(before.e.retired)
      if (e.baseline?.choice === 'baseline' && before.e.baseline?.choice === 'baseline') {
        const b = before.e.baseline
        merged.baseline = { ...structuredClone(e.baseline) }
        for (const [part, quality] of [['date', 'dateQuality'], ['usage', 'usageQuality']] as const) {
          if (e.baseline[part] === undefined && b[part] !== undefined) merged.baseline[part] = b[part]
          if (merged.baseline[quality] === undefined && b[quality] && JSON.stringify(merged.baseline[part]) === JSON.stringify(b[part])) merged.baseline[quality] = b[quality]
        }
      }
      if (e.due && before.e.due) {
        merged.due = { ...structuredClone(e.due) }
        if (e.due.date === undefined && before.e.due.date !== undefined) merged.due.date = before.e.due.date
        if (e.due.usage === undefined && before.e.due.usage !== undefined) Object.assign(merged.due, { usage: before.e.due.usage, meter: before.e.due.meter })
      }
      return merged
    })
  }
  return next
}
