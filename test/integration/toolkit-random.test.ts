// Builds a setup.json up over many runs of populate, with corrections and edits in
// the webapp in between, as an owner does. The yardstick is a fresh start: the
// sandbox must hold what an empty one gets from the final file. Every difference
// has to be an edit in the webapp, or something the toolkit said, by name.
//
// TOOLKIT_SEEDS=1000-1999 runs other seeds. A failure is shortened before it is shown.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { EDITS, type Edit, type Input, Random, remember } from './random-setup.js'
import { Api, FIELDS, HOUR, flat } from './toolkit-helpers.js'
import { type Harness, startHarness } from './toolkit-in-process.js'

const STEPS = 14
const seeds = (() => {
  const [from, to] = (process.env.TOOLKIT_SEEDS ?? '1-160').split('-').map(Number) as [number, number]
  return Array.from({ length: (to ?? from) - from + 1 }, (_, n) => from + n)
})()

let h: Harness
beforeAll(async () => {
  h = await startHarness()
})
afterAll(() => h?.close())

/** Does what validate says about an edit, or gives the edit up. */
function heed(input: Input, workspace: any, dropped: string[] = []): Input | null {
  const fixed = structuredClone(input)
  for (let round = 0; round < 12; round++) {
    const problems = h.toolkit.validateInput(fixed, workspace)
    if (!problems.length) return fixed
    for (const { key, field } of problems) {
      const e = Object.values(fixed).flatMap((l) => (Array.isArray(l) ? l : [])).find((x: any) => x.key === key)
      const path = field.split('.')
      const last = path.pop()
      const holder = path.reduce((v: any, k: string) => v?.[k], e)
      // One of these can have settled another.
      if (!holder || (holder[last] === undefined && !path.length)) continue
      if (Array.isArray(holder) || holder[last] === undefined) delete e[path[0]!]
      else delete holder[last]
      dropped.push(`${key}/${field.split('.')[0]}`)
      if (last === 'on' || (path.length && !Object.keys(holder).some((k) => k !== 'choice'))) delete e[path[0]!]
    }
  }
  return null
}

