// Moves the reviewed sandbox to the vessel: pull, plan, apply and verify. The
// vessel stays in charge. Only an approved plan writes to it, and only while the
// facts it was approved on still hold.
import { randomUUID } from 'node:crypto'
import { adviceOnPrivate } from './advice.mjs'
import { recordKey, sayReading } from './compare.mjs'
import { allRecords, contentOf, countRecords, emptyDataset, isEmpty, nameOf, readDataset, readInstallation, readNote, translate, upToDate, uploadsIn } from './dataset.mjs'
import { agreement, approvals, unseen, work } from './engine.mjs'
import { Executor, Outdated, checkFile, newTally } from './execute.mjs'
import { GROUPS, LABELS, SERVICE_GROUPS, TYPES, has, inheritedId, setDifference, tidied } from './model.mjs'
import { journalFor, leftOut } from './populate.mjs'
import { privateDocuments } from './private.mjs'
import { describeValue, inWords, namesIn, readingNotes, renderPlan } from './report.mjs'
import { connectSandbox, sandboxRecord } from './sandbox.mjs'
import { say } from './units.mjs'
import { ToolkitError, eachLimit, fingerprint, pick, plural, readJson, same, tidy, writeJson, writeText } from './util.mjs'

const ROUNDS = 8
const FORMAT = 2
const compatible = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.'))
  return x[0] === y[0] && (x[0] !== '0' || x[1] === y[1])
}
const newId = () => `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`

// Pull

/** Copies the vessel's records and files. The result is only kept if it is complete. */
export async function pull(workspace, client) {
  const dataset = await readDataset(client, { workspace, files: true })
  const id = newId()
  const baseline = { format: FORMAT, id, pulledAt: new Date().toISOString(), address: client.origin, dataset }
  const journal = journalFor(workspace, dataset.installation.id)
  const older = isRestored(journal, dataset)
  // Plans and sandboxes from before say nothing about what is aboard now.
  if (older) journal.write({ state: 'restored' })
  const restored = older || askAboutMissing(workspace, journal, dataset)
  workspace.write(`baselines/${id}.json`, baseline)
  journal.saw(allRecords(dataset))
  return { id, restored, installation: dataset.installation, counts: countRecords(dataset), files: uploadsIn(dataset).length, changedWhileReading: dataset.changedWhileReading }
}
const revisionIn = (dataset) => (key) => {
  const [type, ...id] = key.split('/')
  return dataset.records[type]?.[id.join('/')]?.revision ?? null
}
const isRestored = (journal, dataset) => journal.isOlder(revisionIn(dataset))
const RESTORED = 'Records aboard are older than they were, so a backup was restored.'
const PULL_AGAIN = 'Pull it, rebuild the sandbox and load the copy with: populate --baseline. Then run populate to apply setup.json again. Edits you made only in the old sandbox stay in its folder and have to be made again.'
/** A backup put back aboard undoes transfers, so nothing known from before it still holds. */
function checkNotRestored(workspace, journal, dataset, sandbox) {
  if (isRestored(journal, dataset)) throw new ToolkitError(`${RESTORED} ${PULL_AGAIN}`)
  askAboutMissing(workspace, journal, dataset)
  if (journal.restoredAt && sandbox.createdAt < journal.restoredAt) throw new ToolkitError(`The vessel was restored from a backup after this sandbox was made. ${PULL_AGAIN}`)
}
const MISSING = 'vessel/missing'
/**
 * Stops to ask why records of an earlier transfer are gone, once for the same
 * records. Returns whether the answer was that a backup was restored.
 */
function askAboutMissing(workspace, journal, dataset) {
  const gone = journal.missing(revisionIn(dataset))
  if (!gone.size) return false
  const names = [...gone].map(([key, name]) => `${LABELS[key.slice(0, key.indexOf('/'))][0]} ${name ?? key.slice(key.indexOf('/') + 1)}`)
  const about = fingerprint([...gone.keys()].sort())
  const file = readJson(workspace.decisionsFile, { format: FORMAT, decisions: {} })
  file.decisions ??= {}
  const given = file.decisions[MISSING]
  const choose = given?.about === about ? given.choose : null
  if (choose === 'deleted') journal.write({ state: 'deleted', records: [...gone.keys()] })
  if (choose === 'restored') journal.write({ state: 'restored' })
  if (choose === 'deleted' || choose === 'restored') return choose === 'restored'
  file.decisions[MISSING] = { question: 'An earlier transfer added these records, and they are no longer aboard. Did the crew delete them, or was a backup restored?', records: names, choices: ['deleted', 'restored'], about, choose: null }
  writeJson(workspace.decisionsFile, file)
  throw new ToolkitError(`${plural(gone.size, 'record')} of an earlier transfer ${gone.size === 1 ? 'is' : 'are'} no longer aboard. Did the crew delete ${gone.size === 1 ? 'it' : 'them'}, or was a backup restored?`, [...names, `Answer in decisions.json under ${MISSING}: choose deleted or restored. Then run the same command again.`])
}

