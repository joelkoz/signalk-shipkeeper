// Fills the sandbox: from the owner's input, or from a copy of the vessel.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { countRecords, emptyDataset, invert, isEmpty, readDataset, translate, upToDate } from './dataset.mjs'
import { adviceOn } from './advice.mjs'
import { agreement, differencesBetween, onlyGiven, work } from './engine.mjs'
import { Executor, Outdated, newTally } from './execute.mjs'
import { recordKey } from './compare.mjs'
import { assignIds, completeInput, loadInput, toDataset, validateInput } from './input.mjs'
import { Journal } from './journal.mjs'
import { tidied } from './model.mjs'
import { privateDocuments } from './private.mjs'
import { inWords, namesIn } from './report.mjs'
import { connectSandbox, sandboxRecord, updateSandbox } from './sandbox.mjs'
import { ToolkitError, fingerprint, pick, same } from './util.mjs'

/** How often to compare again when the owner edits the sandbox during a run. */
const ROUNDS = 5
export const journalFor = (workspace, installationId) => new Journal(workspace.path('destinations', installationId, 'journal.jsonl'), installationId)

export function requireValid(data, workspace) {
  const problems = validateInput(data, workspace)
  if (problems.length) {
    throw new ToolkitError(`setup.json has ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}, so nothing was written`, problems.map((p) => `${p.key}${p.field ? ` · ${p.field}` : ''}: ${p.message}`))
  }
}

/** Applies setup.json to the sandbox. Running it again writes only what changed. */
export async function populate(workspace, report) {
  const data = loadInput(workspace)
  // Remembered before anything can refuse the file, such as a link to a private document.
  await privateDocuments(workspace)
  requireValid(data, workspace)
  const { client, installation, sandbox } = await connectSandbox(workspace)
  if (installation.generation) report('Automatic generation is on in the sandbox. Tasks may appear while you work.')
  const keys = assignIds(data, workspace)
  const { dataset: source, realReadings } = await toDataset(data, keys, workspace)
  const readings = rememberReadings(workspace, realReadings)
  const journal = journalFor(workspace, installation.id).round('input')
  const memory = workspace.read(MEMORY, { format: 1, agreed: {} })
  const before = sandbox.baseline ? rememberedFor(workspace, sandbox, memory.agreed) : {}
  // It was entered as a service, and setup.json says since that it still has to be done.
  const reopened = (data.tasks ?? []).map((w) => source.records.shipkeeperTasks[keys[w.key].id]).filter((t) => memory.agreed[recordKey(t.type, t.id)]?.lifecycle?.state === 'completed')
  for (const t of reopened) t.info.shouldBeOpen = true
  for (const t of Object.values(source.records.shipkeeperTasks)) t.info.neverFixed = t.info.openFixedDate && memory.agreed[recordKey(t.type, t.id)]?.fixedDate === undefined
  const prepare = (dest) => {
    const given = translate(source, journal.links)
    return { source: completeInput(given, dest, sandbox.timeZone), before: withFirstOpinions(given, dest, journal, before) }
  }
  const givenReadings = ({ sourceId, id }) => readings.filter((r) => r.id === (sourceId ?? id)).map((r) => pick(r, ['physical', 'observedAt']))
  const { plan, outcome, dest, tally, compareWith } = await settle({ client, journal, workspace, prepare, report, givenReadings })
  const now = tally.requests ? await readDataset(client) : dest
  // Compared again, because only now is it known which meter the server found for a schedule that names none.
  const after = tally.requests ? compareWith(now) : plan
  const agreed = agreement(onlyGiven(tidied(after.source), source), now)
  for (const { type, id } of reopened) if (now.records[type][id]?.values.lifecycle.state === 'pending') agreed[recordKey(type, id)].lifecycle = { state: 'pending' }
  journal.agree(combine(agreed, filledIn(source, now, journal)))
  workspace.write(MEMORY, { format: 1, agreed: combine(memory.agreed, agreed) })
  const named = namesIn(plan.source, now)
  const names = new Map(Object.entries(keys).map(([key, { type, id }]) => [`${type}/${id}`, key]))
  const exposed = (await privateDocuments(workspace))(now.records)
  const hidden = new Set(exposed.map(({ record }) => record.id))
  const conflicts = [
    ...plan.conflicts,
    ...plan.kept.filter((k) => !plan.conflicts.some((c) => c.recordId === k.id && c.group === k.group)).map((k) => ({ ...k, recordId: k.id, kind: 'kept' })),
    ...exposed.map(({ record: { type, id, values }, twin }) => ({ type, recordId: id, twin, name: values.title, label: 'private', group: 'private', kind: 'private', original: null, vessel: 'has a copy', sandbox: 'private' }))
  ]
  const where = { isAboard: isAboard(workspace), isCopy: Boolean(sandbox.baseline) }
  const result = {
    ...tally,
    written: tally.done,
    failed: outcome.failed,
    skipped: outcome.skipped,
    // Any edit made in the webapp is reported, whether or not the input changed too.
    conflicts: conflicts.map((c) => ({ ...c, reason: adviceOn(c, where), key: names.get(`${c.type}/${c.recordId}`) ?? null, shown: inWords(c, named) })),
    held: plan.held,
    limits: tally.requests ? allLimits(plan.limits, after.limits) : plan.limits,
    notInInput: plan.notes.filter((n) => n.kind === 'missingFromSource' && !hidden.has(n.id)).map((n) => n.name),
    counts: countRecords(now)
  }
  workspace.write(POPULATED, { format: 1, installationId: installation.id, input: fingerprint(data), left: notEntered(result) })
  return result
}