/** Edits that an owner makes in the webapp. Each returns what it touched. */
const WEBAPP: Record<string, (r: Random, api: Api) => Promise<string[] | null>> = {
  async rename(r, api) {
    const type = r.pick(['Systems', 'Locations', 'Parties', 'Components', 'Meters'])
    const all = Object.values(await api.list(type))
    if (!all.length) return null
    const { id } = r.pick(all)
    await api.edit(type, id, { [['Systems', 'Locations'].includes(type) ? 'name' : 'displayName']: `Webapp ${r.int(1000)}` })
    return [`${type}/${id}/${['Systems', 'Locations'].includes(type) ? 'name' : 'displayName'}`]
  },
  async note(r, api) {
    const all = Object.values(await api.list('Tasks'))
    if (!all.length) return null
    const { id } = r.pick(all)
    await api.edit('Tasks', id, { notes: `Webapp ${r.int(1000)}` })
    return [`Tasks/${id}/notes`]
  },
  /** Says who a document is from, or that nobody knows. */
  async from(r, api) {
    const all = Object.values(await api.list('Documents'))
    if (!all.length) return null
    const { id } = r.pick(all)
    await api.edit('Documents', id, { partyId: r.pick([null, ...Object.keys(await api.list('Parties'))]) })
    return [`Documents/${id}/partyId`]
  },
  /** Notes and links of a unit, changed or cleared (D110). */
  async know(r, api) {
    const all = Object.values(await api.list('Components'))
    if (!all.length) return null
    const { id } = r.pick(all)
    if (r.chance(0.5)) {
      await api.edit('Components', id, { notes: r.pick([null, `Webapp ${r.int(1e6)}`]) })
      return [`Components/${id}/notes`]
    }
    await api.edit('Components', id, { links: r.pick([[], [{ kind: 'signalkPath', target: `webapp.${r.int(1e6)}`, label: null }]]) })
    return [`Components/${id}/links`]
  },
  /** A document linked to a unit itself, or unlinked from it (D128). */
  async paper(r, api) {
    const [units, documents] = await Promise.all(['Components', 'Documents'].map(async (type) => Object.values(await api.list(type))))
    if (!units!.length || !documents!.length) return null
    const [{ id, documentIds }, { id: documentId }] = [r.pick(units!), r.pick(documents!)]
    await api.call(documentIds.includes(documentId) ? 'unlinkDocument' : 'linkDocument', { ownerKind: 'component', ownerId: id, documentId })
    return [`Components/${id}/documentIds`]
  },
  async add(r, api) {
    return [`Parties/${await api.create('Parties', { kind: 'person', displayName: `Webapp ${r.int(1e6)}` })}`]
  },
  async finish(r, api) {
    const all = Object.values(await api.list('Tasks')).filter((t) => t.state === 'pending')
    if (!all.length) return null
    const { id, revision } = r.pick(all)
    await api.call('completeTask', { taskId: id, expectedRevision: revision, completion: { serviceDate: '2026-05-05', dateQuality: 'actual' } })
    return [`Tasks/${id}`]
  },
  /** Hours read from the counter, entered by hand. */
  async reading(r, api) {
    const all = Object.values(await api.list('Meters'))
    if (!all.length) return null
    const { id, physicalReading } = r.pick(all)
    await api.call('recordReading', { meterId: id, physicalReading: (physicalReading ?? 0) + (1 + r.int(50)) * HOUR, observedAt: `2026-11-${10 + r.int(9)}T08:00:00.000Z` })
    return ['physicalReading', 'cumulativeReading', 'observedAt', 'source'].map((f) => `Meters/${id}/${f}`)
  },
  async counter(r, api) {
    const all = Object.values(await api.list('Meters'))
    if (!all.length) return null
    const { id, revision, cumulativeReading } = r.pick(all)
    const held = (await api.call('listReadings', { meterId: id })).filter((o: any) => o.status === 'held').map((o: any) => o.id)
    await api.call('confirmMeterReset', { meterId: id, expectedRevision: revision, kind: 'replacement', effectiveAt: '2026-11-25T12:00:00.000Z', reason: 'Webapp', finalCumulative: (cumulativeReading ?? 0) + 60 * HOUR, initialPhysical: 0, reviewedIds: held })
    return ['physicalReading', 'cumulativeReading', 'observedAt', 'source', 'currentOffset'].map((f) => `Meters/${id}/${f}`)
  },
  async undo(r, api) {
    const all = Object.values(await api.list('Tasks')).filter((t) => t.state === 'completed' && !t.definitionId)
    if (!all.length) return null
    const { id, revision } = r.pick(all)
    await api.call('undoCompletion', { taskId: id, expectedRevision: revision })
    return [`Tasks/${id}`]
  },
  async retarget(r, api) {
    const all = Object.values(await api.list('Tasks')).filter((t) => t.state === 'completed' && !t.definitionId)
    if (!all.length) return null
    const { id, revision } = r.pick(all)
    const units = Object.keys(await api.list('Components'))
    await api.call('correctService', { taskId: id, expectedRevision: revision, target: units.length ? { kind: 'component', id: r.pick(units) } : { kind: 'vessel' } })
    return [`Tasks/${id}/target`]
  },
  async remove(r, api) {
    const type = r.pick(['Documents', 'Parties', 'Meters'])
    const all = Object.values(await api.list(type))
    if (!all.length) return null
    const { id, revision } = r.pick(all)
    if (type === 'Documents') {
      for (const [kind, owners] of [['model', 'Models'], ['component', 'Components'], ['template', 'Templates'], ['task', 'Tasks'], ['incident', 'Incidents']] as const) {
        for (const owner of Object.values(await api.list(owners))) {
          for (const link of await api.call('listDocumentLinks', { ownerKind: kind, ownerId: owner.id })) if (link.documentId === id) return null
        }
      }
    }
    await api.call('removeRecord', { type: type.toLowerCase(), id, expectedRevision: revision })
    return [`${type}/${id}`]
  },
  async incident(r, api) {
    const all = Object.values(await api.list('Incidents'))
    if (!all.length) return null
    const { id, revision, notes } = r.pick(all)
    if (r.chance(0.2)) {
      await api.call('removeRecord', { type: 'incidents', id, expectedRevision: revision })
      return [`Incidents/${id}`, ...notes.map((n: any) => `IncidentNotes/${n.id}`)]
    }
    const [field, value] = r.pick<[string, unknown]>([['status', 'closed'], ['summary', `Webapp ${r.int(1e6)}`], ['targets', []], ['title', `Webapp ${r.int(1e6)}`]])
    await api.edit('Incidents', id, { [field]: value })
    return [`Incidents/${id}/${field}`]
  },
  async incidentNote(r, api) {
    const incidents = Object.values(await api.list('Incidents'))
    const all = incidents.flatMap((i) => i.notes)
    if (!all.length) return null
    const { id, memoId, revision } = r.pick(all)
    const what = r.pick(['add', 'edit', 'edit', 'rename', 'move', 'remove'])
    if (what === 'add') return [`IncidentNotes/${(await api.call('addIncidentNote', { incidentId: r.pick(incidents).id, title: `Webapp ${r.int(1e6)}`, notedOn: '2026-05-02', content: 'Webapp' })).noteId}`]
    if (what === 'edit') await api.call('editMemo', { memoId, expectedRevision: revision, content: `Webapp ${r.int(1e6)}` })
    if (what === 'rename') await api.call('changeIncidentNote', { noteId: id, title: `Webapp ${r.int(1e6)}` })
    if (what === 'move') await api.call('changeIncidentNote', { noteId: id, incidentId: r.pick(incidents).id })
    if (what === 'remove') await api.call('removeIncidentNote', { noteId: id, expectedRevision: revision })
    return [`IncidentNotes/${id}${{ edit: '/text', rename: '/title', move: '/incidentId', remove: '' }[what]}`]
  },
  async settings(r, api) {
    const all = Object.values(await api.list('Definitions')).filter((d) => d.status !== 'retired')
    if (!all.length) return null
    const { id, target, templateId } = r.pick(all)
    await api.edit('Definitions', id, { severity: 'critical' })
    return [`Definitions/${templateId ? `${target.id}:${templateId}` : id}/severity`]
  }
}