export function latestBaseline(workspace, id) {
  const current = (baseline) => ({ ...baseline, dataset: upToDate(baseline.dataset) })
  if (!id) {
    const latest = workspace.list('baselines').map((f) => workspace.read(`baselines/${f}`)).sort((a, b) => (a.pulledAt < b.pulledAt ? 1 : -1))[0]
    if (!latest) throw new ToolkitError('Nothing has been pulled yet. Run: shipkeeper-setup pull --from <address>')
    return current(latest)
  }
  return current(workspace.read(`baselines/${id}.json`))
}

/** Where the vessel last pulled keeps its calendar, or undefined before any pull. */
export function pulledTimeZone(workspace) {
  return workspace.list('baselines').length ? latestBaseline(workspace).dataset.installation.timeZone : undefined
}

// Plan

/** What the sandbox held when it was created, and what the vessel held then. */
function bases(workspace, sandbox) {
  if (!sandbox.baseline) return { sourceBase: emptyDataset(), destBase: emptyDataset(), links: {}, installationId: null }
  const copy = workspace.read(`sandboxes/${sandbox.id}.copy.json`)
  const baseline = latestBaseline(workspace, sandbox.baseline)
  return { sourceBase: upToDate(copy.dataset), destBase: baseline.dataset, links: copy.links, installationId: baseline.dataset.installation.id }
}

async function forecasts(client, dataset) {
  const active = Object.values(dataset.records.shipkeeperDefinitions).filter((d) => !d.info.retired)
  const found = await eachLimit(active, 6, async (d) => {
    const { due, reasons } = await client.get(`/schedules/${d.info.actualId}/forecast`)
    return [d.id, { date: due.date, dateQuality: due.dateQuality, meterId: due.meterId, usage: due.usage, usageQuality: due.usageQuality, dueNow: due.dueNowAt !== null, missing: reasons.filter((r) => /^missing(Calendar|Usage|Meter)|^latest|^ambiguous/.test(r)) }]
  })
  return Object.fromEntries(found)
}

/** Compares the pulled copy, the vessel now and the reviewed sandbox. Writes to neither server. */
export async function plan(workspace, client) {
  const { client: sandboxClient, sandbox } = await connectSandbox(workspace)
  const base = bases(workspace, sandbox)
  const destination = await readInstallation(client)
  if (destination.id === sandbox.installationId) throw new ToolkitError('That address is the sandbox itself')
  if (base.installationId && base.installationId !== destination.id) {
    throw new ToolkitError('The sandbox holds a copy of a different vessel installation, so it cannot be applied here')
  }
  const source = await readDataset(sandboxClient, { workspace, files: true })
  if (!compatible(source.installation.version, destination.version)) {
    throw new ToolkitError(`The sandbox runs ShipKeeper ${source.installation.version} and the vessel ${destination.version}. Use the same version on both.`)
  }
  await checkPrivate(workspace, source)
  const dest = await readDataset(client)
  const all = journalFor(workspace, destination.id)
  checkNotRestored(workspace, all, dest, sandbox)
  const journal = all.round(sandbox.installationId)
  if (!base.installationId && !isEmpty(dest) && !Object.keys(journal.agreed).length && !journal.unsettled.size) {
    throw new ToolkitError('The vessel already has records. Pull it, rebuild the sandbox and load the copy with: populate --baseline. Then make your changes there.')
  }
  const review = {
    sandbox: { id: sandbox.id, baseline: sandbox.baseline ?? null, installationId: sandbox.installationId, version: source.installation.version, timeZone: source.installation.timeZone },
    destination: { ...destination, address: client.origin },
    source, sourceBase: base.sourceBase, destBase: base.destBase, links: base.links,
    forecasts: await forecasts(sandboxClient, source),
    realReadings: workspace.read('readings.json', { real: [] }).real,
    leftOut: leftOut(workspace, sandbox.installationId)
  }
  return savePlan(workspace, client, review, dest, journal, readDecisions(workspace))
}