const POPULATED = 'populated.json'
/** What setup.json says and the sandbox doesn't have. Edits made in the webapp are the owner's own, so they don't count. */
function notEntered({ conflicts, held, failed, skipped, limits }) {
  return [
    ...conflicts.filter((c) => c.kind !== 'kept' || !c.group).map((c) => `${c.key ?? c.name}, ${c.label}: ${c.reason}`),
    // The question about a record says already that it waits.
    ...held.filter((h) => h.name !== h.because).map((h) => `${h.name}: held back because of ${h.because}`),
    ...failed.map((f) => `${f.step.label}: ${f.error.message}`),
    ...skipped.map((k) => `${k.step.label}: not done because of ${k.because}`),
    // These have no effect in the sandbox either.
    ...limits.filter((l) => !l.includes(' have no use for '))
  ]
}
/** What `plan` has to say about setup.json, which it doesn't send itself. */
export function leftOut(workspace, installationId) {
  const last = workspace.read(POPULATED, null)
  const isCurrent = last?.installationId === installationId
  const left = isCurrent ? last.left : []
  if (!existsSync(workspace.inputFile) || (isCurrent && last.input === fingerprint(loadInput(workspace)))) return left
  return [isCurrent ? 'setup.json changed since the last populate, so the sandbox may lack some of it. To send that too, run populate, then plan again.' : 'populate has not entered setup.json in this sandbox. To send what it says, run populate, then plan again.', ...left]
}

/** Values that the server chose for a new service. Without them, they would look like edits made in the webapp. */
function filledIn(source, now, journal) {
  const filled = {}
  for (const { type, id, values } of Object.values(translate(source, journal.links).records.shipkeeperTasks)) {
    const key = recordKey(type, id)
    const aboard = now.records[type][id]
    if (!aboard || !journal.created.has(key)) continue
    const chosen = ['title', 'description', 'category', 'severity', 'priority', 'fixedDate'].filter((g) => values[g] === undefined && aboard.values[g] !== undefined && journal.agreed[key]?.[g] === undefined)
    if (chosen.length) filled[key] = pick(aboard.values, chosen)
  }
  return filled
}

/**
 * What an edit in setup.json started from, if nothing tells: the record as it is.
 * What it has and the edit doesn't is then taken away. A document that is linked to
 * a unit was linked by someone, and setup.json never knew of it. So of these, only
 * the ones that both have count, and the others stay and are reported (D128).
 */
function startOfEdit(type, group, given, aboard) {
  return type === 'shipkeeperComponents' && group === 'documents' ? aboard.filter((id) => given.includes(id)) : aboard
}

/**
 * A field that setup.json gives for the first time is an edit to the record as it
 * is, whatever it held before. Only what this sandbox got from setup.json itself
 * is known from the start. The text of a note is the exception: a first text never
 * replaces one that someone wrote there, so it stays a question until the two agree.
 * A first list of the documents of a unit only adds to those it has.
 */