/** What an installation holds, with the IDs that differ between two of them replaced. */
async function contents(api: Api) {
  const { records } = await api.everything()
  const schedules = new Map(Object.values(records.Definitions!).map((d: any) => [d.id, d.templateId ? `${d.target.id}:${d.templateId}` : d.id]))
  const result = new Map<string, Map<string, string>>()
  for (const [type, all] of Object.entries(records)) {
    for (const record of Object.values(all)) {
      const { id, ...rest } = record
      if (type === 'Tasks') Object.assign(rest, { definitionId: schedules.get(rest.definitionId) ?? null, documentIds: [...rest.documentIds].sort() })
      const fields = flat(rest, type)
      for (const own of ['currentObservationId', 'completion.recordedAt', 'completion.recorderId', 'occurrenceId', 'backfilled', 'completion.missedCount']) fields.delete(own)
      if (type === 'Definitions' && record.status !== 'retired') {
        const { due } = await api.call('getForecast', { definitionId: id })
        fields.set('due', JSON.stringify({ date: due.date, usage: due.usage }))
      }
      const strip = (field: string, ...parts: string[]) => {
        const text = fields.get(field)
        if (text) fields.set(field, JSON.stringify(JSON.parse(text), (k, v) => (parts.includes(k) ? undefined : v)))
      }
      strip('schedule.initial', 'decidedAt')
      strip('completion.reading', 'observationId')
      strip('cancellation', 'canceledAt')
      // The server files work that a retirement canceled under another heading than work canceled before it. The reason says the same.
      const canceled = fields.get('cancellation')
      if (canceled) fields.set('cancellation', canceled.replace('"action":"retirement"', '"action":"oneOff"'))
      result.set(`${type}/${type === 'Definitions' ? schedules.get(id) : id}`, fields)
    }
  }
  return result
}
interface Difference { record: string; field: string | null; a: string; b: string }
function differences(a: Map<string, Map<string, string>>, b: Map<string, Map<string, string>>): Difference[] {
  return [...new Set([...a.keys(), ...b.keys()])].flatMap((record): Difference[] => {
    const [x, y] = [a.get(record), b.get(record)]
    // A unit that is retired gets no schedules from recommendations added later, and has no use for them.
    if ((!x || !y) && record.startsWith('Definitions/') && (x ?? y)!.get('status') === '"retired"' && ![a, b].some((s) => [...s].some(([r, f]) => r.startsWith('Tasks/') && f.get('definitionId') === JSON.stringify(record.slice('Definitions/'.length))))) return []
    if (!x || !y) return [{ record, field: null, a: x ? 'there' : 'missing', b: y ? 'there' : 'missing' }]
    return [...new Set([...x.keys(), ...y.keys()])].filter((f) => x.get(f) !== y.get(f)).map((field) => ({ record, field, a: x.get(field) ?? 'none', b: y.get(field) ?? 'none' }))
  })
}

