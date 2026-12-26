// What went wrong, and how it was worked out (D115, D116).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Incident } from '../../src/domain/types.js'
import { type Agent, startAgent } from './mcp-agent.js'
import { Boat, ann, vessel } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => void (boat = new Boat('2027-03-05T12:00:00Z')))
afterEach(() => {
  boat.services.texts.stop()
  boat.dispose()
  expect(boat.errors).toEqual([])
})
const incident = (more: object = {}) => boat.create('shipkeeperIncidents', { title: 'Pump room flooded', ...more })
const get = (id: string) => boat.services.incidents.get(id)
const edit = (id: string, change: object) => boat.services.put('shipkeeperIncidents', id, { revision: get(id).revision, ...change })
const list = (query: Record<string, string> = {}) => (boat.services.list('shipkeeperIncidents', query) as Incident[]).map((i) => i.title)
const note = (id: string, title: string, content = title, notedOn: string | null = null) => boat.services.incidents.addNote(ann, id, { title, content, notedOn })
const refused = (work: () => unknown): any => {
  try {
    work()
  } catch (error) {
    return error
  }
  throw new Error('was not refused')
}
const count = (table: string) => Number(boat.services.core.db.get(`SELECT count(*) AS n FROM ${table}`)!.n)

describe('an incident', () => {
  it('takes the day in the time zone aboard, and refuses one that is still to come', () => {
    for (const [timeZone, day] of [['America/New_York', '2027-03-02'], ['Europe/Berlin', '2027-03-03'], ['Pacific/Auckland', '2027-03-03']] as const) {
      const away = new Boat('2027-03-05T12:00:00Z', timeZone)
      const id = away.create('shipkeeperIncidents', { title: 'Alarm', startedAt: '2027-03-03T03:30:00Z' })
      expect(away.services.incidents.get(id).startedOn).toBe(day)
      away.services.texts.stop()
      away.dispose()
    }
    const id = incident()
    expect(refused(() => edit(id, { startedOn: '2027-03-06' })).fields).toHaveProperty('startedOn')
    expect(refused(() => edit(id, { startedAt: '2027-03-05T12:06:00Z' })).fields).toHaveProperty('startedAt')
    // The clock of a phone can be a little ahead.
    edit(id, { startedAt: '2027-03-05T12:04:00Z' })
    expect(refused(() => note(id, 'Later', 'Text', '2027-03-06')).fields).toHaveProperty('notedOn')
    const { noteId } = note(id, 'Today', 'Text', '2027-03-05')
    expect(refused(() => boat.services.incidents.changeNote(noteId, { notedOn: '2027-04-01' })).fields).toHaveProperty('notedOn')
  })

  it('is not deleted, and a note is not changed, by someone who has not seen all of it', () => {
    const [id, other] = [incident(), incident({ title: 'Bilge alarm' })]
    const first = note(id, 'What we found')
    expect(first.incidentRevision).toBe(get(id).revision)
    const seen = get(id)
    const unseen = [() => note(id, 'Measured'), () => boat.services.incidents.changeNote(note(other, 'Bilge').noteId, { incidentId: id }), () => boat.services.incidents.changeNote(first.noteId, { title: 'Found' })]
    let before = seen.revision
    for (const change of unseen) {
      change()
      expect(refused(() => boat.services.incidents.remove(id, before)).code).toBe('staleRevision')
      before = get(id).revision
    }
    // An edit can send back the notes as they were read, also an older version of a text, but not change them.
    const now = get(id)
    edit(id, { title: 'Flooded', notes: now.notes.map((n) => ({ ...n, revision: 1, savedAt: null, byteLength: 0 })) })
    for (const notes of [[], null, now.notes.slice(1), now.notes.map((n) => ({ ...n, title: 'Other' })), now.notes.map((n) => ({ ...n, notedOn: '2027-01-01' }))]) {
      expect(refused(() => edit(id, { notes }))).toMatchObject({ code: 'managedField' })
    }
    expect(refused(() => incident({ notes: now.notes })).code).toBe('managedField')
  })

  it('takes a note under an ID that the caller chose, once', () => {
    const [id, other] = [incident(), incident({ title: 'Bilge alarm' })]
    const noteId = randomUUID()
    const add = (incidentId: string, chosen: string) => boat.services.incidents.addNote(ann, incidentId, { id: chosen, title: 'Found', content: 'Water' })
    expect(add(id, noteId)).toMatchObject({ noteId, revision: 1 })
    const before = [get(id), get(other), count('memos')]
    for (const incidentId of [id, other]) expect(refused(() => add(incidentId, noteId)).code).toBe('alreadyExists')
    expect(refused(() => add(id, noteId.toUpperCase())).fields).toHaveProperty('id')
    expect([get(id), get(other), count('memos')]).toEqual(before)
  })

  it('needs only a title, and leaves everything else unknown', () => {
    expect(get(incident())).toMatchObject({ status: 'open', startedOn: null, startedAt: null, summary: null, causeCertainty: 'unknown', cause: null, targets: [], taskIds: [], documentIds: [], notes: [], revision: 1 })
    expect(refused(() => incident({ title: ' ' })).fields).toHaveProperty('title')
    expect(refused(() => incident({ status: 'solved' })).fields).toHaveProperty('status')
    expect(refused(() => incident({ summary: 'x'.repeat(4001) })).fields).toHaveProperty('summary')
  })

  it('keeps the status and the cause independent, and a cause always with how sure anyone is', () => {
    const id = incident()
    edit(id, { status: 'closed' })
    expect(get(id)).toMatchObject({ status: 'closed', causeCertainty: 'unknown' })
    expect(refused(() => edit(id, { cause: 'Shaft seal' })).fields).toHaveProperty('causeCertainty')
    expect(refused(() => edit(id, { causeCertainty: 'suspected' })).fields).toHaveProperty('cause')
    edit(id, { causeCertainty: 'suspected', cause: 'Shaft seal', status: 'watching' })
    edit(id, { causeCertainty: 'confirmed' })
    expect(get(id)).toMatchObject({ status: 'watching', causeCertainty: 'confirmed', cause: 'Shaft seal' })
    expect(refused(() => edit(id, { causeCertainty: 'unknown' })).fields).toHaveProperty('causeCertainty')
    edit(id, { causeCertainty: 'unknown', cause: null, status: 'open' })
    expect(get(id)).toMatchObject({ status: 'open', cause: null })
  })

  it('takes the day from the moment, and never makes up either', () => {
    const id = incident({ startedAt: '2027-03-03T23:30:00-05:00' })
    expect(get(id)).toMatchObject({ startedAt: '2027-03-04T04:30:00.000Z', startedOn: '2027-03-04' })
    expect(refused(() => edit(id, { startedOn: '2027-03-01' })).fields).toHaveProperty('startedOn')
    edit(id, { startedOn: '2027-03-01', startedAt: null })
    expect(get(id)).toMatchObject({ startedAt: null, startedOn: '2027-03-01' })
    edit(id, { startedAt: '2027-03-02T10:00:00Z' })
    expect(get(id).startedOn).toBe('2027-03-02')
    edit(id, { title: 'Renamed' })
    expect(get(id)).toMatchObject({ startedOn: '2027-03-02', title: 'Renamed' })
    for (const startedAt of ['2027-03-02', '2027-03-02T10:00:00', 'now']) expect(refused(() => edit(id, { startedAt })).fields, startedAt).toHaveProperty('startedAt')
  })

  it('names units, systems and places, and keeps a list that an edit leaves out', () => {
    const pump = boat.component('Raw water pump')
    const { locationId, systemIds } = boat.services.catalog.components.get(pump)
    const targets = [{ kind: 'system', id: systemIds[0] }, { kind: 'component', id: pump }, { kind: 'component', id: pump }, { kind: 'location', id: locationId }]
    const id = incident({ targets })
    expect(get(id).targets).toEqual([{ kind: 'component', id: pump }, { kind: 'location', id: locationId }, { kind: 'system', id: systemIds[0] }])
    edit(id, { summary: 'Slowly' })
    expect(get(id).targets).toHaveLength(3)
    expect(refused(() => edit(id, { targets: [{ kind: 'component', id: randomUUID() }] })).code).toBe('missingReference')
    expect(refused(() => boat.services.remove('shipkeeperComponents', pump, 1)).details.references).toEqual({ incidents: 1 })
    expect(refused(() => boat.services.remove('shipkeeperLocations', locationId!, 1)).details.references).toMatchObject({ incidents: 1 })
    edit(id, { targets: [] })
    boat.services.remove('shipkeeperComponents', pump, 1)
  })

  it('stays with a unit that is retired', () => {
    const pump = boat.component('Raw water pump')
    const id = incident({ targets: [{ kind: 'component', id: pump }] })
    boat.services.lifecycle.retire(pump, { expectedRevision: 1, replacement: { displayName: 'New pump', ...(({ locationId, systemIds }) => ({ locationId, systemIds }))(boat.services.catalog.components.get(pump)) } } as never)
    expect(boat.services.catalog.components.get(pump).status).toBe('retired')
    expect(get(id).targets).toEqual([{ kind: 'component', id: pump }])
    expect(list({ componentId: pump })).toEqual(['Pump room flooded'])
    edit(id, { status: 'watching' })
    expect(get(id)).toMatchObject({ status: 'watching', targets: [{ kind: 'component', id: pump }] })
  })
})