function withFirstOpinions(given, dest, journal, before) {
  const result = { ...before }
  for (const [type, all] of Object.entries(given.records)) {
    for (const { id, values } of Object.values(all)) {
      const key = `${type}/${id}`
      const aboard = dest.records[type][id]
      if (!aboard || journal.created.has(key)) continue
      const first = Object.keys(values).filter((g) => !(type === 'shipkeeperIncidentNotes' && g === 'text') && before[key]?.[g] === undefined && journal.agreed[key]?.[g] === undefined && aboard.values[g] !== undefined)
      if (first.length) result[key] = { ...result[key], ...Object.fromEntries(first.map((g) => [g, startOfEdit(type, g, values[g], aboard.values[g])])) }
    }
  }
  return result
}

/**
 * Every reading that setup.json ever gave was read from a counter, also after it
 * was left out. `now` marks the ones it still gives.
 */
function rememberReadings(workspace, present) {
  const given = (o) => present.some((p) => p.id === o.id && p.observedAt === o.observedAt && same(p.physical, o.physical))
  const { real } = workspace.read('readings.json', { real: [] })
  const all = [...real.filter((o) => !given(o)).map((o) => ({ ...o, now: false })), ...present.map((o) => ({ ...o, now: true }))]
  workspace.write('readings.json', { format: 1, real: all })
  return all
}

/** Whether a vessel has a record, or a reading of one, as far as this workspace knows. */
function isAboard(workspace) {
  const { current, previous = [] } = sandboxRecord(workspace)
  const sandboxes = new Set([current, ...previous].map((s) => s?.installationId))
  const copy = current?.baseline ? upToDate(workspace.read(`sandboxes/${current.id}.copy.json`).dataset) : null
  const vessels = workspace.folders('destinations').filter((id) => !sandboxes.has(id)).map((id) => journalFor(workspace, id))
  const sent = new Set(vessels.flatMap((v) => [...v.everAgreed()]))
  return (type, id, reading) => {
    if (!reading) return Boolean(copy?.records[type][id]) || sent.has(recordKey(type, id))
    const known = [...(copy?.records[type][id]?.info.observations ?? []), ...vessels.flatMap((v) => v.valuesOf(recordKey(type, id), 'reading'))]
    return known.some((o) => o?.observedAt === reading.observedAt && same(o.physical, reading.physical))
  }
}

/** Some limits only show once the changes are made. What a schedule has no use for is named once. */
function allLimits(before, after) {
  const about = (l) => l.split(' have no use for ')[0]
  return [...before, ...after.filter((l) => !before.includes(l) && !(about(l) !== l && before.some((b) => about(b) === about(l))))]
}

/** What setup.json last agreed on with any sandbox. */
const MEMORY = 'input.json'
const combine = (a, b) => {
  const result = { ...a }
  for (const [record, values] of Object.entries(b)) result[record] = { ...result[record], ...values }
  return result
}

/**
 * In a copy of the vessel, setup.json is older than the records it once made.
 * Comparing with what it last said shows which values changed aboard since, so
 * they are kept and reported instead of being put back.
 */
function rememberedFor(workspace, sandbox, agreed) {
  const dataset = upToDate(workspace.read(`sandboxes/${sandbox.id}.copy.json`).dataset)
  const baseline = workspace.read(`baselines/${sandbox.baseline}.json`)
  const vessel = journalFor(workspace, baseline.dataset.installation.id)
  const onceAboard = vessel.everAgreed()
  const copied = (key) => {
    const [type, ...id] = key.split('/')
    return dataset.records[type]?.[id.join('/')]
  }
  const { restoredAt } = vessel
  // Copies from before a restored backup say nothing about what is aboard now.
  const earlier = workspace.list('baselines').map((f) => workspace.read(`baselines/${f}`)).filter((b) => b.id !== baseline.id && (!restoredAt || b.pulledAt > restoredAt))
  /**
   * What setup.json last said counts as the common origin if the vessel ever held
   * it, or if the crew changed the value since. Otherwise it is an edit that was
   * never sent, and it is made again.
   */
  const origin = (key, copy, group, said) => {
    const held = [...earlier.map((b) => b.dataset.records[copy.type]?.[copy.id]?.values[group]).filter((v) => v !== undefined), ...vessel.valuesOf(key, group)]
    const changedAboard = held.length > 0 && !held.some((v) => same(v, copy.values[group]))
    return changedAboard || held.some((v) => same(v, said)) ? said : startOfEdit(copy.type, group, said, copy.values[group])
  }
  const remembered = {}
  for (const [key, values] of Object.entries(agreed)) {
    const copy = copied(key)
    if (copy) remembered[key] = Object.fromEntries(Object.entries(values).map(([g, said]) => [g, origin(key, copy, g, said)]).filter(([, v]) => v !== undefined))
    // A record missing from the copy was either removed aboard, or never sent.
    else if (onceAboard.has(key)) remembered[key] = values
  }
  return remembered
}

