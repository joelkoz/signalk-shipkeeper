// What went wrong, and how it was worked out (D115). An incident says where it
// stands and what we think caused it. Its notes are memos that are kept up to
// date, and what is to be done about it are ordinary tasks.
import { isDeepStrictEqual } from 'node:util'
import { dateAt } from '../domain/dates.js'
import {
  CERTAINTIES,
  type Certainty,
  INCIDENT_STATUSES,
  type Incident,
  type IncidentActivity,
  type IncidentNote,
  type IncidentStatus,
  type TaskTarget
} from '../domain/types.js'
import type { Row } from '../storage/database.js'
import { Collection, idList, optionalDate, optionalInstant, optionalText, requireReference, requireUuid, requiredText } from './catalog-collection.js'
import type { Caller, Core, ResourceType } from './core.js'
import { conflict, invalid, notFound } from './errors.js'
import type { Memos } from './memos.js'
import { CLOCK_SKEW_MS } from './meters.js'

const TARGETS = {
  component: ['component_id', 'shipkeeperComponents'],
  system: ['system_id', 'shipkeeperSystems'],
  location: ['location_id', 'shipkeeperLocations']
} as const satisfies Record<string, [string, ResourceType]>
/** An incident without one is about the vessel as a whole. */
export type IncidentTarget = Exclude<TaskTarget, { kind: 'vessel' }>
const MAX_CHARACTERS = 4_000

const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
/** One of these, or the first for a new record that does not say. */
const choice =
  (choices: readonly string[]) =>
  (value: unknown, field: string) => {
    if (value === null) return choices[0]!
    if (typeof value !== 'string' || !choices.includes(value)) throw invalid(field, `${field} must be ${choices.join(', ')}`)
    return value
  }
const shortText = (value: unknown, field: string) => {
  const given = optionalText(value, field) as string | null
  if (given && given.length > MAX_CHARACTERS) throw invalid(field, `At most ${MAX_CHARACTERS} characters. Longer texts belong in a note`)
  return given
}
function targetList(value: unknown, field: string): IncidentTarget[] {
  if (value === null) return []
  if (!Array.isArray(value)) throw invalid(field, `${field} must be a list`)
  const unique = new Map<string, IncidentTarget>()
  for (const { kind, id } of value as IncidentTarget[]) {
    if (!Object.hasOwn(TARGETS, kind) || typeof id !== 'string') throw invalid(field, 'Each needs the kind component, system or location, and its ID. Leave the list empty for the vessel as a whole')
    unique.set(`${kind}/${id}`, { kind, id })
  }
  return [...unique.values()].sort((a, b) => a.kind.localeCompare(b.kind) || (a.id < b.id ? -1 : 1))
}

export class Incidents {
  readonly #records: Collection<Incident>