describe('tasks and documents', () => {
  it('belong to any number of incidents, in any state, without changing', () => {
    const task = boat.create('shipkeeperTasks', { title: 'Replace the seal', target: vessel })
    const [a, b] = [incident({ title: 'A', taskIds: [task] }), incident({ title: 'B' })]
    boat.services.incidents.linkTask(b, task, true)
    boat.services.incidents.linkTask(b, task, true)
    expect([get(b).taskIds, get(b).revision, boat.task(task).revision]).toEqual([[task], 2, 1])
    expect(list({ taskId: task })).toEqual(['A', 'B'])
    boat.services.tasks.complete(ann, task, 1, { serviceDate: '2027-03-05', dateQuality: 'actual' })
    expect(get(a)).toMatchObject({ status: 'open', taskIds: [task] })
    boat.services.incidents.linkTask(b, task, false)
    expect(get(b).taskIds).toEqual([])
    expect(refused(() => boat.services.incidents.linkTask(b, randomUUID(), true)).status).toBe(404)
  })

  it('lose the link when a mistaken service entry is deleted', () => {
    const entry = boat.past({ dateQuality: 'unknown' })
    const id = incident({ taskIds: [entry] })
    boat.services.tasks.deleteEntry(entry, boat.task(entry).revision)
    expect(get(id)).toMatchObject({ taskIds: [], revision: 2 })
  })

  it('links documents like a task does, and protects them while they are linked', () => {
    const photo = boat.create('shipkeeperDocuments', { title: 'Seal', type: 'photo', locator: 'Phone' })
    const id = incident()
    boat.services.catalog.link('incident', id, photo)
    expect(get(id)).toMatchObject({ documentIds: [photo], revision: 2 })
    expect(refused(() => boat.services.remove('shipkeeperDocuments', photo, 1)).details.references).toEqual({ incidents: 1 })
    edit(id, { documentIds: [] })
    boat.services.remove('shipkeeperDocuments', photo, 1)
  })
})