/** A document marked as private never leaves the workspace. */
async function checkPrivate(workspace, { records }) {
  const found = (await privateDocuments(workspace))(records)
  if (found.length) {
    throw new ToolkitError(`The sandbox has ${found.length === 1 ? 'a copy of a private document' : `${found.length} copies of private documents`}, so nothing was written to the vessel. Settle this, then make a new plan`, found.map(({ record, twin }) => `${record.values.title}: ${adviceOnPrivate(record, twin)}`))
  }
}

const readDecisions = (workspace) => readJson(workspace.decisionsFile, { format: FORMAT, decisions: {} }).decisions ?? {}

function computeWork(review, dest, journal, decisions) {
  return work({ ...review, dest, journal, decisions, realReading: realReadings(review.realReadings) })
}
/**
 * The reading of a meter that is known to be real: the one setup.json gives, or
 * one that it gave before, if it is silent now.
 */
function realReadings(list) {
  const about = ({ sourceId, id }) => list.filter((r) => r.id === (sourceId ?? id))
  // The same number means something else if the meter measures something else now.
  const of = (record) => about(record).filter((r) => !r.quantity || same(r.quantity, record.values.quantity))
  const plain = (r) => (r ? pick(r, ['physical', 'observedAt']) : null)
  const given = (record) => of(record).find((r) => r.now !== false)
  const isGiven = (record, reading) => of(record).some((r) => same(plain(r), reading))
  const real = (record) => {
    const { reading } = record.values
    if (real.isOtherQuantity(record)) return null
    if (given(record)) return plain(given(record))
    return isGiven(record, reading) ? reading : plain(of(record).findLast((r) => observationOf(record, r)))
  }
  real.isOtherQuantity = (record) => about(record).some((r) => r.now !== false) && !given(record)
  /** Whether the sandbox still holds one that setup.json has replaced since. */
  real.wasCorrected = (record) => Boolean(given(record)) && isGiven(record, record.values.reading)
  return real
}

async function savePlan(workspace, client, review, dest, journal, decisions) {
  const result = computeWork(review, dest, journal, decisions)
  await addReturning(client, result, dest)
  const id = newId()
  const named = namesIn(result.source, dest, review.destBase)
  const conflicts = result.conflicts.map((c) => ({ ...c, shown: inWords(c, named) }))
  const attachments = result.steps.filter((s) => ['upload', 'addNote', 'rewrite'].includes(s.op)).map((s) => ({ name: s.name, ...s.intent.file }))
  const summary = {
    format: FORMAT, id, createdAt: new Date().toISOString(),
    source: review.sandbox, sourceContent: contentOf(review.source),
    destination: review.destination,
    counts: { sandbox: countRecords(review.source), vessel: countRecords(dest) },
    changes: result.changes.map(({ key, type, id, name, add, values, sets, merged, effects = [], record }) => ({ key, type, id, sourceId: record.sourceId ?? id, name, add, merged, values, sets, effects })),
    interrupted: journal.interrupted(),
    leftOut: review.leftOut ?? [],
    underReview: waitingAboard(dest),
    waitingReadings: Object.values(dest.records.shipkeeperMeters).filter((m) => m.info.waiting.length).map((m) => ({ name: m.values.name, readings: m.info.waiting.map((o) => sayReading(m, o)) })),
    steps: result.steps.map(({ key, label, needs }) => ({ key, label, needs })),
    conflicts, held: result.held, kept: result.kept, notes: result.notes, limits: result.limits, satisfied: result.satisfied,
    attachments: { count: attachments.length, bytes: attachments.reduce((n, a) => n + a.length, 0), files: attachments }
  }
  const dir = `plans/${id}`
  workspace.write(`${dir}/review.json`, { ...review, decisions, approved: [...approvals(result.changes)] })
  workspace.write(`${dir}/plan.json`, summary)
  writeText(workspace.path(dir, 'plan.md'), renderPlan(summary, named))
  offerDecisions(workspace, { ...result, conflicts }, named)
  return { ...summary, readings: readingNotes(summary, named), path: workspace.path(dir, 'plan.md'), unresolved: result.conflicts.filter((c) => !c.decision).length }
}