interface About { type: string; id: string; fields: string[] }
/** The fields that each kind of note explains. One that is not listed here explains nothing. */
const NOTES: [RegExp, (m: RegExpMatchArray) => string[]][] = [
  [/have no use for (.*), so that/, (m) => Object.entries({ 'its meter': 'meterId', 'days of notice': 'calendarLeadDays', 'usage notice': 'usageLead', 'starting point': 'schedule.initial' }).filter(([words]) => m[1]!.includes(words)).map(([, f]) => f).concat('due')],
  [/it (counts for no date|still counts for|satisfied) /, () => ['completion.fixedDate']],
  [/the stored file keeps its name/, () => ['originalFilename']],
  [/its reading of .* (is more than the total|is not entered until)/, () => ['physicalReading', 'cumulativeReading', 'observedAt', 'source']],
  [/its reading of .* has no total/, () => ['completion.reading']],
  [/can't be recorded as a replacement/, () => ['replacesId']],
  [/its new starting point is not sent/, () => ['schedule.initial']],
  [/its deadline is not sent/, () => ['due']],
  [/an open task on a retired unit/, () => ['']],
  [/so the incident is not linked to/, () => ['taskIds']]
]
/** What the toolkit said about records by name, with the records it meant. */
async function meant(client: any, limits: string[]): Promise<About[]> {
  const known = limits.flatMap((l) => NOTES.flatMap(([words, fields]) => ((m) => (m ? [{ l, fields: fields(m) }] : []))(l.match(words))))
  if (!known.length) return []
  const dataset = await h.toolkit.readDataset(client)
  return Object.entries(dataset.records as Record<string, Record<string, any>>).flatMap(([type, all]) =>
    Object.keys(all).flatMap((id) => {
      const name = h.toolkit.nameOf(dataset, type, id)
      return known.filter(({ l }) => l.startsWith(`${name}:`) || l.startsWith(`${name} is`) || l.startsWith(`${name} can't`)).map(({ fields }) => ({ type: type.slice('shipkeeper'.length), id: plainId(type.slice('shipkeeper'.length), id), fields }))
    })
  )
}
const covers = (notes: About[], { record, field }: Difference) => notes.some((n) => `${n.type}/${n.id}` === record && n.fields.includes(field ?? ''))

/** What an inherited schedule keeps from setup.json when its entry goes. Pausing it shows in its status. */
const KEPT = ['meterId', 'calendarLeadDays', 'usageLead', 'category', 'severity', 'priority', 'status', 'schedule.initial', 'due']
/** Whether the toolkit explained a difference from a fresh start, and nothing in setup.json has settled it since. */
function isTold(difference: Difference, result: any, touched: Set<string>) {
  const { record, field, b } = difference
  if (touched.has(record) || touched.has(`${record}/${field}`) || covers(result.notes, difference)) return true
  const [type, id] = record.split('/') as [string, string]
  const canonical = type === 'Definitions' && id.includes(':') ? `inherited:${id}` : id
  // Nothing is written to a record whose question is open.
  const belongs = (c: any) => c.kind !== 'kept' && !c.soft
  const about = (c: any) => c.type === `shipkeeper${type}` && c.recordId === canonical
  const fits = (c: any) => !field || belongs(c) || !FIELDS[type]?.[c.group] || FIELDS[type]![c.group]!.some((f) => field === f || field.startsWith(`${f}.`) || f.startsWith(`${field}.`))
  if (result.told.some((c: any) => about(c) && c.reason && fits(c))) return true
  if (result.held.some((x: any) => x.key === `shipkeeper${type}/${canonical}`)) return true
  // An inherited schedule follows the model of its unit, which waits with the unit.
  const inherited = type === 'Definitions' && id.includes(':')
  if (inherited && (!field || ['status', 'due'].includes(field)) && result.held.some((x: any) => x.key === `shipkeeperComponents/${id.split(':')[0]}`)) return true
  // A circle has more than one record, and only one of them is named.
  if (field?.startsWith('parent') && result.told.some((c: any) => c.kind === 'cycle' && c.type === `shipkeeper${type}`)) return true
  // Records that the final file no longer mentions stay, and are listed. A fresh start has
  // the inherited schedules of each unit too, with the server's own settings.
  const kept = inherited && KEPT.includes(field ?? '') && ![difference.a, b].includes('"retired"')
  return (b === 'missing' || kept) && result.leftAlone.has(record)
}
/** The field of setup.json behind a compared value, where the two have other names. */
const SETUP: Record<string, Record<string, string>> = {
  Documents: { documentType: 'type' }, Meters: { offsets: 'changes', reading: 'currentReading' }, Components: { lifecycle: 'retired', 'link-replacesId': 'replaces' }, Definitions: { start: 'baseline' },
  Tasks: { deadline: 'due', evidence: 'documents', parent: 'partOf', serviceNotes: 'notes' }
}

const plainId = (type: string, id: string) => (type === 'Definitions' ? id.replace(/^inherited:/, '') : id)
class Wrong extends Error {}
/** Plays one sequence. Throws Wrong with the reason if the toolkit let the owner down. */
async function play(steps: Edit[], log: string[] = []) {
  const { workspace, api, home, populate } = await h.begin('sandbox')
  const sandbox = new h.toolkit.Client(h.boats.sandbox.origin)
  let file: Input = { format: 1 }
  let said: Input = file
  const touched = new Set<string>()
  const finished: string[] = []
  /** Fields that validate had the owner take out, which can have had an effect by then. */
  const dropped: string[] = []
  /** An answer can be to leave a field out, so what was said in earlier runs counts too. */
  const told: any[] = []
  const unused: About[] = []
  /** Every document that was marked as private, whatever became of its entry. */
  const hidden = new Set<string>()
  const run = async (label: string): Promise<any> => {
    let result
    try {
      result = await populate(file)
    } catch (error: any) {
      // Which counter a reading is from can be up to the owner, who then says so.
      const asked = (error.details ?? []).map((d: string) => d.match(/^(\S+) · reading\.counter: .*Use one of: ([^,]+)/))
      if (asked.length && asked.every(Boolean)) {
        for (const [, key, counter] of asked) for (const input of [file, said]) input.services.find((s: any) => s.key === key).reading.counter = counter
        log.push(`    asked for the counter of ${asked.map((m: string[]) => m[1])}`)
        return run(label)
      }
      throw new Wrong(`${label}: populate threw ${error.message} ${(error.details ?? []).join('; ')}`)
    }
    if (result.failed.length) throw new Wrong(`${label}: a step failed: ${result.failed.map((f: any) => `${f.step.label}: ${f.error.message}`).join('; ')}`)
    told.push(...result.conflicts)
    for (const c of result.conflicts) log.push(`    told: ${c.key ?? c.name}, ${c.label}: ${c.reason}`)
    for (const l of result.limits) log.push(`    note: ${l}`)
    // What the terms had no use for is gone, even if they have again.
    result.notes = await meant(sandbox, result.limits)
    if (result.limits.some((l: string) => / no use for /.test(l))) unused.push(...result.notes.filter((n: About) => n.type === 'Definitions'))
    const { keys } = workspace.read('keys.json')
    for (const d of (file.documents ?? []) as any[]) if (d.private && keys[d.key]) hidden.add(keys[d.key].id)
    return result
  }
  for (const { name, seed } of steps) {
    const r = new Random(seed)
    if (name.startsWith('webapp-')) {
      // The webapp refuses some edits too, such as removing a meter that is in use.
      const did = await WEBAPP[name.slice(7)]!(r, api).catch(() => null)
      for (const t of did ?? []) touched.add(t)
      log.push(`  ${name}: ${did ?? 'nothing'}`)
      continue
    }
    const next = structuredClone(file)
    const did = EDITS[name]!(r, next)
    for (const { file } of (next.documents ?? []) as any[]) if (file) writeFileSync(join(home, file), `file ${file}`)
    const valid = did && heed(next, workspace, dropped)
    // A deadline belongs to open work, so the file has no place for it any more. It stays.
    if (valid && name === 'finish') finished.push(did.slice('finish '.length))
    if (!valid) {
      log.push(`  ${name}: nothing`)
      continue
    }
    log.push(`  ${did}`)
    file = valid
    said = remember(said, file)
    await run(did)
  }
  await run('one more run')
  const last = await run('the last run')
  if (last.requests) throw new Wrong(`the last run: ${last.requests} writes, although nothing had changed`)

  // What the owner said must itself be a setup.json. What the toolkit could not use, it has to name.
  const whole = heed(said, workspace, dropped)
  if (!whole) throw new Wrong('the test put together a setup.json that is not valid')
  const fresh = await h.begin('fresh', workspace.read('keys.json', { format: 1, keys: {} }))
  for (const { file } of (whole.documents ?? []) as any[]) if (file) writeFileSync(join(fresh.home, file), `file ${file}`)
  let started
  try {
    started = await fresh.populate(whole)
  } catch (error: any) {
    throw new Wrong(`a fresh start threw ${error.message} ${(error.details ?? []).join('; ')}`)
  }
  started.told = started.conflicts
  started.notes = await meant(new h.toolkit.Client(h.boats.fresh.origin), started.limits)
  started.leftAlone = new Set()
  if (started.failed.length) throw new Wrong(`a fresh start failed: ${started.failed.map((f: any) => `${f.step.label}: ${f.error.message}`).join('; ')}`)

  const keys = workspace.read('keys.json').keys
  for (const key of finished) touched.add(`Tasks/${keys[key].id}/due`)
  // An earlier question still counts if leaving the field out was the answer. Otherwise the last run has to ask it again.
  const entry = new Map(Object.values(file).flatMap((l) => (Array.isArray(l) ? l : [])).map((e: any) => [keys[e.key]?.id, e]))
  const isAnswered = ({ type, recordId, group }: any) => {
    const e = entry.get(recordId)
    const fields = type === 'shipkeeperTasks' && group === 'notes' && file.services?.includes(e) ? ['taskNotes'] : group === 'recurrence' ? ['calendar', 'usage'] : [SETUP[type.slice('shipkeeper'.length)]?.[group] ?? group]
    return !e || fields.some((f) => e[f] === undefined)
  }
  const standing = [...last.conflicts, ...told.filter(isAnswered)]
  last.told = standing
  last.notes.push(...unused)
  // One question about an incident that was deleted stands for all its notes.
  const deleted = new Set(standing.filter((c) => c.type === 'shipkeeperIncidents' && c.group === 'removed').map((c) => c.recordId))
  for (const i of (whole.incidents ?? []) as any[]) if (deleted.has(keys[i.key].id)) for (const n of i.notes ?? []) touched.add(`IncidentNotes/${keys[`${i.key}/${n.key}`].id}`)
  // A field that names a record which is no longer in the file can't be given again.
  for (const [key, field] of dropped.map((d) => d.split('/') as [string, string])) {
    const group = { location: 'location', partOf: 'parent', due: 'deadline', documents: 'evidence', baseline: 'start', retired: 'lifecycle' }[field] ?? field
    if (!keys[key]) continue
    const type = keys[key].type.slice('shipkeeper'.length)
    for (const f of FIELDS[type]?.[group] ?? []) touched.add(`${type}/${plainId(type, keys[key].id)}/${f}`)
    // A service without its reading or scheduled date leaves its schedule due at another time.
    const schedule = ['reading', 'fixedDate'].includes(field) && (whole.services ?? []).find((s: any) => s.key === key)?.schedule
    if (schedule) touched.add(`Definitions/${plainId('Definitions', keys[schedule].id)}/due`)
  }
  // Scheduled work takes these from its schedule as that is at the time.
  for (const s of (whole.services ?? []) as any[]) {
    if (s.schedule) for (const f of ['category', 'severity', 'priority', 'description', 'title']) if (s[f] === undefined) touched.add(`Tasks/${keys[s.key].id}/${f}`)
    // Without a fixedDate of its own, which date a service takes depends on the order of entry. When the next is due must not.
    if (s.fixedDate === undefined) touched.add(`Tasks/${keys[s.key].id}/completion.fixedDate`)
  }
  // Records that are no longer in the file stay, and services keep counting.
  const gone = new Set(Object.entries(keys as Record<string, any>).filter(([key]) => !Object.values(whole).some((l) => Array.isArray(l) && l.some((e) => e.key === key))).map(([, k]) => k.id))
  const left = (await api.everything()).records
  for (const t of Object.values(left.Tasks!)) if (gone.has(t.id) && t.definitionId) for (const d of [left.Definitions![t.definitionId]]) touched.add(`Definitions/${d.templateId ? `${d.target.id}:${d.templateId}` : d.id}/due`)
  // So do the schedules of a recommendation that waits for an answer.
  const waiting = [...(whole.recommendations ?? []), ...(whole.components ?? [])].map((x: any) => keys[x.key].id).filter((x) => !left.Templates![x] && !left.Components![x])
  for (const c of (whole.components ?? []) as any[]) for (const t of (whole.recommendations ?? []) as any[]) if ([c, t].some((x) => waiting.includes(keys[x.key].id))) touched.add(`Definitions/${keys[c.key].id}:${keys[t.key].id}`)
  for (const d of Object.values(left.Definitions!)) if (d.templateId && (gone.has(d.target.id) || gone.has(d.templateId))) touched.add(`Definitions/${d.target.id}:${d.templateId}`)
  // Its meter can wait for an answer, or be gone from the file. A meter gone from the file stays aboard,
  // where a schedule of its equipment that names no meter takes it (D84). A fresh start has no such meter.
  const unsure = new Set(standing.filter((c) => c.type === 'shipkeeperMeters').map((c) => c.recordId))
  for (const d of Object.values(left.Definitions!)) {
    if (!d.meterId || !(unsure.has(d.meterId) || gone.has(d.meterId))) continue
    const key = `Definitions/${d.templateId ? `${d.target.id}:${d.templateId}` : d.id}`
    touched.add(`${key}/due`)
    touched.add(`${key}/meterId`)
  }
  for (const t of Object.values(left.Tasks!)) if (unsure.has(t.completion?.reading?.meterId)) touched.add(`Tasks/${t.id}/completion.reading`)
  // A meter removed aboard, and asked about, leaves the schedules of its unit and its parts unbound. A fresh start binds them (D84).
  const unsureUnits = new Set(((whole.meters ?? []) as any[]).filter((m) => unsure.has(keys[m.key].id) && m.component).map((m) => keys[m.component].id))
  const underUnsure = (id: string | null): boolean => id !== null && (unsureUnits.has(id) || underUnsure(left.Components![id]?.parentComponentId ?? null))
  for (const d of Object.values(left.Definitions!)) {
    if (d.meterId || d.target.kind !== 'component' || !underUnsure(d.target.id)) continue
    const key = `Definitions/${d.templateId ? `${d.target.id}:${d.templateId}` : d.id}`
    touched.add(`${key}/due`)
    touched.add(`${key}/meterId`)
  }
  // A unit that waits to be retired or replaced keeps its schedules, and its replacement has no link yet.
  const staying = new Set(standing.filter((c) => c.type === 'shipkeeperComponents' && c.group === 'lifecycle').map((c) => c.recordId))
  for (const d of Object.values(left.Definitions!)) if (staying.has(d.target.id)) for (const f of ['status', 'due']) touched.add(`Definitions/${d.templateId ? `${d.target.id}:${d.templateId}` : d.id}/${f}`)
  for (const c of (whole.components ?? []) as any[]) if (c.replaces && staying.has(keys[c.replaces].id)) touched.add(`Components/${keys[c.key].id}/replacesId`)
  for (const s of (whole.services ?? []) as any[]) if (s.schedule && !left.Tasks![keys[s.key].id]) touched.add(`Definitions/${plainId('Definitions', keys[s.schedule].id)}/due`)
  for (const t of Object.values(left.Tasks!)) {
    const d = left.Definitions![t.definitionId]
    if (d && last.notes.some((n: About) => n.type === 'Tasks' && n.id === t.id && n.fields.includes('completion.fixedDate'))) touched.add(`Definitions/${d.templateId ? `${d.target.id}:${d.templateId}` : d.id}/due`)
  }
  // Listed by name, as left alone. What a job is for can have another name in the webapp.
  const bare = (n: string) => n.replace(/ \(.*$/, '')
  const listedNames = new Set(last.notInInput.map(bare))
  // Every unit of a model has an inherited schedule of the same title, so only the one whose entry went counts.
  const isListed = (id: string, name: string) => listedNames.has(bare(name)) && (!id.startsWith('inherited:') || gone.has(id))
  const { records: kept } = await h.toolkit.readDataset(sandbox)
  last.leftAlone = new Set(Object.entries(kept as Record<string, Record<string, any>>).flatMap(([type, all]) => Object.keys(all).filter((x) => isListed(x, h.toolkit.nameOf({ records: kept }, type, x))).map((x) => `${type.slice('shipkeeper'.length)}/${plainId(type.slice('shipkeeper'.length), x)}`)))
  // An incident stands for its notes.
  for (const n of Object.values((await api.everything()).records.IncidentNotes!)) if (last.leftAlone.has(`Incidents/${n.incidentId}`)) last.leftAlone.add(`IncidentNotes/${n.id}`)
  let here = await contents(api)
  const { records } = await api.everything()
  const names = new Map<string, string>()
  for (const [type, all] of Object.entries(records)) {
    for (const x of Object.values(all)) names.set(`${type}/${type === 'Definitions' && x.templateId ? `${x.target.id}:${x.templateId}` : x.id}`, x.displayName ?? x.name ?? x.title ?? x.procedure?.title ?? x.modelNumber)
  }
  const unexplained = differences(here, await contents(fresh.api)).filter((d) => !isTold(d, last, touched) && !isTold(d, started, touched))
  if (unexplained.length) throw new Wrong(`differs from a fresh start, and nobody was told: ${unexplained.slice(0, 4).map((d) => `${d.record} ${names.get(d.record) ?? ''} ${d.field ?? ''}: ${d.a} instead of ${d.b}`).join(' | ')}`)

  // Then to an empty vessel.
  h.boats.vessel.clear()
  const client = new h.toolkit.Client(h.boats.vessel.origin)
  const propose = () => h.toolkit.plan(workspace, client).catch((error: any) => {
    throw new Wrong(`plan threw ${error.message} ${(error.details ?? []).join('; ')}`)
  })
  const exposed = [...hidden].filter((id) => here.has(`Documents/${id}`))
  if (exposed.length) {
    const refusal = await h.toolkit.plan(workspace, client).then(() => null, (error: any) => error)
    if (!/private document/.test(refusal?.message) || refusal.details.length !== exposed.length) throw new Wrong(`plan would send a private document: ${exposed.map((id) => names.get(`Documents/${id}`))}`)
    // As it says: unlink them, and delete them.
    const left = (await api.everything()).records
    for (const [ownerKind, owners] of [['model', 'Models'], ['component', 'Components'], ['template', 'Templates'], ['task', 'Tasks'], ['incident', 'Incidents']] as const) {
      for (const ownerId of Object.keys(left[owners]!)) {
        for (const { documentId, section } of await api.call('listDocumentLinks', { ownerKind, ownerId })) if (exposed.includes(documentId)) await api.call('unlinkDocument', { ownerKind, ownerId, documentId, section })
      }
    }
    for (const id of exposed) await api.call('removeRecord', { type: 'documents', id, expectedRevision: left.Documents![id].revision })
    here = await contents(api)
  }
  const plan = await propose()
  const open = plan.conflicts.filter((c: any) => !c.decision)
  if (open.length) throw new Wrong(`plan asks about an empty vessel: ${open.map((c: any) => `${c.name}, ${c.label}: ${c.reason}`).join('; ')}`)
  const applied = await h.toolkit.apply(workspace, client, { planId: plan.id, confirm: plan.destination.id, report() {} })
  if (applied.failed?.length || applied.state !== 'applied') throw new Wrong(`apply ${applied.state}: ${(applied.failed ?? []).map((f: any) => `${f.step.label}: ${f.error.message}`).join('; ')}`)
  const checked = await h.toolkit.verify(workspace, client, {})
  if (!checked.ok) throw new Wrong(`verify: ${checked.problems.join('; ')}`)
  const aboard = await contents(new Api(h.boats.vessel.origin))
  if ([...hidden].some((id) => aboard.has(`Documents/${id}`))) throw new Wrong('a private document is aboard')
  const listed: About[] = [...(await meant(sandbox, plan.limits)), ...plan.notes.filter((n: any) => /Reading$/.test(n.kind)).map((n: any) => ({ type: 'Meters', id: n.id, fields: ['physicalReading', 'cumulativeReading', 'observedAt', 'source'] }))]
  const order = async (of: Api) => Object.values(await of.list('Incidents')).map((i) => [i.id, i.notes.map((n: any) => n.id)]).sort()
  if (JSON.stringify(await order(api)) !== JSON.stringify(await order(new Api(h.boats.vessel.origin)))) throw new Wrong('the notes of an incident have another order aboard')
  const lost = differences(here, aboard).filter((d) => !covers(listed, d))
  if (lost.length) throw new Wrong(`the vessel differs from the sandbox: ${lost.slice(0, 4).map((d) => `${d.record} ${names.get(d.record) ?? ''} ${d.field ?? ''}: ${d.a} in the sandbox, ${d.b} aboard`).join(' | ')}`)
}

function sequence(seed: number): Edit[] {
  const r = new Random(seed)
  const kinds = [...Array(8).fill('add'), ...Array(3).fill('change'), 'clear', 'leaveOut', 'leaveOut', 'correct', 'correct', 'terms', 'terms', 'model', 'retire', 'finish', 'reopen', 'retarget', 'retarget', 'investigate', 'investigate', 'investigate', 'investigate', 'private', 'private', 'unlist', 'unlist', 'undate', 'remove', ...Object.keys(WEBAPP).map((w) => `webapp-${w}`)]
  // Something to work with first.
  return Array.from({ length: 10 + STEPS }, (_, n) => ({ name: n < 10 ? 'add' : r.pick(kinds), seed: r.int(2 ** 31) }))
}
/** The kind of failure, without the names and numbers that differ between two of them. */
const kindOf = (message: string) => message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\w+-[0-9a-z]{4,}|[A-Z]\w+?\d+|\d+/g, '_').replace(/^[^:]*: (?=a step|populate)/, '').slice(0, 60)

async function attempt(steps: Edit[], log?: string[]) {
  try {
    await play(steps, log)
    return null
  } catch (error) {
    if (error instanceof Wrong) return error.message
    throw error
  }
}
async function shorten(steps: Edit[], message: string) {
  let best = steps
  for (let size = Math.ceil(best.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let at = 0; at < best.length; ) {
      const shorter = [...best.slice(0, at), ...best.slice(at + size)]
      const now = await attempt(shorter)
      if (now && kindOf(now) === kindOf(message)) best = shorter
      else at += size
    }
  }
  return best
}

it.each(seeds)('builds up the same boat as a fresh start, seed %i', async (seed) => {
  const steps = sequence(seed)
  const message = await attempt(steps)
  if (message === null) return
  const short = process.env.TOOLKIT_SEEDS_QUICK ? steps : await shorten(steps, message)
  const log: string[] = []
  const why = (await attempt(short, log)) ?? message
  expect.fail(`seed ${seed}: ${why}\n${log.join('\n')}`)
}, 300_000)
