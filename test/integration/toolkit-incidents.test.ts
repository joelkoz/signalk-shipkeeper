// Incidents and their notes on the way from setup.json to a boat and back
// (D115). The commands run against light servers, and once as a user runs them.
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanUpBoats, done, newBoat, open, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'
import { Api, Workspace, surprises } from './toolkit-helpers.js'
import { type Harness, startHarness } from './toolkit-in-process.js'

const TABLE = '# Volts\r\n\r\n| Time | Volts |\r\n|---|---|\r\n| 09:10 | 11.8 |\r\n\r\nGröße 5\r\n'
const base = () => ({
  format: 1,
  systems: [{ key: 'cooling', name: 'Cooling' }],
  locations: [{ key: 'pump-room', name: 'Pump Room' }],
  documents: [{ key: 'photo', title: 'Photo of the pump', type: 'photo', locator: 'Phone' }],
  components: ['pump', 'hose'].map((key) => ({ key, name: key, location: 'pump-room', systems: ['cooling'] })),
  services: [{ key: 'seal', title: 'Replace the seal', target: { kind: 'component', key: 'pump' }, serviceDate: '2026-05-04', dateQuality: 'actual' }],
  tasks: [{ key: 'look', title: 'Look at the hose', target: { kind: 'component', key: 'hose' } }],
  incidents: [
    {
      key: 'flood', title: 'Pump room flooded', status: 'watching', startedAt: '2026-05-01T14:05:00+02:00', summary: 'Water up to the pump.', cause: 'The seal of the pump leaked.', causeCertainty: 'suspected',
      involved: ['pump', 'cooling', 'pump-room'], tasks: ['look', 'seal'], documents: ['photo'], source: [{ document: 'photo', section: 'page 1' }],
      notes: [
        { key: 'found', title: 'What we found', notedOn: '2026-05-01', text: 'Water, and more water.\n' },
        { key: 'volts', title: 'Volts', notedOn: '2026-05-01', file: 'volts.md' },
        { key: 'after', title: 'After', notedOn: '2026-05-01', text: 'Dry.' },
        { key: 'before', title: 'The week before', notedOn: '2026-04-24', text: 'Nothing to see.' },
        { key: 'rest', title: 'Loose ends', text: 'Where does the hose go?' }
      ]
    },
    { key: 'alarm', title: 'False alarm', startedOn: '2026-06-02', notes: [{ key: 'found', title: 'What we found', notedOn: '2026-06-02', text: 'A spider.' }] }
  ] as any[]
})
const titles = (incident: any) => incident.notes.map((n: any) => n.title)