/**
 * A unit that gets back a model it had before gets its old schedules back too,
 * paused if they were. Only the vessel knows which.
 */
async function addReturning(client, { changes, source }, dest) {
  for (const { type, id, values, effects } of changes) {
    const model = type === 'shipkeeperComponents' && dest.records[type][id]?.values.lifecycle.status === 'installed' && values.model?.to
    if (!model || !dest.records.shipkeeperModels[model]) continue
    const { incoming } = await client.ask(`/components/${id}/model/review`, { modelId: model })
    for (const { templateId } of incoming.filter((i) => i.status === 'suspended')) {
      const schedule = inheritedId(id, templateId)
      effects.push({ type: 'shipkeeperDefinitions', id: schedule, action: 'returnPaused', name: nameOf([source, dest], 'shipkeeperDefinitions', schedule) })
    }
  }
}

/** Schedules aboard whose service evidence nobody has decided on yet. */
const waitingAboard = (dest) => Object.values(dest.records.shipkeeperDefinitions).filter((d) => d.info.underReview).map((d) => nameOf(dest, d.type, d.id))

/** Adds open questions to the owner's decisions file, leaving usable answers alone. */
function offerDecisions(workspace, result, named) {
  const open = [
    ...result.conflicts.filter((c) => !c.decision),
    ...result.notes
      .filter((n) => n.kind === 'trialReading' && !n.declined)
      .map((n) => ({ id: n.decisionId, about: n.about, name: n.name, label: 'trial reading', reason: 'Not sent unless you confirm it was really read from the counter.', choices: ['vessel', 'sandbox'], vessel: null, sandbox: n.reading, original: null, shown: inWords({ type: n.type, group: 'reading', recordId: n.id, sandbox: n.reading }, named) }))
  ]
  if (!open.length) return
  const file = readJson(workspace.decisionsFile, { format: FORMAT, decisions: {} })
  file.decisions ??= {}
  for (const c of open) {
    const earlier = file.decisions[c.id]
    file.decisions[c.id] = {
      record: c.name, question: `${c.label}: ${c.reason}`, inWords: c.shown, original: c.original, vessel: c.vessel, sandbox: c.sandbox, choices: c.choices, about: c.about,
      ...(c.badAnswer ? { problem: c.badAnswer } : {}),
      // A mistyped answer stays, so it can be corrected. One for other values is void.
      choose: c.correctable ? earlier.choose : null,
      ...(c.correctable && earlier.value !== undefined ? { value: earlier.value } : {})
    }
  }
  writeJson(workspace.decisionsFile, file)
}

// Apply

export function loadPlan(workspace, id) {
  if (!/^[0-9a-f-]+$/.test(id ?? '')) throw new ToolkitError('Name the plan to use, for example --plan 2026-05-01-1a2b3c4d')
  const review = workspace.read(`plans/${id}/review.json`)
  for (const part of ['source', 'sourceBase', 'destBase']) review[part] = upToDate(review[part])
  return { summary: workspace.read(`plans/${id}/plan.json`), review }
}

/**
 * Carries out an approved plan. Each round compares again with the vessel as it
 * is, so a resumed run writes only what is left. Anything the owner hasn't seen
 * stops it and makes a new plan.
 */
