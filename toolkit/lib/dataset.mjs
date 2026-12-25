// Reads a whole installation through the API and proves the copy is complete,
// so that nothing missing from it can be mistaken for a deletion.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { Uncertain } from './client.mjs'
import { LABELS, TYPES, inheritedId, inheritedParts, mapRecord, parseRecord, references, targetType } from './model.mjs'
import { ToolkitError, digestFile, eachLimit, fingerprint, writeText } from './util.mjs'

/** How many requests to have open at once. A vessel's server may be a small computer. */
const PARALLEL = 6
const OBSERVATION_LIMIT = 1000
const ATTEMPTS = 6

export const emptyDataset = () => ({ installation: null, records: Object.fromEntries(TYPES.map((t) => [t, {}])) })
/** One that an older toolkit saved says nothing about the kinds of records that came since. */
export const upToDate = (dataset) => ({ ...dataset, records: { ...emptyDataset().records, ...dataset.records } })
export const allRecords = (dataset) => TYPES.flatMap((type) => Object.values(dataset.records[type]))
export const countRecords = (dataset) => Object.fromEntries(TYPES.map((t) => [t, Object.keys(dataset.records[t]).length]))
export const isEmpty = (dataset) => allRecords(dataset).length === 0

export async function readInstallation(client) {
  const { version, running } = await client.get('/status')
  const { settings } = await client.get('/generation')
  if (!running || !settings?.installationId) throw new ToolkitError(`ShipKeeper is not running on ${client.name}`)
  return {
    id: settings.installationId,
    version,
    generation: settings.enabled,
    timeZone: settings.serverTimeZone,
    vesselDate: settings.vesselDate
  }
}

async function withDetails(client, type, record) {
  const extras = {}
  if (type === 'shipkeeperModels') extras.links = await client.get(`/links/model/${record.id}`)
  if (type === 'shipkeeperTemplates') extras.links = await client.get(`/links/template/${record.id}`)
  if (type === 'shipkeeperMeters') {
    ;[extras.offsets, extras.observations] = await Promise.all([
      client.get(`/meters/${record.id}/offsets`),
      client.get(`/meters/${record.id}/readings`, { limit: OBSERVATION_LIMIT })
    ])
  }
  if (type === 'shipkeeperIncidentNotes') {
    const { incidentId, position, memoId } = record
    const [latest] = await client.get(`/memos/${memoId}/revisions`)
    Object.assign(extras, { incidentId, position, digest: latest.contentDigest, length: latest.byteLength })
    record = { ...record, revision: latest.revision }
  }
  const parsed = parseRecord(type, record, extras)
  if (type === 'shipkeeperDefinitions' && parsed.info.templateId !== null) {
    parsed.id = inheritedId(parsed.info.target.id, parsed.info.templateId)
  }
  return parsed
}

/** Reads one record as it is now. A schedule is found by its own server's ID. */
export async function readRecord(client, type, id, definitions = new Map()) {
  const record = type === 'shipkeeperIncidentNotes' ? notesOf(await client.list('shipkeeperIncidents'))[id] : await client.read(type, id)
  if (!record) return null
  const parsed = await withDetails(client, type, record)
  return type === 'shipkeeperTasks' ? nameSchedule(parsed, definitions) : parsed
}
/** The notes of all incidents by their ID, with what the server says only through the incident. */
const notesOf = (incidents) =>
  Object.fromEntries(Object.values(incidents).flatMap(({ id: incidentId, notes }) => {
    if (!Array.isArray(notes)) throw new ToolkitError(`The server left notes out of incident ${incidentId}, so its answer is incomplete`)
    return notes.map((n, position) => [n.id, { ...n, incidentId, position }])
  }))
const nameSchedule = (task, definitions) =>
  mapRecord(task, (type, id) => (type === 'shipkeeperDefinitions' ? (definitions.get(id) ?? id) : id))
/** Each server's own schedule IDs, with the names used here. */
export const scheduleNames = (dataset) =>
  new Map(Object.values(dataset.records.shipkeeperDefinitions).map((d) => [d.info.actualId, d.id]))

export async function readSchedulesOf(client, componentId) {
  const found = await client.list('shipkeeperDefinitions', { componentId })
  return Promise.all(Object.values(found).map((d) => withDetails(client, 'shipkeeperDefinitions', d)))
}