describe('incidents', () => {
  let h: Harness
  let s: Awaited<ReturnType<Harness['begin']>>
  let boat: Api
  let input: ReturnType<typeof base>
  beforeAll(async () => void (h = await startHarness()))
  afterAll(() => h?.close())
  beforeEach(async () => {
    s = await h.begin()
    h.boats.sandbox.disturb(null)
    h.boats.vessel.clear()
    h.boats.vessel.disturb(null)
    boat = new Api(h.boats.vessel.origin)
    input = base()
    writeFileSync(join(s.home, 'volts.md'), TABLE)
  })
  const keys = () => JSON.parse(readFileSync(join(s.home, '.shipkeeper/keys.json'), 'utf8')).keys
  const id = (key: string): string => keys()[key].id
  const client = () => new h.toolkit.Client(h.boats.vessel.origin)
  const plan = () => h.toolkit.plan(s.workspace, client())
  const decide = (answers: Record<string, string>) => {
    const file = join(s.home, 'decisions.json')
    const all = JSON.parse(readFileSync(file, 'utf8'))
    for (const [key, choose] of Object.entries(answers)) all.decisions[key].choose = choose
    writeFileSync(file, JSON.stringify(all))
  }
  /** Says why records of an earlier transfer are gone. */
  const decideMissing = (choose: string, asked: any) => {
    expect(asked.message).toContain('no longer aboard')
    decide({ 'vessel/missing': choose })
  }
  /** Sends everything, and checks that nothing else changed aboard. */
  const send = async () => {
    const before = await boat.everything()
    const p = await plan()
    expect(p.conflicts.filter((c: any) => !c.decision)).toEqual([])
    const result = await h.toolkit.apply(s.workspace, client(), { planId: p.id, confirm: p.destination.id, report() {} })
    expect([result.state, result.failed, result.held]).toEqual(['applied', [], []])
    expect(surprises(before, await boat.everything(), JSON.parse(readFileSync(join(s.home, `.shipkeeper/plans/${p.id}/plan.json`), 'utf8')))).toEqual([])
    const checked = await h.toolkit.verify(s.workspace, client(), {})
    expect(checked.problems).toEqual([])
    return { ...result, plan: p }
  }
  const populated = async () => {
    const result = await s.populate(input)
    expect([result.failed, result.held, result.conflicts]).toEqual([[], [], []])
    return result
  }
  const textOf = async (api: Api, key: string) => (await api.everything()).records.IncidentNotes![id(key)]?.text
  const write = async (api: Api, key: string, content: string) => {
    const note = Object.values(await api.list('Incidents')).flatMap((i) => i.notes).find((n) => n.id === id(key))
    await api.call('editMemo', { memoId: note.memoId, expectedRevision: note.revision, content })
  }
  /** A new round: what the boat has now, in an empty sandbox. */
  const nextRound = async () => {
    await h.toolkit.pull(s.workspace, client())
    await s.rebuild()
    const seeded = await h.toolkit.seed(s.workspace, h.toolkit.latestBaseline(s.workspace), () => {})
    expect([seeded.failed, seeded.skipped, seeded.differences]).toEqual([[], [], []])
  }

  it('load once, with every byte of their notes, and go to a boat as they are', async () => {
    expect(h.toolkit.validateInput(input, s.workspace)).toEqual([])
    await populated()
    const flood = await s.api.get('Incidents', id('flood'))
    expect(flood).toMatchObject({
      title: 'Pump room flooded', status: 'watching', startedAt: '2026-05-01T12:05:00.000Z', summary: 'Water up to the pump.', cause: 'The seal of the pump leaked.', causeCertainty: 'suspected',
      targets: [{ kind: 'component', id: id('pump') }, { kind: 'location', id: id('pump-room') }, { kind: 'system', id: id('cooling') }], taskIds: [id('look'), id('seal')].sort(), documentIds: [id('photo')]
    })
    // By date, and those of one day in the order of the list.
    expect(titles(flood)).toEqual(['The week before', 'What we found', 'Volts', 'After', 'Loose ends'])
    expect(await textOf(s.api, 'flood/volts')).toBe(TABLE)
    expect(await s.api.get('Incidents', id('alarm'))).toMatchObject({ status: 'open', startedOn: '2026-06-02', startedAt: null, causeCertainty: 'unknown', targets: [], notes: [{ id: id('alarm/found') }] })
    expect(await populated()).toMatchObject({ requests: 0, limits: [] })
    // Neither the source nor a key is sent.
    expect(JSON.stringify(await s.api.everything())).not.toMatch(/page 1|flood\/volts/)

    await send()
    expect(await boat.meaning()).toEqual(await s.api.meaning())
    expect(titles(await boat.get('Incidents', id('flood')))).toEqual(titles(flood))
    expect(await plan()).toMatchObject({ steps: [], conflicts: [] })
  })

  it('keep what is left out, clear what is null, and say how a cause and a time belong together', async () => {
    await populated()
    const [flood] = input.incidents
    for (const field of ['status', 'startedAt', 'summary', 'cause', 'causeCertainty', 'involved', 'tasks', 'documents', 'notes']) delete flood[field]
    const before = await s.api.everything()
    expect(await populated()).toMatchObject({ requests: 0 })
    expect(await s.api.everything()).toEqual(before)
    Object.assign(flood, { startedOn: '2026-05-02', summary: null, cause: null, involved: ['hose'], tasks: [], notes: [{ key: 'found', title: 'What we saw', notedOn: null, text: 'Rain.' }] })
    await populated()
    const now = await s.api.get('Incidents', id('flood'))
    expect(now).toMatchObject({ status: 'watching', startedOn: '2026-05-02', startedAt: null, summary: null, cause: null, causeCertainty: 'unknown', targets: [{ kind: 'component', id: id('hose') }], taskIds: [], documentIds: [id('photo')] })
    expect(now.notes).toHaveLength(5)
    expect(now.notes.find((n: any) => n.id === id('flood/found'))).toMatchObject({ title: 'What we saw', notedOn: null, revision: 2 })
    expect(await populated()).toMatchObject({ requests: 0 })
  })

  it('keep an edit made in the webapp, and ask when both sides changed a text', async () => {
    await populated()
    await send()
    await write(s.api, 'flood/found', 'Salt water.')
    await s.api.edit('Incidents', id('flood'), { status: 'closed' })
    const kept = await s.populate(input)
    expect(kept.requests).toBe(0)
    expect(kept.conflicts.map((c: any) => [c.key, c.group, c.kind]).sort()).toEqual([['flood', 'status', 'kept'], ['flood/found', 'text', 'kept']])
    // Changed on both sides: neither populate nor a plan picks one.
    input.incidents[0].notes[0].text = 'Fresh water.'
    const asked = await s.populate(input)
    expect(asked.conflicts.find((c: any) => c.key === 'flood/found')).toMatchObject({ group: 'text', kind: 'values' })
    expect(await textOf(s.api, 'flood/found')).toBe('Salt water.')

    await send()
    expect(await textOf(boat, 'flood/found')).toBe('Salt water.')
    await write(boat, 'flood/found', 'From the boat.')
    expect(await plan()).toMatchObject({ steps: [], conflicts: [] })
    await write(s.api, 'flood/found', 'From the sandbox.')
    await write(s.api, 'flood/after', 'Still dry.')
    const question = `shipkeeperIncidentNotes/${id('flood/found')}/text`
    const p = await plan()
    expect(p.conflicts.map((c: any) => [c.id, c.choices])).toEqual([[question, ['vessel', 'sandbox']]])
    decide({ [question]: 'sandbox' })
    await send()
    expect([await textOf(boat, 'flood/found'), await textOf(boat, 'flood/after')]).toEqual(['From the sandbox.', 'Still dry.'])
    const { notes } = await boat.get('Incidents', id('flood'))
    expect(notes.find((n: any) => n.id === id('flood/found')).revision).toBe(4)
  })

  it('are never entered twice, whichever request loses its answer', async () => {
    await populated()
    const notes = 6
    for (const when of ['before', 'after'] as const) {
      for (let at = 1; at <= notes; at++) {
        const n = 7 + 2 + at
        h.boats.vessel.clear()
        const p = await plan()
        h.boats.vessel.disturb({ at: n, when, then: () => h.boats.vessel.dropReads(1) })
        const run = () => h.toolkit.apply(s.workspace, client(), { planId: p.id, confirm: p.destination.id, report() {} })
        process.env.SHIPKEEPER_RECONNECT_SECONDS = '0'
        await expect(run()).rejects.toThrow()
        expect(h.boats.vessel.writes.at(-1)).toMatch(/\/notes$/)
        h.boats.vessel.dropReads(0)
        delete process.env.SHIPKEEPER_RECONNECT_SECONDS
        expect(await run()).toMatchObject({ state: 'applied', failed: [] })
        expect((await h.toolkit.verify(s.workspace, client(), {})).problems).toEqual([])
        expect(await boat.meaning()).toEqual(await s.api.meaning())
        expect(titles(await boat.get('Incidents', id('flood')))).toEqual(['The week before', 'What we found', 'Volts', 'After', 'Loose ends'])
      }
    }
  })

  it('wait for a task, a unit or a note before them that is not settled', async () => {
    // The boat has a task like one of these, so the owner has to say whether it is the same.
    await boat.create('Systems', { name: 'Other' })
    await populated()
    await h.toolkit.pull(s.workspace, client())
    await s.rebuild()
    await h.toolkit.seed(s.workspace, h.toolkit.latestBaseline(s.workspace), () => {})
    await populated()
    await send()
    const incident = await boat.create('Incidents', { title: 'Pump stopped', startedOn: '2026-07-01' })
    const here = await s.api.create('Incidents', { title: 'Pump stopped', startedOn: '2026-07-01' })
    for (const title of ['First', 'Second']) await s.api.call('addIncidentNote', { incidentId: here, title, content: title, notedOn: '2026-07-02' })
    await boat.call('addIncidentNote', { incidentId: incident, title: 'First', content: 'Another first', notedOn: '2026-07-02' })
    const p = await plan()
    expect(p.conflicts.map((c: any) => c.id)).toEqual([`shipkeeperIncidents/${here}/match`])
    expect(p.held.map((x: any) => x.name)).toEqual(['First (Pump stopped, 2026-07-02)', 'Second (Pump stopped, 2026-07-02)'])
    decide({ [`shipkeeperIncidents/${here}/match`]: 'match' })
    const second = await plan()
    const [ask] = second.conflicts.filter((c: any) => !c.decision)
    expect(ask).toMatchObject({ type: 'shipkeeperIncidentNotes', group: 'match', choices: ['match', 'add'] })
    // The second would come before the first otherwise.
    expect(second.held.map((x: any) => x.name)).toEqual(['Second (Pump stopped, 2026-07-02)'])
    decide({ [ask.id]: 'add' })
    await send()
    expect(titles(await boat.get('Incidents', incident))).toEqual(['First', 'First', 'Second'])
  })

  it('come back from a boat, where the crew went on with them', async () => {
    await populated()
    await send()
    await write(boat, 'flood/volts', 'New table')
    await boat.edit('Incidents', id('flood'), { status: 'closed' })
    const { noteId } = await boat.call('addIncidentNote', { incidentId: id('flood'), title: 'Closed', content: 'The seal holds.', notedOn: '2026-05-20' })
    await nextRound()
    expect(await s.api.meaning()).toEqual(await boat.meaning())
    expect(titles(await s.api.get('Incidents', id('flood')))).toEqual(titles(await boat.get('Incidents', id('flood'))))
    // setup.json is older than that, so what changed aboard is kept and named.
    const result = await s.populate(input)
    expect(result.requests).toBe(0)
    expect(result.conflicts.map((c: any) => [c.key, c.group, c.kind]).sort()).toEqual([['flood', 'status', 'kept'], ['flood/volts', 'text', 'kept']])
    // With its ID, a note of the crew can be changed from the file. It has a key from then on.
    input.incidents[0].status = 'closed'
    writeFileSync(join(s.home, 'volts.md'), 'New table')
    const note = { key: 'closed', id: noteId, title: 'Closed', notedOn: '2026-05-21', text: 'My own words.' }
    input.incidents[0].notes.push(note)
    // Another text would take the place of theirs, so it is a question until the file has the present one.
    const asked = await s.populate(input)
    expect([asked.requests, asked.conflicts.map((c: any) => [c.key, c.group])]).toEqual([0, [['flood/closed', 'text']]])
    expect(asked.conflicts[0].reason).toContain('was kept')
    expect(await textOf(s.api, 'flood/closed')).toBe('The seal holds.')
    note.text = 'The seal holds.'
    expect((await populated()).requests).toBe(1)
    note.text = 'The seal holds. Checked again.'
    expect((await populated()).requests).toBe(1)
    expect((await send()).requests).toBe(2)
    expect(await textOf(boat, 'flood/closed')).toBe('The seal holds. Checked again.')
  })

  it('can lose a note, or move it, without any of it coming back', async () => {
    await populated()
    await send()
    const [found, volts] = [id('flood/found'), id('flood/volts')]
    await s.api.call('changeIncidentNote', { noteId: volts, incidentId: id('alarm') })
    await s.api.call('removeIncidentNote', { noteId: found, expectedRevision: 1 })
    const { conflicts, requests } = await s.populate(input)
    expect([requests, conflicts.map((c: any) => [c.key, c.group, c.label]).sort()]).toEqual([0, [['flood/found', null, 'removed'], ['flood/volts', 'incident', 'incident']]])
    expect(conflicts.find((c: any) => c.key === 'flood/volts').reason).toContain(volts)
    // The move goes to the boat. A deletion never does.
    await send()
    expect(titles(await boat.get('Incidents', id('alarm')))).toEqual(['Volts', 'What we found'])
    expect(titles(await boat.get('Incidents', id('flood')))).toContain('What we found')
    // Moved in the file too, with its ID, it is the same note.
    const [note] = input.incidents[0].notes.splice(1, 1)
    input.incidents[0].notes.shift()
    input.incidents[1].notes.push({ ...note, id: volts })
    expect(await populated()).toMatchObject({ requests: 0 })
    // Without it, it looks like a second one, which is not entered.
    delete input.incidents[1].notes[1].id
    input.incidents[1].notes[1].key = 'volts-again'
    const again = await s.populate(input)
    expect([again.requests, again.conflicts.map((c: any) => [c.key, c.group])]).toEqual([0, [['alarm/volts-again', 'match']]])
    expect(again.conflicts[0].reason).toContain(volts)

    // An incident that is gone is named once, and not once more for each note.
    const { revision } = await s.api.get('Incidents', id('flood'))
    await s.api.call('removeRecord', { type: 'incidents', id: id('flood'), expectedRevision: revision })
    input.incidents[1].notes.pop()
    expect((await s.populate(input)).conflicts.map((c: any) => [c.key, c.label])).toEqual([['flood', 'removed']])
    const p = await plan()
    expect([p.steps, p.notes.map((n: any) => n.name)]).toEqual([[], ['Pump room flooded']])
  })

  it('go without the link to a task that is not sent, or to something that the crew deleted', async () => {
    const definitionId = await s.api.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Check', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await s.api.call('setScheduleBaseline', { definitionId, expectedRevision: 1, choice: 'dueNow' })
    await populated()
    const { task } = await s.api.call('createNextOccurrence', { definitionId })
    await s.api.edit('Incidents', id('flood'), { taskIds: [id('look'), task.id] })
    await s.api.call('cancelTask', { taskId: task.id, expectedRevision: (await s.api.get('Tasks', task.id)).revision, action: 'skip', reason: 'Not now' })
    const { plan: p } = await send()
    expect(p.limits.join()).toMatch(/Pump room flooded: Check \(the vessel\) is not sent, so the incident is not linked to it/)
    expect((await boat.get('Incidents', id('flood'))).taskIds).toEqual([id('look')])
    expect(await plan()).toMatchObject({ steps: [] })

    const later = await boat.create('Documents', { title: 'Gone soon', type: 'photo', locator: 'Camera' })
    await nextRound()
    await boat.call('removeRecord', { type: 'documents', id: later, expectedRevision: 1 })
    await s.api.edit('Incidents', id('alarm'), { documentIds: [later, id('photo')], status: 'closed' })
    const asked = await plan()
    expect(asked.conflicts.map((c: any) => [c.group, c.choices])).toEqual([[`needs-${later}`, ['vessel']]])
    decide({ [asked.conflicts[0].id]: 'vessel' })
    await send()
    expect(await boat.get('Incidents', id('alarm'))).toMatchObject({ status: 'closed', documentIds: [id('photo')] })
  })

  it('name a scheduled task by the ID that the boat gives it', async () => {
    await populated()
    const definitionId = await s.api.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Check', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await s.api.call('setScheduleBaseline', { definitionId, expectedRevision: 1, choice: 'dueNow' })
    const { task } = await s.api.call('createNextOccurrence', { definitionId })
    await s.api.edit('Incidents', id('alarm'), { taskIds: [task.id] })
    const step = await s.api.create('Tasks', { title: 'Step', target: { kind: 'vessel' }, parentTaskId: task.id })
    await send()
    const aboard = Object.values(await boat.list('Tasks')).find((t) => t.occurrenceId)
    expect((await boat.get('Incidents', id('alarm'))).taskIds).toEqual([aboard.id])
    expect((await boat.get('Tasks', step)).parentTaskId).toBe(aboard.id)
    expect(await plan()).toMatchObject({ steps: [], conflicts: [] })
  })

  it('go on with a copy and a plan that a toolkit without incidents saved', async () => {
    const incidents = input.incidents.splice(0)
    await populated()
    await send()
    await nextRound()
    const without = (name: string, ...parts: string[]) => {
      const saved = s.workspace.read(name)
      for (const part of parts) for (const type of ['shipkeeperIncidents', 'shipkeeperIncidentNotes']) delete saved[part].records[type]
      s.workspace.write(name, saved)
    }
    for (const f of s.workspace.list('baselines')) without(`baselines/${f}`, 'dataset')
    without('sandboxes/posing.copy.json', 'dataset')
    input.incidents.push(...incidents)
    await populated()
    const p = await plan()
    without(`plans/${p.id}/review.json`, 'sourceBase', 'destBase')
    expect(await h.toolkit.apply(s.workspace, client(), { planId: p.id, confirm: p.destination.id, report() {} })).toMatchObject({ state: 'applied', failed: [] })
    expect(await boat.meaning()).toEqual(await s.api.meaning())
  })

  it('get a link that could not be made before, once it can be', async () => {
    delete input.incidents[0].tasks
    input.tasks.push({ key: 'other', title: 'Other', target: { kind: 'vessel' } } as any)
    await populated()
    await send()
    const definitionId = await s.api.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Check', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await s.api.call('setScheduleBaseline', { definitionId, expectedRevision: 1, choice: 'dueNow' })
    // The unit is retired here with its task finished, and the task then reopened. No boat takes that.
    const { revision } = await s.api.get('Tasks', id('look'))
    await s.api.call('completeTask', { taskId: id('look'), expectedRevision: revision, completion: { serviceDate: '2026-05-05', dateQuality: 'actual' } })
    const extra = await s.api.create('Tasks', { title: 'Extra', target: { kind: 'component', id: id('hose') } })
    await s.api.call('completeTask', { taskId: extra, expectedRevision: 1, completion: { serviceDate: '2026-05-06', dateQuality: 'actual' } })
    await s.api.call('retireComponent', { componentId: id('hose'), expectedRevision: (await s.api.get('Components', id('hose'))).revision, removedOn: '2026-05-07', children: [], tasks: [] })
    await s.api.call('undoCompletion', { taskId: extra, expectedRevision: (await s.api.get('Tasks', extra)).revision })
    await s.api.edit('Incidents', id('flood'), { taskIds: [extra] })
    // Nothing to write for the incident, and it is said each time.
    const first = await send()
    expect(first.plan.changes.filter((c: any) => c.type === 'shipkeeperIncidents')).toEqual([])
    await s.api.edit('Incidents', id('flood'), { taskIds: [extra, id('seal')] })
    for (const p of [(await send()).plan, await plan()]) expect(p.limits.join()).toContain('Pump room flooded: Extra (hose) is not sent')
    expect((await boat.get('Incidents', id('flood'))).taskIds).toEqual([id('seal')])
    await s.api.call('completeTask', { taskId: extra, expectedRevision: (await s.api.get('Tasks', extra)).revision, completion: { serviceDate: '2026-05-06', dateQuality: 'actual' } })
    await send()
    expect((await boat.get('Incidents', id('flood'))).taskIds).toEqual([extra, id('seal')].sort())
    // One that the boat numbers itself, added to an incident that is there.
    const { task } = await s.api.call('createNextOccurrence', { definitionId })
    await s.api.edit('Incidents', id('flood'), { taskIds: [extra, id('seal'), task.id] })
    await send()
    expect((await boat.get('Incidents', id('flood'))).taskIds).toHaveLength(3)
  })

  it('never carry the text of a private document, whatever it is called', async () => {
    const log = { key: 'log', title: 'Log', type: 'notes', file: 'log.md', private: true }
    for (const f of ['log.md', 'copy.md']) writeFileSync(join(s.home, f), 'Names and numbers')
    input.incidents = [{ key: 'theft', title: 'Theft', notes: [{ key: 'log', title: 'The log', file: 'copy.md' }] }]
    // It was entered before anyone said that it is private.
    await populated()
    ;(input.documents as any[]).push(log)
    const invalid = [{ key: 'theft', field: 'notes.0.file', message: expect.stringContaining('private') }]
    expect(h.toolkit.validateInput(input, s.workspace)).toEqual(invalid)
    input.incidents[0].notes = []
    const told = await s.populate(input)
    expect(told.conflicts).toEqual([expect.objectContaining({ key: 'theft/log', group: 'private', reason: expect.stringContaining('Delete the note') })])
    const refused = await plan().then(() => null, (error: any) => error)
    expect([refused.message, refused.details]).toEqual([expect.stringContaining('private'), [expect.stringContaining('The log')]])
    // Without its entry it is still private.
    input.documents.pop()
    input.incidents[0].notes = [{ key: 'log', title: 'The log', text: 'Names and numbers' }]
    expect(h.toolkit.validateInput(input, s.workspace)).toEqual([{ ...invalid[0], field: 'notes.0.text' }])
    await expect(s.populate(input)).rejects.toThrow('nothing was written')
    // Listed without the mark, it is not.
    ;(input.documents as any[]).push({ ...log, private: false })
    await populated()
    await send()
  })

  it('are recognized by the day aboard, also in the evening', async () => {
    const { timeZone } = await h.toolkit.readInstallation(client())
    const at = '2026-06-03T01:30:00.000Z'
    const zoned = (zone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(at))
    await s.api.create('Incidents', { title: 'False alarm', startedAt: at })
    input.incidents = [{ key: 'alarm', title: 'False alarm', startedOn: zoned(timeZone) }]
    expect((await s.populate(input)).conflicts).toEqual([expect.objectContaining({ key: 'alarm', group: 'match' })])
  })

  it('can go back aboard with their notes when only those changed here', async () => {
    await populated()
    await send()
    await nextRound()
    await boat.call('removeRecord', { type: 'incidents', id: id('flood'), expectedRevision: (await boat.get('Incidents', id('flood'))).revision })
    await write(s.api, 'flood/found', 'Salt water.')
    await s.api.call('addIncidentNote', { incidentId: id('flood'), title: 'New', content: 'New', notedOn: '2026-05-09' })
    decideMissing('deleted', await plan().then(() => null, (error: any) => error))
    const question = `shipkeeperIncidents/${id('flood')}/removed`
    const p = await plan()
    expect(p.conflicts.map((c: any) => [c.id, c.choices, c.shown.sandbox])).toEqual([[question, ['vessel', 'sandbox'], 'notes New and What we found']])
    decide({ [question]: 'sandbox' })
    await send()
    expect(await boat.meaning()).toEqual(await s.api.meaning())
  })

  it('stop when the crew changes a note while it is being written', async () => {
    await populated()
    await send()
    const [found, after] = [id('flood/found'), id('flood/after')]
    for (const noteId of [found, after]) await s.api.call('changeIncidentNote', { noteId, title: 'Mine' })
    const p = await plan()
    const c = client()
    const post = c.post.bind(c)
    const writes: string[] = []
    c.post = async (path: string, body: any) => {
      writes.push(path)
      // Between the comparison and the second of the two.
      const result = await post(path, body)
      if (writes.length === 1) await boat.call('changeIncidentNote', { noteId: path.endsWith(found) ? after : found, title: 'Theirs' })
      return result
    }
    const result = await h.toolkit.apply(s.workspace, c, { planId: p.id, confirm: p.destination.id, report() {} })
    expect([result.state, writes.length]).toEqual(['replanned', 1])
    expect(result.plan.conflicts).toEqual([expect.objectContaining({ group: 'title', vessel: 'Theirs', sandbox: 'Mine' })])
  })

  it('take a note for their own that arrived under its ID by another way', async () => {
    await populated()
    const p = await plan()
    const c = client()
    const post = c.post.bind(c)
    c.post = async (path: string, body: any) => {
      if (body.title === 'Volts') await post(path, { ...body, requestId: crypto.randomUUID() })
      return post(path, body)
    }
    expect(await h.toolkit.apply(s.workspace, c, { planId: p.id, confirm: p.destination.id, report() {} })).toMatchObject({ state: 'applied', failed: [] })
    expect(await boat.meaning()).toEqual(await s.api.meaning())
  })

  it('are copied and checked by what their texts say', async () => {
    await populated()
    await send()
    // Edited while it is being copied.
    const c = client()
    const get = c.get.bind(c)
    let edited = false
    c.get = async (path: string, query: any) => {
      if (/^\/memos\/[^/]+$/.test(path) && !edited) {
        edited = true
        for (const key of ['flood/found', 'flood/after', 'alarm/found']) await write(boat, key, `Edited ${key}`)
      }
      return get(path, query)
    }
    // The copy in the workspace is what a note is sent from.
    rmSync(join(s.home, '.shipkeeper/files'), { recursive: true })
    await h.toolkit.pull(s.workspace, c)
    const { records } = h.toolkit.latestBaseline(s.workspace).dataset
    for (const { info } of Object.values<any>(records.shipkeeperIncidentNotes)) {
      expect(createHash('sha256').update(readFileSync(s.workspace.file(info.digest))).digest('hex')).toBe(info.digest)
    }
    // A text that is not the one its digest says is found.
    const bad = client()
    const read = bad.get.bind(bad)
    bad.get = async (path: string, query: any) => (/^\/memos\/[^/]+$/.test(path) ? { ...(await read(path, query)), content: 'Damaged' } : read(path, query))
    expect((await h.toolkit.verify(s.workspace, bad, {})).problems.filter((x: string) => x.startsWith('The text of the note'))).toHaveLength(6)
  })

  it('say so when the notes of a day can not have the order of the list', async () => {
    await populated()
    input.incidents[0].notes.splice(1, 0, { key: 'smell', title: 'Smell', notedOn: '2026-05-01', text: 'Diesel.' })
    const result = await populated()
    expect(result.limits).toEqual([expect.stringMatching(/^Pump room flooded: its notes of 2026-05-01 are shown in the order they were entered: What we found, Volts, After, Smell\./)])
    expect(await populated()).toMatchObject({ requests: 0, limits: result.limits })
    // One that gets another day stands where the server puts it, which can differ on the boat.
    await send()
    await s.api.call('changeIncidentNote', { noteId: id('flood/before'), notedOn: '2026-05-01' })
    expect((await plan()).limits).toContainEqual(expect.stringMatching(/^Pump room flooded: The week before comes to other notes of that day/))
  })
})

describe('incidents on real servers', () => {
  afterAll(cleanUpBoats)
  it('take the way that a user takes', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'))
    writeFileSync(join(w.dir, 'volts.md'), TABLE)
    w.write('setup.json', base())
    const sandbox = await sandboxOf(w)
    expect((await w.ok('validate')).valid).toBe(true)
    expect(await w.ok('populate')).toMatchObject({ conflicts: [], failed: [], counts: { shipkeeperIncidents: 2, shipkeeperIncidentNotes: 6 } })
    expect(await w.ok('populate')).toMatchObject({ requests: 0 })
    const tools = toolsFor(w, b)
    const plan = await tools.plan()
    expect(open(plan)).toEqual([])
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    expect((await tools.verify()).out).toMatchObject({ ok: true })
    expect(await b.vessel.meaning()).toEqual(await sandbox.meaning())
    expect((await w.ok('gaps')).gaps.filter((g: any) => ['file', 'input', 'duplicate', 'document'].includes(g.kind))).toEqual([])
  })
})