describe('notes', () => {
  it('are listed by date, and are kept up to date as memos', () => {
    const id = incident()
    note(id, 'Undated')
    const { memoId } = note(id, 'Testing', 'Relay clicks', '2027-03-05')
    note(id, 'What we found', 'Water', '2027-03-03')
    expect(get(id).notes.map((n) => n.title)).toEqual(['What we found', 'Testing', 'Undated'])
    const { revision } = get(id)
    const changed: string[] = []
    boat.services.core.onChanges((changes) => changed.push(...changes.map((c) => `${c.type}/${c.id}`)))
    boat.later()
    expect(boat.services.memos.save(ann, memoId, 1, { edits: [{ oldText: 'clicks', newText: 'is dead' }] })).toEqual({ memoId, revision: 2 })
    expect(get(id).notes[1]).toMatchObject({ revision: 2, savedAt: boat.now, byteLength: 13 })
    // Whoever edits the incident itself is not interrupted by that.
    expect([changed, get(id).revision]).toEqual([[`shipkeeperIncidents/${id}`], revision])
    expect(boat.services.memos.read(memoId).readOnly).toBe(false)
    expect(refused(() => note(id, 'Empty', ' ')).fields).toHaveProperty('content')
    expect(boat.services.catalog.documents.list()).toEqual([])
  })

  it('can be renamed, dated and moved to another incident', () => {
    const [a, b] = [incident(), incident({ title: 'Again' })]
    const { noteId, memoId } = note(a, 'Testing')
    boat.services.incidents.changeNote(noteId, { title: 'Testing the pump', notedOn: '2027-03-04' })
    boat.services.incidents.changeNote(noteId, { incidentId: b })
    expect(get(a).notes).toEqual([])
    expect(get(b).notes).toMatchObject([{ id: noteId, title: 'Testing the pump', notedOn: '2027-03-04', memoId }])
    expect(refused(() => boat.services.incidents.changeNote(noteId, { incidentId: randomUUID() })).fields).toHaveProperty('incidentId')
  })

  it('are deleted with all their versions, alone or with the incident, and tasks and documents stay', () => {
    const task = boat.create('shipkeeperTasks', { title: 'Replace the seal', target: vessel })
    const photo = boat.create('shipkeeperDocuments', { title: 'Seal', type: 'photo', locator: 'Phone' })
    const id = incident({ taskIds: [task], documentIds: [photo] })
    const [first, second] = [note(id, 'One'), note(id, 'Two')]
    boat.services.memos.save(ann, first.memoId, 1, { content: 'Changed' })
    expect(refused(() => boat.services.incidents.removeNote(first.noteId, 1)).code).toBe('staleRevision')
    boat.services.incidents.removeNote(first.noteId, 2)
    expect([count('memos'), count('memo_revisions')]).toEqual([1, 1])
    expect(refused(() => boat.services.remove('shipkeeperIncidents', id, 7)).code).toBe('staleRevision')
    boat.services.remove('shipkeeperIncidents', id, get(id).revision)
    expect(['incidents', 'incident_notes', 'incident_tasks', 'memos', 'memo_revisions', 'document_links'].map(count)).toEqual([0, 0, 0, 0, 0, 0])
    expect(refused(() => boat.services.memos.read(second.memoId)).status).toBe(404)
    expect([boat.task(task).title, boat.services.catalog.documents.get(photo).title]).toEqual(['Replace the seal', 'Seal'])
  })
})

