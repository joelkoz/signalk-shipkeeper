// Fills the sandbox: from the owner's input, or from a copy of the vessel.
import { randomUUID } from 'node:crypto'
import { countRecords, emptyDataset, invert, isEmpty, readDataset, translate } from './dataset.mjs'
import { agreement, differencesBetween, work } from './engine.mjs'
import { Executor, Outdated, newTally } from './execute.mjs'
import { assignIds, loadInput, toDataset, validateInput } from './input.mjs'
import { Journal } from './journal.mjs'
import { inWords, namesIn } from './report.mjs'
import { connectSandbox, updateSandbox } from './sandbox.mjs'
import { ToolkitError, same } from './util.mjs'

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
  requireValid(data, workspace)
  const { client, installation, sandbox } = await connectSandbox(workspace)
  if (installation.generation) report('Automatic generation is on in the sandbox. Tasks may appear while you work.')
  const keys = assignIds(data, workspace)
  const { dataset: source, realReadings } = await toDataset(data, keys, workspace)
  workspace.write('readings.json', { format: 1, real: realReadings })
  const journal = journalFor(workspace, installation.id).round('input')
  const memory = workspace.read(MEMORY, { format: 1, agreed: {} })
  const before = sandbox.baseline ? rememberedFor(workspace, sandbox, memory.agreed, data, keys) : {}
  const { plan, outcome, dest, tally } = await settle({ client, journal, workspace, source, report, before })
  const now = tally.requests ? await readDataset(client) : dest
  const agreed = agreement(translate(source, journal.links), now)
  journal.agree(agreed)
  workspace.write(MEMORY, { format: 1, agreed: combine(memory.agreed, agreed) })
  const named = namesIn(plan.source, now)
  const names = new Map(Object.entries(keys).map(([key, { type, id }]) => [`${type}/${id}`, key]))
  return {
    ...tally,
    written: tally.done,
    failed: outcome.failed,
    skipped: outcome.skipped,
    // Any edit made in the webapp is reported, whether or not the input changed too.
    conflicts: [...plan.conflicts, ...plan.kept.map((k) => ({ ...k, recordId: k.id, reason: 'Changed in the webapp. The sandbox value was kept.' }))].map((c) => ({ ...c, key: names.get(`${c.type}/${c.recordId}`) ?? null, shown: inWords(c, named) })),
    held: plan.held,
    limits: plan.limits,
    notInInput: plan.notes.filter((n) => n.kind === 'missingFromSource').map((n) => n.name),
    counts: countRecords(now)
  }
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
function rememberedFor(workspace, sandbox, agreed, data, keys) {
  const { dataset } = workspace.read(`sandboxes/${sandbox.id}.copy.json`)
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
    const held = [...earlier.map((b) => b.dataset.records[copy.type][copy.id]?.values[group]).filter((v) => v !== undefined), ...vessel.valuesOf(key, group)]
    const changedAboard = held.length > 0 && !held.some((v) => same(v, copy.values[group]))
    return changedAboard || held.some((v) => same(v, said)) ? said : copy.values[group]
  }
  const remembered = {}
  for (const [key, values] of Object.entries(agreed)) {
    const copy = copied(key)
    if (copy) remembered[key] = Object.fromEntries(Object.entries(values).map(([g, said]) => [g, origin(key, copy, g, said)]).filter(([, v]) => v !== undefined))
    // A record missing from the copy was either removed aboard, or never sent.
    else if (onceAboard.has(key)) remembered[key] = values
  }
  // Naming a record by its ID says that its values are to be changed.
  for (const record of Object.values(data).flatMap((list) => (Array.isArray(list) ? list : []))) {
    // A private document has no record anywhere, whatever its entry says.
    if (!record.id || !keys[record.key]) continue
    const { type, id } = keys[record.key]
    const copy = copied(`${type}/${id}`)
    if (copy) remembered[`${type}/${id}`] ??= copy.values
  }
  return remembered
}

/** Compares and writes, comparing again if the sandbox changes meanwhile. */
async function settle({ client, journal, workspace, source, report, before = {}, copying = false }) {
  const tally = newTally()
  for (let idle = 0, requests = 0; ; ) {
    const dest = await readDataset(client)
    const empty = emptyDataset()
    const plan = work({ source, sourceBase: empty, dest, destBase: empty, links: {}, decisions: {}, journal, before, copying })
    const executor = new Executor({ client, journal, workspace, dest, source: plan.source, planId: randomUUID(), report, tally })
    try {
      if (journal.units.size) {
        const failed = await executor.finishUnits({ anyPlan: true })
        if (journal.units.size) return { plan, dest, tally, outcome: { failed, skipped: [] } }
        continue
      }
      return { plan, dest, tally, outcome: await executor.run(plan.steps) }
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
  const { plan, outcome } = await settle({ client, journal, workspace, source: baseline.dataset, report, copying: true })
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