export async function apply(workspace, client, { planId, confirm, partial = false, report }) {
  const { summary, review } = loadPlan(workspace, planId)
  const { destination } = summary
  if (summary.format !== FORMAT) throw new ToolkitError('This plan was made by another version of the toolkit. Make a new plan.')
  if (confirm !== destination.id) {
    throw new ToolkitError(`Nothing was written. To approve this plan for this vessel, add: --confirm ${destination.id}`)
  }
  const installation = await readInstallation(client)
  if (installation.id !== destination.id) throw new ToolkitError('This plan is for a different vessel installation, so nothing was written')
  if (!compatible(review.source.installation.version, installation.version)) throw new ToolkitError('The vessel now runs a different version of ShipKeeper. Make a new plan.')
  const all = journalFor(workspace, destination.id)
  checkTurn(all.started, summary)
  const open = summary.conflicts.filter((c) => !c.decision).length
  if (open && !partial) throw new ToolkitError(`${open} ${open === 1 ? 'conflict is' : 'conflicts are'} not settled. Answer in decisions.json and plan again, or add --partial to apply the rest.`)
  await checkPrivate(workspace, review.source)
  await checkReviewedData(workspace, summary)
  for (const { name, ...file } of summary.attachments.files) await checkFile(workspace, file, name)

  const journal = all.round(summary.source.installationId)
  const approved = new Set(review.approved)
  const asked = new Set(summary.conflicts.map((c) => `${c.id}|${c.about}`))
  const tally = newTally()
  const leftovers = []
  let first = true
  // Rounds that wrote nothing. After one that did, there is less left to do.
  for (let idle = 0, requests = 0; ; ) {
    const dest = await reading(tally, () => readDataset(client))
    if (dest.installation.id !== destination.id) throw told(new ToolkitError('The vessel was replaced by another installation. Stopped.'), tally)
    if (first) checkNotRestored(workspace, all, dest, sandboxRecord(workspace).current)
    const current = computeWork(review, dest, journal, review.decisions)
    const executor = new Executor({ client, journal, workspace, dest, source: current.source, planId, report, tally })
    if (journal.units.size) {
      leftovers.push(...(await reading(tally, () => executor.finishUnits())))
      if (journal.units.size) return { state: 'incomplete', ...tally, failed: leftovers, skipped: [], held: [] }
      first = false
      continue
    }
    const questions = current.conflicts.filter((c) => !c.decision && !c.soft && !asked.has(`${c.id}|${c.about}`))
    if (unseen(current.changes, approved).length || questions.length) return { state: 'replanned', ...tally, plan: await reading(tally, () => replan(workspace, client, review, dest, journal)) }
    if (all.started?.id !== planId) all.start({ id: planId, createdAt: summary.createdAt })
    if (Object.keys(current.links).length) journal.write({ planId, state: 'linked', links: current.links })
    try {
      const before = tally.requests
      const outcome = await executor.run(current.steps)
      // Starting points without an effect are left out of the next comparison.
      if (executor.moot.size && !outcome.failed.length) {
        first = false
        continue
      }
      const now = tally.requests > before || !first ? await readDataset(client) : dest
      journal.agree(agreement(tidied(current.source), now))
      all.saw(allRecords(now))
      settleAnswered(journal, outcome)
      const failed = [...leftovers, ...outcome.failed]
      return { state: failed.length ? 'incomplete' : 'applied', ...tally, failed, skipped: outcome.skipped, held: current.held }
    } catch (error) {
      told(error, tally)
      // What was read until now still helps to recognize an older copy of the vessel.
      try {
        if (tally.requests) all.saw(allRecords(dest))
      } catch {
        // The journal can't be written. The first error already says what went wrong.
      }
      if (!(error instanceof Outdated)) throw error
      report(`${error.message}. Comparing again.`)
      first = false
      idle = tally.requests > requests ? 0 : idle + 1
      requests = tally.requests
      if (idle >= ROUNDS) throw told(new ToolkitError('The vessel keeps changing. Try again when nobody is editing it.', [error.message]), tally)
    }
  }
}
/** However a run ends, it says what it had written by then. */
const told = (error, tally) => Object.assign(error, { written: { ...tally } })
async function reading(tally, read) {
  try {
    return await read()
  } catch (error) {
    throw told(error, tally)
  }
}

/** An older plan would put back values that a later one replaced. */
function checkTurn(started, { id, createdAt }) {
  if (started && started.id !== id && started.createdAt >= createdAt) {
    throw new ToolkitError(`Plan ${started.id} was started after this one was made, so this plan is out of date. Nothing was written. Make a new plan.`)
  }
}

/** Once the vessel was read back, requests that got no answer are no longer in doubt. */
function settleAnswered(journal, { failed, skipped }) {
  const open = [...[...failed, ...skipped].map(({ step }) => step.key), ...journal.units.keys()]
  for (const slot of [...journal.unsettled.keys()]) if (!open.some((key) => slot.startsWith(key))) journal.write({ slot, state: 'settled' })
}