async function readOnce(client) {
  const dataset = { ...emptyDataset(), installation: await readInstallation(client) }
  const lists = await eachLimit(TYPES, PARALLEL, (type) => (type === 'shipkeeperIncidentNotes' ? null : client.list(type)))
  lists[TYPES.indexOf('shipkeeperIncidentNotes')] = notesOf(lists[TYPES.indexOf('shipkeeperIncidents')])
  for (const [index, type] of TYPES.entries()) {
    const parsed = await eachLimit(Object.entries(lists[index]), PARALLEL, async ([id, record]) => {
      if (record?.id !== id) throw new ToolkitError(`${client.name} returned an unreadable ${LABELS[type][0]} ${id}`)
      return withDetails(client, type, record)
    })
    for (const record of parsed) dataset.records[type][record.id] = record
  }
  const names = scheduleNames(dataset)
  for (const [id, task] of Object.entries(dataset.records.shipkeeperTasks)) dataset.records.shipkeeperTasks[id] = nameSchedule(task, names)
  dataset.historyTotal = (await client.get('/history', { pageSize: 1 })).total
  return dataset
}

/** What must hold still while reading. Live samples never do. */
function stableForm(dataset) {
  const records = allRecords(dataset).map(({ type, id, revision, values, info }) => {
    const { observations, waiting, physical, observedAt, ...rest } = info
    return { type, id, revision, values, info: rest, readings: observations && [...observations, ...waiting].filter((o) => o.source === 'manual') }
  })
  return fingerprint({ installation: dataset.installation.id, records, historyTotal: dataset.historyTotal })
}
/** Identifies the records of a dataset, whatever their revisions. */
export const contentOf = (dataset) =>
  fingerprint(allRecords(dataset).map(({ type, id, values, info }) => ({ type, id, values, links: references({ type, id, values, info }), digest: info.digest })))

/** Finds references to records the server did not return, and lists that disagree. */
export function findGapsInCopy(dataset) {
  const problems = []
  const label = (r) => `${LABELS[r.type][0]} ${r.id}`
  for (const record of allRecords(dataset)) {
    for (const [type, id] of references(record)) {
      if (dataset.records[type][id]) continue
      // A removed recommendation is hidden, but the schedules it supplied remain.
      if (type === 'shipkeeperTemplates' && record.type === 'shipkeeperDefinitions' && record.info.retired) continue
      problems.push(`${label(record)} refers to ${LABELS[type][0]} ${id}, which was not returned`)
    }
  }
  const completed = Object.values(dataset.records.shipkeeperTasks).filter((t) => t.values.lifecycle.state === 'completed').length
  if (completed !== dataset.historyTotal) {
    problems.push(`The history reports ${dataset.historyTotal} services, but ${completed} were returned`)
  }
  return problems
}

/**
 * Reads until two passes in a row agree, with any files fetched in between. The
 * result is then a state that really existed.
 */
export async function readDataset(client, { workspace, files = false } = {}) {
  let installation = null
  let form = null
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const dataset = await readOnce(client)
    const next = stableForm(dataset)
    if (next === form) {
      const problems = findGapsInCopy(dataset)
      if (problems.length) {
        throw new ToolkitError(`${client.name} returned an incomplete set of records, so nothing can be concluded from it`, problems)
      }
      return { ...dataset, changedWhileReading: attempt > 1 }
    }
    if (installation && installation !== dataset.installation.id) throw new ToolkitError(`${client.name} was replaced while it was being read`)
    installation = dataset.installation.id
    form = next
    if (files) await fetchFiles(client, dataset, workspace)
  }
  throw new ToolkitError(`${client.name} kept changing while it was being read. Try again when nobody is editing it.`)
}

/** Every document whose content is on the server, as a file or as a text that can be edited. */
export const uploadsIn = (dataset) => Object.values(dataset.records.shipkeeperDocuments).filter((d) => d.info.sourceKind !== 'external')

/** The text of a note, and whether it is the one that its digest says. */
export async function readNote(client, { info }) {
  const { content } = await client.get(`/memos/${info.memoId}`)
  return { content, isRight: createHash('sha256').update(content).digest('hex') === info.digest }
}
const notesIn = (dataset) => Object.values(dataset.records.shipkeeperIncidentNotes)