describe('finding incidents', () => {
  it('lists open ones first, then those being watched, the latest first in each', () => {
    incident({ title: 'Old', startedOn: '2026-01-01' })
    incident({ title: 'Closed', status: 'closed', startedOn: '2027-03-01' })
    incident({ title: 'Undated' })
    incident({ title: 'Watched', status: 'watching', startedOn: '2027-02-01' })
    incident({ title: 'Morning', startedAt: '2027-03-01T08:00:00Z' })
    incident({ title: 'Evening', startedAt: '2027-03-01T20:00:00Z' })
    expect(list()).toEqual(['Evening', 'Morning', 'Old', 'Undated', 'Watched', 'Closed'])
    expect(list({ status: 'watching' })).toEqual(['Watched'])
  })

  it('narrows them by unit, with or without its parts, by system and by place', () => {
    const engine = boat.component('Engine')
    const pump = boat.component('Pump', { parentComponentId: engine })
    const { locationId, systemIds } = boat.services.catalog.components.get(engine)
    const beneath = boat.create('shipkeeperSystems', { name: 'Cooling', parentSystemId: systemIds[0] })
    incident({ title: 'On the pump', targets: [{ kind: 'component', id: pump }] })
    incident({ title: 'On cooling', targets: [{ kind: 'system', id: beneath }] })
    incident({ title: 'On the boat' })
    expect(list({ componentId: engine })).toEqual([])
    expect(list({ assemblyId: engine })).toEqual(['On the pump'])
    expect(list({ systemId: systemIds[0]! })).toEqual(['On cooling', 'On the pump'])
    expect(list({ locationId: locationId! })).toEqual(['On the pump'])
  })

  it('finds them by what their notes say, and says where', async () => {
    const id = incident({ causeCertainty: 'suspected', cause: 'Shaft seal' })
    const { memoId } = note(id, 'Testing', `${'Nothing here. '.repeat(800)}\n\nThe float switch sticks.`)
    note(id, 'What we found', 'Salt on the hose')
    expect([list({ search: 'float' }), list({ search: 'seal salt' }), list({ search: 'diesel' })]).toEqual([['Pump room flooded'], ['Pump room flooded'], []])
    const search = async (words: string) => ((await boat.services.texts.contents(), (await import('../../src/service/lookup.js')).searchEverything(boat.services, words)) as Promise<any>)
    expect((await search('float')).incidents).toMatchObject({ total: 1, items: [{ id, status: 'open', cause: 'Shaft seal', notes: 2, foundIn: [{ field: 'content', note: 'Testing', memoId, part: 2, text: expect.stringContaining('float switch') }] }] })
    expect((await search('float salt')).incidents.items[0].foundIn.map((f: any) => [f.note, f.part])).toEqual([['Testing', 2], ['What we found', 1]])
    expect((await search('seal')).incidents.items[0].foundIn).toBeUndefined()
    // By what is involved too, which the row shows.
    edit(id, { targets: [{ kind: 'component', id: boat.component('Raw water pump') }], cause: `${'The seal is worn. '.repeat(100)}End` })
    const [row] = (await search('raw water pump')).incidents.items
    expect(row).toMatchObject({ id, involved: ['Raw water pump'] })
    expect(row.foundIn).toBeUndefined()
    expect(list({ search: 'raw water' })).toEqual(['Pump room flooded'])
    // Enough of a long cause to recognize it.
    expect(row.cause).toMatch(/^The seal is worn\. .* …$/)
    expect(row.cause.length).toBeLessThan(210)
  })
})