function replan(workspace, client, review, dest, journal) {
  return savePlan(workspace, client, { ...review, approved: undefined }, dest, journal, { ...review.decisions, ...readDecisions(workspace) })
}

/** The owner approved what the sandbox held then. It must still hold the same, and prove it. */
async function checkReviewedData(workspace, summary) {
  const { current } = sandboxRecord(workspace)
  if (!current || current.id !== summary.source.id || (current.baseline ?? null) !== summary.source.baseline) {
    throw new ToolkitError('This plan was made from another sandbox or another copy of the vessel. Nothing was written. Make a new plan.')
  }
  const { client } = await connectSandbox(workspace)
  if (contentOf(await readDataset(client)) !== summary.sourceContent) {
    throw new ToolkitError('The sandbox changed after this plan was made. Run plan again, so you approve what will be sent.')
  }
}

// Verify

/** Reads the vessel back and compares every value, forecast and file with the plan. */
export async function verify(workspace, client, { planId, files = true }) {
  const installation = await readInstallation(client)
  const all = journalFor(workspace, installation.id)
  planId ??= all.started?.id
  if (!planId) throw new ToolkitError('No plan has been applied to this vessel from this workspace')
  const { summary, review } = loadPlan(workspace, planId)
  if (installation.id !== summary.destination.id) throw new ToolkitError('This plan is for a different vessel installation')
  if (all.started && all.started.id !== planId && all.started.createdAt >= summary.createdAt) throw new ToolkitError(`Plan ${all.started.id} has been applied since. Verify that one.`)
  const journal = all.round(summary.source.installationId)
  const dest = await readDataset(client)
  const current = computeWork(review, dest, journal, review.decisions)
  const problems = journal.interrupted().map((i) => `An earlier run stopped partway. ${i}. Run apply again.`)
  for (const c of current.changes) {
    const groups = [...Object.keys(c.values), ...Object.keys(c.sets)]
    problems.push(c.add ? `${LABELS[c.type][0]} ${c.name} is missing` : `${LABELS[c.type][0]} ${c.name} differs in ${groups.join(', ')}`)
  }
  for (const c of current.conflicts.filter((x) => !x.decision)) problems.push(`${c.name}: ${c.label} is not settled`)
  for (const { name, because } of current.held) problems.push(`${name} was held back because of ${because}`)
  for (const name of waitingAboard(dest)) problems.push(`${name} has service evidence waiting for a decision aboard`)
  problems.push(...checkTotals(current.source, dest))
  problems.push(...checkLinksAndUnits(current.source, dest, current), ...changedSince(summary, current, dest, journal))
  const planned = new Set(summary.changes.map((c) => c.key))
  for (const [key, name] of all.missing(revisionIn(dest))) if (!planned.has(key)) problems.push(`${LABELS[key.slice(0, key.indexOf('/'))][0]} ${name ?? key} from an earlier transfer is no longer aboard`)
  if (isRestored(all, dest)) problems.unshift(`${RESTORED} ${PULL_AGAIN}`)

  const { compared, differ, changedAboard } = await compareForecasts(client, review, current, dest)
  problems.push(...differ)

  const lost = uploadsIn(dest).filter((d) => d.info.available === false)
  for (const d of lost) problems.push(`The vessel has lost the file of "${d.values.title}"`)
  let checkedFiles = 0
  if (files) {
    const sent = uploadsIn(current.source).filter((d) => dest.records.shipkeeperDocuments[d.id] && !lost.some((l) => l.id === d.id))
    await eachLimit(sent, 2, async (d) => {
      checkedFiles++
      // A run cut short goes on with the files it had not reached.
      if (all.wasChecked(d.id, d.info.digest)) return
      const got = await client.download(d.id)
      if (got.digest !== d.info.digest || got.length !== d.info.length) problems.push(`The file of "${d.values.title}" does not match`)
      else all.write({ state: 'checked', document: d.id, digest: d.info.digest })
    })
    const notes = Object.values(current.source.records.shipkeeperIncidentNotes).flatMap(({ id }) => dest.records.shipkeeperIncidentNotes[id] ?? [])
    await eachLimit(notes, 2, async (n) => {
      if (all.wasChecked(n.id, n.info.digest)) return
      if (!(await readNote(client, n)).isRight) problems.push(`The text of the note "${nameOf(dest, n.type, n.id)}" does not match`)
      else all.write({ state: 'checked', document: n.id, digest: n.info.digest })
    })
    // The next check reads every file again. Only one that was cut short goes on.
    if (sent.length || notes.length) all.write({ state: 'allChecked' })
  }
  if (all.started?.id === planId && installation.generation !== summary.destination.generation) problems.push(`Automatic generation is now ${installation.generation ? 'on' : 'off'}. It was ${summary.destination.generation ? 'on' : 'off'} when the plan was made.`)
  return {
    plan: planId, ok: problems.length === 0, problems, files: checkedFiles, forecasts: compared, changedAboard, limits: [...new Set([...summary.limits, ...current.limits])],
    generation: installation.generation,
    counts: { sandbox: countRecords(review.source), vessel: countRecords(dest) },
    keptAboard: current.kept.map((k) => `${k.name}: ${k.label}`)
  }
}

