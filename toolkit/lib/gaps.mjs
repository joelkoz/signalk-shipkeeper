// Finds what is still missing or doubtful in the sandbox and its input. It
// reports and never guesses.
import { existsSync } from 'node:fs'
import { identitiesOf } from './compare.mjs'
import { allRecords, countRecords, nameOf, readDataset, uploadsIn } from './dataset.mjs'
import { validateInput, loadInput } from './input.mjs'
import { LABELS } from './model.mjs'
import { connectSandbox } from './sandbox.mjs'
import { ToolkitError, eachLimit, plural } from './util.mjs'

const REASONS = {
  missingCalendarBaseline: 'No service date or starting date',
  missingUsageBaseline: 'No service reading or starting usage',
  latestServiceHasNoReading: 'The latest service has no usable reading',
  ambiguousServiceOrder: 'An undated service might be the latest',
  missingMeterBinding: 'No meter chosen for its usage interval'
}

export async function findGaps(workspace) {
  const { client, installation } = await connectSandbox(workspace)
  const dataset = await readDataset(client)
  const gaps = []
  const add = (kind, type, id, message) => gaps.push({ kind, type, id, name: id ? nameOf(dataset, type, id) : null, message })
  const all = (type) => Object.values(dataset.records[type])

  for (const c of all('shipkeeperComponents')) {
    if (c.values.lifecycle.status === 'retired') continue
    if (c.values.model === null) add('identification', c.type, c.id, 'No model')
    if (c.values.serialNumber === null) add('identification', c.type, c.id, 'No serial number')
    if (c.values.installedOn === null) add('identification', c.type, c.id, 'No installation date')
  }

  const bySchedule = new Map(all('shipkeeperDefinitions').map((d) => [d.info.actualId, d]))
  const { details } = await client.get('/generation/preview')
  for (const { definitionId, reasons } of details) {
    const schedule = bySchedule.get(definitionId)
    if (!schedule) continue
    for (const reason of reasons) if (REASONS[reason]) add(reason === 'missingMeterBinding' ? 'meter' : 'baseline', schedule.type, schedule.id, REASONS[reason])
  }
  for (const d of bySchedule.values()) if (d.info.underReview) add('conflict', d.type, d.id, 'Service evidence contradicts an outstanding task. Settle it in the webapp.')

  for (const m of all('shipkeeperMeters')) {
    if (m.info.reviewPending) add('conflict', m.type, m.id, 'A lower reading waits for review')
    if (m.info.observedAt !== null) continue
    // The sandbox has no sensors. That says nothing about the vessel.
    if (m.values.source.mode === 'manual') add('meter', m.type, m.id, 'No current reading')
    else add('liveData', m.type, m.id, `No readings here, because the sandbox receives no data. Check ${m.values.source.path} aboard.`)
  }

  for (const t of all('shipkeeperTasks')) {
    if (t.values.lifecycle.state !== 'completed') continue
    if (t.values.serviceDate.quality === 'unknown') add('history', t.type, t.id, 'Unknown service date')
    if (t.values.evidence.length === 0) add('history', t.type, t.id, 'No supporting document')
  }

  // Null is an answer nobody has given yet (D90), and only the owner can give it. One line, because a boat has dozens.
  const unassessed = (type, open) => all(type).filter((r) => open(r) && r.values.severity === null).map((r) => ({ type, id: r.id, name: nameOf(dataset, type, r.id) }))
  const schedules = unassessed('shipkeeperDefinitions', (d) => !d.info.retired && !d.values.paused)
  const tasks = unassessed('shipkeeperTasks', (t) => t.values.lifecycle.state === 'pending')
  if (schedules.length + tasks.length) {
    add('severity', null, null, `${plural(schedules.length, 'active schedule')} and ${plural(tasks.length, 'open task')} have no severity yet. Nothing is wrong with that. Ask the owner how bad it would be to leave each kind of work undone, schedules first. With --json, gaps names them.`)
    gaps.at(-1).records = [...schedules, ...tasks]
  }

  // Records that look alike. A shared name alone is enough to ask.
  const seen = new Map()
  for (const record of allRecords(dataset)) {
    for (const identity of identitiesOf(record, dataset)) {
      const key = `${record.type}|${identity}`
      const other = seen.get(key)
      if (other && other.id !== record.id) add('duplicate', record.type, record.id, `Looks the same as ${LABELS[record.type][0]} ${other.id} (${nameOf(dataset, other.type, other.id)})`)
      else seen.set(key, record)
    }
  }

  const linked = new Set(allRecords(dataset).flatMap((r) => [...(r.values.manuals ?? []), ...(r.values.evidence ?? []), ...(r.values.documents ?? []), ...(r.values.sources ?? []).map((s) => s.documentId)]))
  for (const d of all('shipkeeperDocuments')) if (!linked.has(d.id)) add('document', d.type, d.id, 'Not linked to anything')
  await eachLimit(uploadsIn(dataset), 2, async (d) => {
    try {
      const { digest } = await client.download(d.id)
      if (digest !== d.info.digest) add('file', d.type, d.id, 'The stored file does not match its recorded digest')
    } catch (error) {
      if (!(error instanceof ToolkitError)) throw error
      add('file', d.type, d.id, `The stored file can't be read. ${error.message}`)
    }
  })

  if (existsSync(workspace.inputFile)) {
    const data = loadInput(workspace)
    for (const p of validateInput(data, workspace)) gaps.push({ kind: p.message.includes('file') ? 'file' : 'input', type: null, id: null, name: p.key, message: `${p.field ? `${p.field}: ` : ''}${p.message}` })
    for (const q of data.questions ?? []) gaps.push({ kind: 'question', type: null, id: null, name: q.about ?? q.key, message: q.question })
    const known = new Set((data.meters ?? []).filter((m) => m.currentReading || m.sourceMode !== 'manual').map((m) => m.key))
    for (const o of data.observations ?? []) {
      if (o.meter && !known.has(o.meter)) gaps.push({ kind: 'meter', type: null, id: null, name: o.meter, message: `Last seen on ${o.observedOn}. Ask for the reading now.` })
    }
  }
  return { installation: installation.id, counts: countRecords(dataset), gaps }
}