describe('over MCP (D116)', () => {
  let agent: Agent
  beforeEach(async () => void (agent = await startAgent(() => boat.services)))
  afterEach(async () => {
    expect(agent.errors).toEqual([])
    await agent.close()
  })

  it('takes an incident from the first symptom to the cause', async () => {
    const pump = boat.component('Raw water pump')
    const id = randomUUID()
    await agent.call('put_incident', { id, record: { title: 'Pump trips', startedAt: '2027-03-03T14:05:00Z', targets: [{ kind: 'component', id: pump }] } })
    const { memoId } = await agent.call('add_incident_note', { requestId: randomUUID(), incidentId: id, title: 'Testing', notedOn: '2027-03-03', content: '- 14:20 breaker cold, 13.1 V' })
    await agent.call('edit_memo', { requestId: randomUUID(), memoId, expectedRevision: 1, edits: [{ oldText: '13.1 V', newText: '13.1 V\n- 15:00 bearing 82 °C' }] })
    const { revision } = await agent.call('get_incident', { id })
    await agent.call('put_incident', { id, record: { revision, causeCertainty: 'suspected', cause: 'Worn bearing' } })
    expect(await agent.call('get_incident', { id })).toMatchObject({ causeCertainty: 'suspected', notes: [{ title: 'Testing', revision: 2 }] })
    expect((await agent.call('read_incident_notes', { incidentId: id })).notes).toMatchObject([{ title: 'Testing', memoId, revision: 2, byAgent: true, content: '- 14:20 breaker cold, 13.1 V\n- 15:00 bearing 82 °C' }])
    expect((await agent.call('read_memo', { memoId, revision: 1 })).content).toBe('- 14:20 breaker cold, 13.1 V')
    expect((await agent.call('list_memo_revisions', { memoId })).items.every((v: any) => v.byAgent)).toBe(true)
    expect((await agent.call('get_equipment_overview', { componentId: pump })).incidents).toMatchObject({ total: 1, items: [{ title: 'Pump trips', involved: ['Raw water pump'] }] })
    expect((await agent.call('get_dashboard')).incidents).toMatchObject({ total: 1, items: [{ title: 'Pump trips', cause: 'Worn bearing' }] })
    expect((await agent.call('list_incidents', { assemblyId: pump })).items).toHaveLength(1)
    await agent.call('put_incident', { id, record: { revision: revision + 1, status: 'closed' } })
    expect((await agent.call('get_dashboard')).incidents.total).toBe(0)
  })

  it('D120: gives all notes at once, whole and in order, and a long one in parts', async () => {
    const id = incident()
    const long = Array.from({ length: 6000 }, (_, i) => `Line ${i} °C\r\n`).join('')
    // Ten notes, of which the seventh is longer than an answer.
    const texts = Array.from({ length: 10 }, (_, i) => (i === 6 ? long : `Note ${i}\n${'Measured 82 °C. '.repeat(400)}`))
    const added = texts.map((content, i) => note(id, `Note ${i}`, content, `2027-02-${10 + i}`))
    const read = (args: object = {}) => agent.call('read_incident_notes', { incidentId: id, ...args })

    const found: string[] = []
    const said: string[] = []
    for (let args: object | undefined = {}; args; ) {
      const answer = await read(args)
      expect(answer).toMatchObject({ incidentId: id, title: 'Pump room flooded', total: 10 })
      expect(answer.notes.reduce((sum: number, n: any) => sum + n.content.length, 0)).toBeLessThanOrEqual(40_000)
      for (const n of answer.notes) {
        const i = added.findIndex((a) => a.memoId === n.memoId)
        expect(n).toMatchObject({ id: added[i]!.noteId, title: `Note ${i}`, notedOn: `2027-02-${10 + i}`, revision: 1, byAgent: false })
        expect(Boolean(n.parts), n.title).toBe(i === 6)
        found[i] = (found[i] ?? '') + n.content
      }
      said.push(answer.shown)
      args = answer.next
    }
    expect(found).toEqual(texts)
    expect(said).toEqual([
      'Notes 1 to 6 of 10. There is more: ask again with what is in next.',
      expect.stringMatching(/^Note 7 of 10, parts 1 to 6 of \d+\. There is more: /),
      expect.stringMatching(/^Note 7 of 10, parts 7 to 12 of \d+\. There is more: /),
      expect.stringMatching(/^Notes 7 to 10 of 10, the first of them from part 13 of \d+\. This is the end\.$/)
    ])

    // One of them, from the part that a search named.
    const search = (await agent.call('search_everything', { search: 'line 5999' })).incidents.items[0]
    const [{ memoId, part }] = search.foundIn
    const one = await read({ memoId, part, limit: 1 })
    expect(one.notes).toHaveLength(1)
    expect(one.notes[0].content).toContain('Line 5999 ')
    expect(one).toMatchObject({ shown: expect.stringMatching(/^Note 7 of 10, part \d+ of \d+\. There is more/), next: { memoId: added[7]!.memoId, part: 1 } })
    expect((await read({ memoId: added[9]!.memoId })).shown).toBe('Note 10 of 10. This is the end.')
    // REST has no need to cut anything.
    const { readIncidentNotes } = await import('../../src/service/reading.js')
    expect(readIncidentNotes(boat.services, ann, id)).toMatchObject({ shown: 'All 10 notes.', notes: texts.map((content) => ({ content })) })
  })

  it('D120: does not go on in a note that changed meanwhile', async () => {
    const id = incident()
    const { memoId } = note(id, 'Testing', Array.from({ length: 5000 }, (_, i) => `Line ${i}\n`).join(''))
    const read = (args: object) => agent.call('read_incident_notes', { incidentId: id, ...args })
    const { next, notes } = await read({})
    expect(next).toEqual({ memoId, part: 7, revision: 1 })
    await agent.call('edit_memo', { requestId: randomUUID(), memoId, expectedRevision: notes[0].revision, edits: [{ oldText: 'Line 1\n', newText: '' }] })
    expect(await agent.refusal('read_incident_notes', { incidentId: id, ...next })).toMatchObject({ code: 'staleRevision', message: expect.stringContaining('from its first part'), details: { currentRevision: 2 } })
    expect((await read({})).next).toEqual({ memoId, part: 7, revision: 2 })
    expect((await agent.refusal('read_incident_notes', { incidentId: id, revision: 1 })).fields).toHaveProperty('revision')
  })

  it('D120: leaves room for what comes with each of many short notes', async () => {
    const id = incident()
    for (let i = 0; i < 200; i++) note(id, `Note ${i}`, 'Dry')
    const answer = await agent.call('read_incident_notes', { incidentId: id })
    expect(JSON.stringify(answer).length).toBeLessThan(42_000)
    expect(answer.next).toEqual({ memoId: get(id).notes[answer.notes.length]!.memoId, part: 1 })
    expect((await agent.call('read_incident_notes', { incidentId: id, ...answer.next })).shown).toMatch(/ to 200 of 200\. This is the end\.$/)
  })

  it('D120: says so when there are no notes, or not the one that was asked for', async () => {
    const [id, other] = [incident(), incident({ title: 'Bilge alarm' })]
    const read = { incidentId: id }
    expect(await agent.call('read_incident_notes', read)).toMatchObject({ total: 0, shown: 'This incident has no notes.', notes: [] })
    const { memoId } = note(other, 'Bilge')
    expect((await agent.refusal('read_incident_notes', { ...read, memoId })).fields).toHaveProperty('memoId')
    expect((await agent.refusal('read_incident_notes', { ...read, part: 2 })).fields).toHaveProperty('part')
    expect((await agent.refusal('read_incident_notes', { incidentId: other, memoId, part: 2 })).fields).toEqual({ part: 'This note has 1 part' })
    expect((await agent.refusal('read_incident_notes', { incidentId: randomUUID() })).code).toBe('notFound')
    expect(await agent.call('read_incident_notes', { incidentId: other })).toMatchObject({ shown: 'All 1 note.' })
  })

  it('shows them to an account that may only read, which can change nothing', async () => {
    const id = incident()
    const { memoId } = note(id, 'Testing')
    const reader = await startAgent(() => boat.services, { write: false })
    expect((await reader.call('get_incident', { id })).notes).toHaveLength(1)
    expect((await reader.call('read_incident_notes', { incidentId: id })).notes[0].content).toBe('Testing')
    for (const [tool, args] of [
      ['put_incident', { id, record: { revision: 2, title: 'x' } }],
      ['add_incident_note', { requestId: randomUUID(), incidentId: id, title: 'x', content: 'x' }],
      ['edit_memo', { requestId: randomUUID(), memoId, expectedRevision: 1, content: 'x' }]
    ] as const) await expect(reader.call(tool, args), tool).rejects.toThrow()
    expect(get(id)).toMatchObject({ revision: 2, title: 'Pump room flooded', notes: [{ revision: 1 }] })
    await reader.close()
  })
})