/** Copies every uploaded file and the text of every note into the workspace, checking each against its digest. */
export async function fetchFiles(client, dataset, workspace) {
  mkdirSync(workspace.path('files'), { recursive: true, mode: 0o700 })
  const lost = uploadsIn(dataset).filter((d) => d.info.available === false && !existsSync(workspace.file(d.info.digest)))
  if (lost.length) {
    throw new ToolkitError(`${lost.length === 1 ? 'The file of a document is' : `The files of ${lost.length} documents are`} missing on ${client.name}, so a copy would be incomplete`, [
      ...lost.map((d) => d.values.title), 'Put the uploads folder of ShipKeeper back from a backup, or delete these documents there. Then run the same command again.'
    ])
  }
  const wanted = new Map(uploadsIn(dataset).map((d) => [d.info.digest, d]))
  await eachLimit([...wanted.values()], 2, async (document) => {
    const { digest, length } = document.info
    const kept = workspace.file(digest)
    if (existsSync(kept) && (await digestFile(kept)).digest === digest) return
    const partial = `${kept}.${randomUUID()}.part`
    try {
      const got = await client.download(document.actualId ?? document.id, partial)
      if (got.digest !== digest || got.length !== length) {
        throw new ToolkitError(`The file of document "${document.values.title}" does not match its recorded digest`)
      }
      renameSync(partial, kept)
    } catch (error) {
      if (error instanceof Uncertain) throw error
      throw new ToolkitError(`Could not copy the file of document "${document.values.title}". ${error.message}`)
    } finally {
      rmSync(partial, { force: true })
    }
  })
  const notes = new Map(notesIn(dataset).map((n) => [n.info.digest, n]))
  await eachLimit([...notes.values()], PARALLEL, async (note) => {
    const kept = workspace.file(note.info.digest)
    if (existsSync(kept) && (await digestFile(kept)).digest === note.info.digest) return
    const { content, isRight } = await readNote(client, note)
    // Somebody saved a new version meanwhile. The next pass reads that one.
    if (isRight) writeText(kept, content)
  })
}

/** Rewrites a dataset into another server's identifiers. `links` holds the ones that differ. */
export function translate(dataset, links) {
  const map = (type, id) => {
    const parts = type === 'shipkeeperDefinitions' && inheritedParts(id)
    if (parts) return inheritedId(map('shipkeeperComponents', parts.componentId), map('shipkeeperTemplates', parts.templateId))
    return links[type]?.[id] ?? id
  }
  const result = { ...dataset, records: Object.fromEntries(TYPES.map((t) => [t, {}])) }
  for (const record of allRecords(dataset)) {
    const moved = { ...mapRecord(record, map), sourceId: record.sourceId ?? record.id }
    if (result.records[record.type][moved.id]) throw new ToolkitError(`Two ${LABELS[record.type][1]} are matched to the same one: ${moved.id}`)
    result.records[record.type][moved.id] = moved
  }
  return result
}
export function invert(links) {
  return Object.fromEntries(Object.entries(links).map(([type, ids]) => [type, Object.fromEntries(Object.entries(ids).map(([a, b]) => [b, a]))]))
}

/** A short name for a record, with enough context to tell twins apart. Looks in each dataset in turn. */
export function nameOf(datasets, type, id) {
  const all = Array.isArray(datasets) ? datasets : [datasets]
  const find = (t, i) => all.map((d) => d.records[t]?.[i]).find(Boolean)
  const record = find(type, id)
  if (!record) return id
  const { values: v, info } = record
  if (type === 'shipkeeperModels') return [v.manufacturer, v.modelNumber, v.variant].filter(Boolean).join(' ')
  if (type === 'shipkeeperDefinitions') return `${scheduleTitle(all, record)} (${targetName(all, info.target)})`
  if (type === 'shipkeeperTasks') {
    const definition = info.definitionId && find('shipkeeperDefinitions', info.definitionId)
    const title = v.title ?? (definition ? scheduleTitle(all, definition) : 'Untitled')
    const date = v.serviceDate?.date
    return `${title} (${targetName(all, v.target ?? definition?.info.target)}${date ? `, ${date}` : ''})`
  }
  if (type === 'shipkeeperIncidentNotes') return `${v.title} (${v.incident ? nameOf(all, 'shipkeeperIncidents', v.incident) : 'an incident'}${v.notedOn ? `, ${v.notedOn}` : ''})`
  return v.name ?? v.title ?? id
}
function scheduleTitle(all, definition) {
  const template = all.map((d) => d.records.shipkeeperTemplates[definition.info.templateId]).find(Boolean)
  return definition.values.title ?? template?.values.title ?? definition.info.title ?? 'Schedule'
}
export function targetName(datasets, target) {
  if (!target) return 'no target'
  return target.kind === 'vessel' ? 'the vessel' : nameOf(datasets, targetType(target.kind), target.id)
}