/** Compares and writes, comparing again if the sandbox changes meanwhile. */
async function settle({ client, journal, workspace, prepare, report, givenReadings = null, copying = false }) {
  const tally = newTally()
  const compareWith = (dest) => {
    const empty = emptyDataset()
    const { source, before } = prepare(dest)
    return work({ source, sourceBase: empty, dest, destBase: empty, links: {}, decisions: {}, journal, before, givenReadings, copying })
  }
  for (let idle = 0, requests = 0; ; ) {
    const dest = await readDataset(client)
    const plan = compareWith(dest)
    const executor = new Executor({ client, journal, workspace, dest, source: plan.source, planId: randomUUID(), report, tally })
    try {
      if (journal.units.size) {
        const failed = await executor.finishUnits({ anyPlan: true })
        if (journal.units.size) return { plan, dest, tally, compareWith, outcome: { failed, skipped: [] } }
        continue
      }
      const outcome = await executor.run(plan.steps)
      // The next comparison says which starting points have no effect.
      if (executor.moot.size && !outcome.failed.length) continue
      return { plan, dest, tally, outcome, compareWith }
    } catch (error) {
      idle = tally.requests > requests ? 0 : idle + 1
      requests = tally.requests
      if (!(error instanceof Outdated) || idle >= ROUNDS) throw Object.assign(error, { written: { ...tally } })
    }
  }
}

/**
 * Recreates the vessel's records in an empty sandbox. The copy is then read
 * back and kept, because later edits are judged against what the sandbox really
 * held, including anything the API can't reproduce.
 */
export async function seed(workspace, baseline, report) {
  const { client, installation, sandbox } = await connectSandbox(workspace)
  const file = `sandboxes/${sandbox.id}.copy.json`
  if (sandbox.baseline === baseline.id) return { ...workspace.read(file).result, already: true, counts: countRecords(await readDataset(client)) }
  if (sandbox.baseline) throw new ToolkitError('This sandbox already holds another copy of the vessel. Run: shipkeeper-setup sandbox rebuild')
  if (sandbox.seeding !== baseline.id) {
    if (!isEmpty(await readDataset(client))) throw new ToolkitError('The sandbox already has records. Run sandbox rebuild first, then load the vessel into the empty sandbox.')
    updateSandbox(workspace, { seeding: baseline.id })
  }
  const journal = journalFor(workspace, installation.id).round('copy')
  const { plan, outcome } = await settle({ client, journal, workspace, prepare: () => ({ source: baseline.dataset, before: {} }), report, copying: true })
  const copy = await readDataset(client)
  const links = plan.links
  for (const [type, ids] of Object.entries(journal.links)) links[type] = { ...links[type], ...ids }
  const step = ({ label }) => ({ label })
  // Kept with the copy, so that running this again doesn't make it look complete.
  const result = {
    failed: outcome.failed.map((f) => ({ step: step(f.step), error: { message: f.error.message, code: f.error.code ?? null } })),
    skipped: outcome.skipped.map((k) => ({ step: step(k.step), because: k.because })),
    limits: plan.limits,
    differences: differencesBetween(translate(baseline.dataset, links), copy)
  }
  workspace.write(file, { format: 1, baseline: baseline.id, links: invert(links), dataset: copy, result })
  updateSandbox(workspace, { baseline: baseline.id, seeding: null })
  return { ...result, already: false, counts: countRecords(copy) }
}