  constructor(
    private readonly core: Core,
    private readonly memos: Memos
  ) {
    this.#records = new Collection<Incident>(core, {
      type: 'shipkeeperIncidents',
      select: 'SELECT * FROM incidents r',
      // Those that need someone first, and the latest first in each.
      order: `CASE r.status WHEN 'open' THEN 0 WHEN 'watching' THEN 1 ELSE 2 END, r.started_on IS NULL, r.started_on DESC, r.started_at IS NULL, r.started_at DESC, r.title COLLATE NOCASE, r.id`,
      toRecord: (row) => this.#toRecord(row),
      fields: {
        title: { column: 'title', parse: requiredText },
        status: { column: 'status', parse: choice(INCIDENT_STATUSES) },
        startedOn: { column: 'started_on', parse: optionalDate },
        startedAt: { column: 'started_at', parse: optionalInstant },
        summary: { column: 'summary', parse: shortText },
        causeCertainty: { column: 'cause_certainty', parse: choice(CERTAINTIES) },
        cause: { column: 'cause', parse: shortText },
        targets: { column: null, parse: targetList },
        taskIds: { column: null, parse: (value, field) => (value === null ? [] : idList(value, field)) },
        documentIds: { column: null, parse: (value, field) => (value === null ? [] : idList(value, field)) }
      },
      managed: {},
      // Their texts change without an edit of the incident. `put` refuses any other change to them.
      derived: () => ['notes', 'lastActivity'],
      check: (next, before) => this.#check(next, before),
      saved: (next, before) => this.#saved(next, before)
    })
    core.registerReader('shipkeeperIncidents', (id) => this.#records.find(id))
  }

  list = () => this.#records.list()
  get = (id: string) => this.#records.get(id)
  put(id: string, input: unknown) {
    this.#checkNotes(this.#records.find(id), (input as Partial<Incident> | null)?.notes)
    return this.#records.put(id, input)
  }

  /**
   * Deletes the incident with its notes and all their versions. Tasks and documents stay. A note
   * that is added, moved or renamed changes the revision, so one that nobody saw is never deleted.
   */
  remove(id: string, expectedRevision: number) {
    this.core.write(() => {
      this.core.expect('shipkeeperIncidents', id, expectedRevision)
      const { notes } = this.get(id)
      this.core.db.run('DELETE FROM incidents WHERE id = ?', id)
      for (const { memoId } of notes) this.memos.remove(memoId)
      this.core.touch('shipkeeperIncidents', id)
    })
  }

  // Notes

  /** The caller can choose the ID, so that a retry, and a copy on another server, are the same note. */
  addNote(caller: Caller, incidentId: string, { id: noteId = this.core.newId(), title, notedOn = null, content }: { id?: string; title: string; notedOn?: string | null; content: string }) {
    return this.core.write(() => {
      this.core.row('shipkeeperIncidents', incidentId)
      requireUuid(noteId)
      if (this.core.db.get('SELECT 1 AS found FROM incident_notes WHERE id = ?', noteId)) {
        throw conflict('alreadyExists', 'A note with this ID already exists. To change it, use changeIncidentNote, and editMemo for its text.', { noteId })
      }
      const memoId = this.memos.create(caller, content, true)
      this.core.db.run(
        'INSERT INTO incident_notes (id, incident_id, title, noted_on, memo_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        noteId,
        incidentId,
        requiredText(title, 'title') as string,
        this.#past(optionalDate(notedOn, 'notedOn') as string | null, 'notedOn'),
        memoId,
        this.core.instant()
      )
      return { noteId, memoId, revision: 1, incidentRevision: this.core.bump('shipkeeperIncidents', incidentId).revision }
    })
  }

  /** Changes what a note is called, its date, or the incident it belongs to. Its text is a memo. */
  changeNote(noteId: string, { title, notedOn, incidentId }: { title?: string; notedOn?: string | null; incidentId?: string }) {
    return this.core.write(() => {
      const note = this.#note(noteId)
      const next = {
        title: title === undefined ? note.title : requiredText(title, 'title'),
        notedOn: notedOn === undefined ? note.noted_on : this.#past(optionalDate(notedOn, 'notedOn') as string | null, 'notedOn'),
        incidentId: incidentId ?? String(note.incident_id)
      }
      requireReference(this.core, 'shipkeeperIncidents', next.incidentId, 'incidentId')
      this.core.db.run('UPDATE incident_notes SET title = ?, noted_on = ?, incident_id = ? WHERE id = ?', next.title as string, next.notedOn as string | null, next.incidentId, noteId)
      for (const id of new Set([String(note.incident_id), next.incidentId])) this.core.bump('shipkeeperIncidents', id)
      return { noteId, incidentId: next.incidentId }
    })
  }

  /** Deletes a note with all its versions. `expectedRevision` is that of its text, so that nobody deletes what they have not seen. */
  removeNote(noteId: string, expectedRevision: number) {
    this.core.write(() => {
      const { memo_id: memoId, incident_id: incidentId } = this.#note(noteId)
      const [latest] = this.memos.revisions(String(memoId))
      if (latest!.revision !== expectedRevision) {
        throw conflict('staleRevision', 'This note changed since it was read. Read it again before you delete it.', { noteId, expectedRevision, currentRevision: latest!.revision })
      }
      this.core.db.run('DELETE FROM incident_notes WHERE id = ?', noteId)
      this.memos.remove(String(memoId))
      this.core.bump('shipkeeperIncidents', String(incidentId))
    })
  }

  /** Links a task in any state, or takes the link away. Nothing happens if that is how it is already. */
  linkTask(incidentId: string, taskId: string, linked: boolean) {
    this.core.write(() => {
      this.core.row('shipkeeperIncidents', incidentId)
      if (linked) this.core.row('shipkeeperTasks', taskId)
      const changed = linked
        ? this.core.db.run('INSERT INTO incident_tasks (incident_id, task_id) VALUES (?, ?) ON CONFLICT DO NOTHING', incidentId, taskId)
        : this.core.db.run('DELETE FROM incident_tasks WHERE incident_id = ? AND task_id = ?', incidentId, taskId)
      if (changed) this.core.bump('shipkeeperIncidents', incidentId)
    })
  }

  /** An incident that is sent back can hold its notes as they were read, which may be older versions of their texts. */
  #checkNotes(before: Incident | null, given: unknown) {
    if (given === undefined) return
    const shown = (notes: unknown) => (Array.isArray(notes) ? notes.map((n) => JSON.stringify([n?.id, n?.title, n?.notedOn, n?.memoId])).sort() : notes)
    if (!isDeepStrictEqual(shown(given), shown(before?.notes ?? []))) {
      throw invalid('notes', 'Notes cannot be changed here. Use addIncidentNote and changeIncidentNote, and editMemo for the text', 'managedField')
    }
  }

  /** It tells what happened, so it can't be later than today aboard. */
  #past(day: string | null, field: string) {
    if (day !== null && day > this.core.vesselDate()) throw invalid(field, 'Cannot be in the future')
    return day
  }

  #note(noteId: string): Row {
    const row = this.core.db.get('SELECT * FROM incident_notes WHERE id = ?', noteId)
    if (!row) throw notFound('note', noteId)
    return row
  }

  #toRecord(row: Row): Incident {
    const { db } = this.core
    const id = String(row.id)
    const incident = {
      id,
      revision: Number(row.revision),
      title: String(row.title),
      status: row.status as IncidentStatus,
      startedOn: text(row.started_on),
      startedAt: text(row.started_at),
      summary: text(row.summary),
      causeCertainty: row.cause_certainty as Certainty,
      cause: text(row.cause),
      targets: targetList(
        db.all('SELECT * FROM incident_targets WHERE incident_id = ?', id).map((t) =>
          t.component_id !== null ? { kind: 'component', id: t.component_id } : t.system_id !== null ? { kind: 'system', id: t.system_id } : { kind: 'location', id: t.location_id }
        ),
        'targets'
      ),
      taskIds: this.#ids('SELECT task_id AS id FROM incident_tasks WHERE incident_id = ? ORDER BY 1', id),
      documentIds: this.#ids('SELECT document_id AS id FROM document_links WHERE incident_id = ? ORDER BY 1', id),
      notes: db
        .all(
          `SELECT n.*, m.number, m.saved_at, m.byte_length FROM incident_notes n JOIN memo_revisions m
             ON m.memo_id = n.memo_id AND m.number = (SELECT max(number) FROM memo_revisions WHERE memo_id = n.memo_id)
           WHERE n.incident_id = ? ORDER BY n.noted_on IS NULL, n.noted_on, n.created_at, n.rowid`,
          id
        )
        .map(
          (n): IncidentNote => ({
            id: String(n.id),
            title: String(n.title),
            notedOn: text(n.noted_on),
            memoId: String(n.memo_id),
            revision: Number(n.number),
            savedAt: text(n.saved_at),
            byteLength: Number(n.byte_length)
          })
        )
    }
    return { ...incident, lastActivity: this.#lastActivity(incident, text(row.status_changed_at)) }
  }

  /**
   * What was last done about it (D126). As in the history, work and notes count on the day they
   * are about, so a log that is entered all at once keeps its order. A changed text and a changed
   * status count when they were saved.
   */
  #lastActivity({ id, startedOn, startedAt, notes }: Pick<Incident, 'id' | 'startedOn' | 'startedAt' | 'notes'>, statusAt: string | null): IncidentActivity | null {
    // Asked for once, because finding it out takes longer than all the rest.
    const timeZone = this.core.clock.timeZone()
    const day = (instant: string) => dateAt(instant, timeZone)
    /** The moment is known only if it was entered on the day it is about, which can have been corrected since. */
    const dated = (kind: IncidentActivity['kind'], on: string | null, savedAt: string | null): IncidentActivity[] =>
      on === null ? [] : [{ kind, on, at: savedAt !== null && day(savedAt) === on ? savedAt : null }]
    const now = (kind: IncidentActivity['kind'], at: string | null): IncidentActivity[] => (at === null ? [] : [{ kind, on: day(at), at }])
    const all: IncidentActivity[] = [
      ...(startedOn === null ? [] : [{ kind: 'started' as const, on: startedOn, at: startedAt }]),
      ...now('status', statusAt),
      ...notes.flatMap((n) => (n.revision > 1 ? now('note', n.savedAt) : dated('note', n.notedOn, n.savedAt))),
      ...this.core.db
        .all('SELECT c.service_date, c.recorded_at FROM incident_tasks i JOIN completions c ON c.task_id = i.task_id WHERE i.incident_id = ?', id)
        .flatMap((c) => dated('task', text(c.service_date), text(c.recorded_at)))
    ]
    const key = ({ on, at }: IncidentActivity) => `${on} ${at ?? ''}`
    return all.reduce<IncidentActivity | null>((latest, a) => (latest === null || key(a) >= key(latest) ? a : latest), null)
  }
  #ids = (sql: string, id: string) => this.core.db.all<{ id: string }>(sql, id).map((r) => r.id)

  #check(next: Incident, before: Incident | null) {
    if (next.startedAt !== null && next.startedAt !== before?.startedAt && Date.parse(next.startedAt) > this.core.clock.now().getTime() + CLOCK_SKEW_MS) {
      throw invalid('startedAt', 'Cannot be in the future')
    }
    if (next.startedAt === null && next.startedOn !== before?.startedOn) this.#past(next.startedOn, 'startedOn')
    if (next.startedAt !== null) {
      const day = dateAt(next.startedAt, this.core.clock.timeZone())
      const moved = next.startedAt !== (before?.startedAt ?? null)
      // The day aboard can have been another one if the boat was in another time zone then, so one that nobody changes stays.
      if (moved && next.startedOn === (before?.startedOn ?? null)) next.startedOn = day
      else if (next.startedOn !== day && (moved || next.startedOn !== before!.startedOn)) {
        throw invalid('startedOn', `startedAt is on ${day} aboard. Send startedAt as null if only the date is known`)
      }
    }
    if (next.causeCertainty === 'unknown' && next.cause !== null) throw invalid('causeCertainty', 'Say whether this cause is suspected or confirmed')
    if (next.causeCertainty !== 'unknown' && next.cause === null) throw invalid('cause', `A ${next.causeCertainty} cause needs some text`)
    for (const { kind, id } of next.targets) requireReference(this.core, TARGETS[kind][1], id, 'targets')
    for (const id of next.taskIds) requireReference(this.core, 'shipkeeperTasks', id, 'taskIds')
    for (const id of next.documentIds) requireReference(this.core, 'shipkeeperDocuments', id, 'documentIds')
  }

  #saved({ id, status, targets, taskIds, documentIds }: Incident, before: Incident | null) {
    const { db } = this.core
    if (before && before.status !== status) db.run('UPDATE incidents SET status_changed_at = ? WHERE id = ?', this.core.instant(), id)
    for (const table of ['incident_targets', 'incident_tasks', 'document_links']) db.run(`DELETE FROM ${table} WHERE incident_id = ?`, id)
    for (const target of targets) db.run(`INSERT INTO incident_targets (incident_id, ${TARGETS[target.kind][0]}) VALUES (?, ?)`, id, target.id)
    for (const taskId of taskIds) db.run('INSERT INTO incident_tasks (incident_id, task_id) VALUES (?, ?)', id, taskId)
    for (const documentId of documentIds) db.run('INSERT INTO document_links (incident_id, document_id) VALUES (?, ?)', id, documentId)
  }
}