/**
 * What this plan wrote that is no longer so. Someone aboard may have meant it,
 * but then the plan's values are not what the vessel holds.
 */
function changedSince({ changes }, current, dest, journal) {
  const unfinished = new Map(current.changes.map((c) => [c.key, c]))
  const elsewhere = new Set([...current.held.map((h) => h.key), ...current.conflicts.filter((c) => !c.decision).map((c) => recordKey(c.type, c.recordId))])
  const named = namesIn(dest, current.source)
  const found = []
  /** A planned value with the IDs that the vessel gave to scheduled work since. */
  const today = (type, group, v) => (v == null || !GROUPS[type][group].ids ? v : GROUPS[type][group].ids(v, (t, i) => current.links[t]?.[i] ?? i))
  for (const change of changes) {
    // Scheduled work gets its ID from the vessel.
    const id = Object.values(current.source.records[change.type]).find((r) => (r.sourceId ?? r.id) === change.sourceId)?.id ?? change.id
    const key = recordKey(change.type, id)
    if (elsewhere.has(key)) continue
    const left = unfinished.get(key)
    const label = `${LABELS[change.type][0]} ${change.name}`
    const record = dest.records[change.type][id]
    if (!record) {
      if (!left) found.push(`${label} is no longer aboard, although this plan ${change.add ? 'added' : 'changed'} it`)
      continue
    }
    for (const [group, planned] of Object.entries(change.values)) {
      const to = today(change.type, group, planned.to)
      const now = record.values[group]
      if (left?.values[group] || left?.sets[group] || (group === 'start' && journal.moot[`${key}/start`]) || now === undefined || to === undefined || has(record, group, to)) continue
      // Evidence that completed an open task took over that task, with its own description.
      if (id !== change.id && change.type === 'shipkeeperTasks' && !SERVICE_GROUPS.includes(group)) continue
      if (GROUPS[change.type][group].set ? !setDifference(to ?? [], now).length : supersedes(change.type, group, to, record)) continue
      found.push(`${label}: ${GROUPS[change.type][group].label} is ${describeValue(change.type, group, now, named, id)} aboard, not ${describeValue(change.type, group, to, named, id)} as planned`)
    }
    for (const [group, items] of Object.entries(change.sets)) {
      if (left?.sets[group]) continue
      const [add, remove] = [items.add, items.remove].map((list) => today(change.type, group, list))
      const now = record.values[group] ?? []
      if (setDifference(add, now).length || setDifference(remove, now).length < remove.length) found.push(`${label}: ${GROUPS[change.type][group].label} changed aboard since`)
    }
  }
  return found
}
/** One reading of a meter, wherever it stands in the meter's history. */
const observationOf = (meter, reading) => meter?.info.observations.find((o) => o.observedAt === reading.observedAt && same(o.physical, reading.physical))
/** The same number can stand for another total, if it was put on another counter. */
function checkTotals(source, dest) {
  return Object.values(source.records.shipkeeperMeters).flatMap((meter) => {
    const { reading, quantity, name } = meter.values
    const [here, aboard] = [source, dest].map((d) => reading && observationOf(d.records.shipkeeperMeters[meter.id], reading))
    if (!here || !aboard) return []
    const [ours, theirs] = [[source, here], [dest, aboard]].map(([d, o]) => totalOf(d.records.shipkeeperMeters[meter.id], o))
    if (same(ours, theirs)) return []
    return [`meter ${name}: the reading of ${say(quantity, reading.physical)} counts as ${say(quantity, theirs)} in total aboard, and as ${say(quantity, ours)} in the sandbox`]
  })
}
/** What a reading counts for now. An adjustment entered later can be from before it, and the server keeps the total it had. */
function totalOf({ info: { periods }, values: { offsets } }, { physical, observedAt, period }) {
  let last = periods.findIndex((p) => p.id === period)
  while (offsets[last + 1]?.kind === 'adjustment' && offsets[last + 1].effectiveAt <= observedAt) last++
  return tidy(physical + (periods[last]?.offset ?? 0))
}
/** A newer reading, or a further counter change, is how a meter is meant to go on. */
const supersedes = (type, group, to, record) =>
  type === 'shipkeeperMeters' && ((group === 'reading' && to && (record.info.observedAt >= to.observedAt || observationOf(record, to))) || (group === 'offsets' && same(to, record.values.offsets.slice(0, to.length))))