describe('its latest activity (D126)', () => {
  const activity = (id: string) => get(id).lastActivity
  const task = (id: string, more: object = {}) => {
    const taskId = boat.create('shipkeeperTasks', { title: 'Fit a new seal', target: vessel, ...more })
    boat.services.incidents.linkTask(id, taskId, true)
    return taskId
  }

  it('is the start at first, and unknown if nothing has a date', () => {
    expect(activity(incident())).toBeNull()
    expect(activity(incident({ startedOn: '2027-03-01' }))).toEqual({ kind: 'started', on: '2027-03-01', at: null })
    expect(activity(incident({ startedAt: '2027-03-04T10:00:00Z' }))).toEqual({ kind: 'started', on: '2027-03-04', at: '2027-03-04T10:00:00.000Z' })
    // Logged only now, about something long ago.
    expect(activity(incident({ startedOn: '2026-08-01', status: 'closed' }))).toEqual({ kind: 'started', on: '2026-08-01', at: null })
  })

  it('is a note on the day it is about, and its text when that changes', () => {
    const id = incident({ startedOn: '2027-02-01' })
    note(id, 'Undated')
    expect(activity(id)).toMatchObject({ kind: 'started' })
    note(id, 'From the old log', 'Text', '2027-02-20')
    expect(activity(id)).toEqual({ kind: 'note', on: '2027-02-20', at: null })
    const { memoId, noteId } = note(id, 'Today', 'Text', '2027-03-05')
    expect(activity(id)).toEqual({ kind: 'note', on: '2027-03-05', at: '2027-03-05T12:00:00.000Z' })
    boat.at('2027-03-06T12:00:00Z')
    boat.services.incidents.changeNote(noteId, { notedOn: '2027-03-06' })
    expect(activity(id)).toEqual({ kind: 'note', on: '2027-03-06', at: null })
    boat.at('2027-03-07T09:00:00Z')
    boat.services.memos.save(ann, memoId, 1, { content: 'More' })
    expect(activity(id)).toEqual({ kind: 'note', on: '2027-03-07', at: '2027-03-07T09:00:00.000Z' })
  })

  it.each([['America/New_York', '2027-03-04'], ['Pacific/Auckland', '2027-03-05']])('goes by the calendar aboard, in %s', (timeZone, day) => {
    const away = new Boat('2027-03-05T03:00:00Z', timeZone)
    const id = away.create('shipkeeperIncidents', { title: 'Alarm', startedOn: '2027-03-01' })
    away.services.incidents.addNote(ann, id, { title: 'Found', content: 'Text', notedOn: day })
    expect(away.services.incidents.get(id).lastActivity).toEqual({ kind: 'note', on: day, at: '2027-03-05T03:00:00.000Z' })
    away.at('2027-03-05T03:01:00Z')
    away.services.put('shipkeeperIncidents', id, { revision: 2, status: 'closed' })
    expect(away.services.incidents.get(id).lastActivity).toEqual({ kind: 'status', on: day, at: '2027-03-05T03:01:00.000Z' })
    away.services.texts.stop()
    away.dispose()
  })

  it('is a change of the status, and of nothing else about it', () => {
    const id = incident({ startedOn: '2027-02-01' })
    edit(id, { summary: 'Water in the bilge', causeCertainty: 'suspected', cause: 'Shaft seal' })
    edit(id, { status: 'open' })
    expect(activity(id)).toMatchObject({ kind: 'started' })
    edit(id, { status: 'watching' })
    boat.at('2027-03-06T08:00:00Z')
    edit(id, { title: 'Flooded' })
    expect(activity(id)).toEqual({ kind: 'status', on: '2027-03-05', at: '2027-03-05T12:00:00.000Z' })
    // What is sent back as it was read is not taken for a change.
    edit(id, { lastActivity: null, status: 'closed' })
    expect(activity(id)).toEqual({ kind: 'status', on: '2027-03-06', at: '2027-03-06T08:00:00.000Z' })
  })

  it('is linked work on the day it was done, and says so when that is taken back', () => {
    const id = incident({ startedOn: '2027-02-01' })
    const taskId = task(id)
    expect(activity(id)).toMatchObject({ kind: 'started' })
    const revision = () => boat.services.tasks.get(taskId).revision
    const heard: unknown[] = []
    boat.services.core.onChanges((changes) => heard.push(...changes.filter((c) => c.type === 'shipkeeperIncidents').map((c) => (c.value as Incident).lastActivity?.kind)))
    const before = get(id).revision
    boat.services.tasks.complete(ann, taskId, revision(), { serviceDate: '2027-03-05', dateQuality: 'actual' })
    expect(activity(id)).toEqual({ kind: 'task', on: '2027-03-05', at: '2027-03-05T12:00:00.000Z' })
    boat.services.tasks.undo(taskId, revision())
    expect(activity(id)).toMatchObject({ kind: 'started' })
    boat.services.tasks.complete(ann, taskId, revision(), { serviceDate: '2027-02-10', dateQuality: 'actual' })
    expect(activity(id)).toEqual({ kind: 'task', on: '2027-02-10', at: null })
    // Corrected to another day, it no longer has the moment it was entered at.
    boat.at('2027-03-08T12:00:00Z')
    boat.services.tasks.correct(ann, taskId, revision(), { serviceDate: '2027-03-07' })
    expect(activity(id)).toEqual({ kind: 'task', on: '2027-03-07', at: null })
    expect(heard).toEqual(['task', 'started', 'task', 'task'])
    // The incident itself was not edited.
    expect(get(id).revision).toBe(before)
  })
})