/** Links that are fixed once made, which the value comparison leaves out. */
function checkLinksAndUnits(source, dest, { changes, held, conflicts }) {
  const asked = new Set(conflicts.map((c) => c.id))
  const pending = new Set([...changes.map((c) => c.key), ...held.map((h) => h.key)])
  const problems = []
  for (const type of TYPES) {
    for (const record of Object.values(source.records[type])) {
      const other = dest.records[type][record.id]
      if (!other || pending.has(recordKey(type, record.id))) continue
      for (const [field, label] of [['replacesId', 'the unit it replaced'], ['followUpOf', 'the service it follows'], ['definitionId', 'its schedule'], ['modelId', 'its model']]) {
        if (asked.has(`${recordKey(type, record.id)}/link-${field}`)) continue
        if (record.info[field] == null || same(record.info[field], other.info[field])) continue
        // Work handed to a replacement, or kept after a recommendation was removed, has no schedule.
        if (field === 'definitionId' && !source.records.shipkeeperDefinitions[record.info.definitionId]?.info.templateId) continue
        if (field === 'definitionId' && !source.records.shipkeeperTemplates[source.records.shipkeeperDefinitions[record.info.definitionId].info.templateId]) continue
        problems.push(`${nameOf(source, type, record.id)} is not linked to ${label}`)
      }
    }
  }
  return problems
}

async function compareForecasts(client, review, current, dest) {
  const actual = await forecasts(client, dest)
  const back = tidied(translate({ installation: null, records: review.source.records }, current.links))
  dest = tidied(dest)
  const bySource = new Map(Object.values(back.records.shipkeeperDefinitions).map((d) => [d.sourceId, d]))
  const credited = (data, id) => Object.values(data.records.shipkeeperTasks).filter((t) => t.info.definitionId === id && t.values.lifecycle.state === 'completed').map((t) => [t.id, t.values.serviceDate, t.values.reading, t.values.fixedDate]).sort((a, b) => (a[0] < b[0] ? -1 : 1))
  const differ = []
  let compared = 0
  const changedAboard = []
  for (const [sourceId, wanted] of Object.entries(review.forecasts)) {
    const definition = bySource.get(sourceId)
    const other = definition && dest.records.shipkeeperDefinitions[definition.id]
    const got = definition && actual[definition.id]
    if (!other || !got) continue
    const sameInputs = ['meter', 'start', 'recurrence'].every((g) => same(definition.values[g], other.values[g])) && same(credited(back, definition.id), credited(dest, definition.id)) && !definition.info.skipped && !other.info.skipped
    const outstanding = [back, dest].some((data) => Object.values(data.records.shipkeeperTasks).some((t) => t.info.definitionId === definition.id && ['pending', 'returned'].includes(t.values.lifecycle.state)))
    if (!sameInputs || outstanding) {
      changedAboard.push(nameOf(dest, other.type, other.id))
      continue
    }
    compared++
    const expected = { ...wanted, meterId: wanted.meterId && (current.links.shipkeeperMeters?.[wanted.meterId] ?? wanted.meterId) }
    if (!same(expected, got)) differ.push(`${nameOf(dest, other.type, other.id)} is due ${JSON.stringify({ date: got.date, usage: got.usage })} aboard, but ${JSON.stringify({ date: expected.date, usage: expected.usage })} in the sandbox`)
  }
  return { compared, differ, changedAboard }
}
