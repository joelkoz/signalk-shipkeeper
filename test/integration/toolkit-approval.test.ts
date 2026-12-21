// Nothing may be written, or reported, that the approved plan did not show.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Boat, cleanUpBoats, correct, done, newBoat, open, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'
import { type Api, HOUR, Workspace, scratch } from './toolkit-helpers.js'

afterAll(cleanUpBoats)
const planText = (r: any) => readFileSync(r.out.path, 'utf8')
const vesselTarget = { kind: 'vessel' }
const monthly = (title: string) => ({ target: vesselTarget, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })

describe('a copy of a vessel in use', () => {
  let b: Boat
  let w: Workspace
  let sandbox: Api
  let tools: ReturnType<typeof toolsFor>
  const ids: Record<string, string> = {}
  const revision = async (api: Api, type: string, id: string) => (await api.get(type, id)).revision
  /** Does something aboard the moment the toolkit sends a matching request. */
  const during = (match: (method: string, path: string) => boolean, act: () => Promise<string[] | void>) =>
    b.proxy.once({ match, before: async () => void tools.meanwhile.push(...((await act()) ?? [])) })

  beforeAll(async () => {
    b = await newBoat()
    const { vessel } = b
    ids.party = await vessel.create('Parties', { kind: 'person', displayName: 'Pat' })
    ids.system = await vessel.create('Systems', { name: 'Deck' })
    ids.place = await vessel.create('Locations', { name: 'Bow' })
    ids.doc = await vessel.create('Documents', { title: 'Receipt', type: 'invoice', sourceKind: 'external', locator: 'Binder' })
    ids.survey = await vessel.create('Definitions', { target: vesselTarget, ownProcedure: { title: 'Insurance survey', calendar: { kind: 'fixedAnnual', firstDate: '2024-05-01' } } })
    await vessel.call('recordService', { definitionId: ids.survey, fixedDate: '2024-05-01', completion: { serviceDate: '2024-04-20', dateQuality: 'actual' } })
    ids.surveyed = (await vessel.call('recordService', { definitionId: ids.survey, fixedDate: '2025-05-01', completion: { serviceDate: '2025-04-20', dateQuality: 'actual' } })).task.id
    // A job finished aboard from open work, so it can be reopened.
    ids.job = await vessel.create('Tasks', { title: 'Splice a line', target: vesselTarget })
    ids.late = await vessel.create('Tasks', { title: 'Polish the bell', target: vesselTarget })
    for (const id of [ids.job, ids.late]) await vessel.call('linkDocument', { ownerKind: 'task', ownerId: id, documentId: ids.doc })
    ids.meter = await vessel.create('Meters', { componentId: await vessel.unit(), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    ids.model = await vessel.create('Models', { manufacturer: 'Acme', modelNumber: 'W1' })
    ids.other = await vessel.create('Models', { manufacturer: 'Acme', modelNumber: 'W2' })
    ids.template = await vessel.create('Templates', { modelId: ids.model, procedure: { title: 'Grease winch', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
    ids.winch = await vessel.create('Components', { displayName: 'Winch', modelId: ids.model, locationId: ids.place, systemIds: [ids.system] })
    const { id } = (await vessel.scheduleOf('Winch', 'Grease winch'))!
    await vessel.edit('Definitions', id, { meterId: ids.meter })
    await vessel.call('setScheduleBaseline', { definitionId: id, expectedRevision: await revision(vessel, 'Definitions', id), choice: 'baseline', cumulativeReading: 10 * HOUR })
    ids.grease = id
    for (const name of ['pause', 'terms', 'renamed']) {
      ids[name] = await vessel.create('Definitions', monthly(`Monthly ${name}`))
      await vessel.call('recordService', { definitionId: ids[name], completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    }
    w = new Workspace(b.server.token('writer'))
    tools = toolsFor(w, b)
    await w.ok('pull', '--from', b.proxy.origin)
    sandbox = await sandboxOf(w)
    expect(await w.ok('populate', '--baseline')).toMatchObject({ failed: [], differences: [] })
  })

  it('keeps the scheduled date corrected aboard when only the service date is sent', async () => {
    await correct(b.vessel, ids.surveyed!, { fixedDate: '2024-05-01' })
    await correct(sandbox, ids.surveyed!, { serviceDate: '2025-04-22' })
    const { out } = await tools.plan()
    expect(out.kept).toEqual([expect.objectContaining({ group: 'fixedDate', vessel: '2024-05-01' })])
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', ids.surveyed!)).completion).toMatchObject({ serviceDate: '2025-04-22', fixedDate: '2024-05-01' })
  })

  it('shows the details of a completion, and does not link again what was unlinked aboard', async () => {
    await b.vessel.call('unlinkDocument', { ownerKind: 'task', ownerId: ids.late, documentId: ids.doc })
    await sandbox.call('completeTask', { taskId: ids.late, expectedRevision: await revision(sandbox, 'Tasks', ids.late!), completion: { serviceDate: '2026-03-03', dateQuality: 'actual', cost: '42.50', currency: 'EUR', performerId: ids.party } })
    const plan = await tools.plan()
    for (const part of ['42.50 EUR', '2026-03-03', 'done by: none → Pat']) expect(planText(plan)).toContain(part)
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    expect(await b.vessel.get('Tasks', ids.late!)).toMatchObject({ state: 'completed', documentIds: [], completion: { cost: '42.50' } })
  })

  it('keeps a title changed aboard while new terms are on their way', async () => {
    const own = await sandbox.get('Definitions', ids.renamed!)
    await sandbox.edit('Definitions', own.id, { ownProcedure: { ...own.procedure, calendar: { kind: 'elapsed', interval: 3, unit: 'month' } } })
    const { out } = await tools.plan()
    during(
      (method, path) => method === 'POST' && path.endsWith(`/schedules/${ids.renamed}/procedure`),
      async () => {
        const now = await b.vessel.get('Definitions', ids.renamed!)
        await b.vessel.edit('Definitions', now.id, { ownProcedure: { ...now.procedure, title: 'Named aboard' } })
        return [`Definitions/${ids.renamed}/ownProcedure.title`, `Definitions/${ids.renamed}/procedure.title`]
      }
    )
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Definitions', ids.renamed!)).procedure).toMatchObject({ title: 'Named aboard', calendar: { interval: 3 } })
    tools.meanwhile.length = 0
    await sandbox.edit('Definitions', own.id, { ownProcedure: { ...(await b.vessel.get('Definitions', own.id)).procedure } })
  })

  it('shows what new terms take away from the schedules that use them', async () => {
    const template = await sandbox.get('Templates', ids.template!)
    await sandbox.edit('Templates', template.id, { procedure: { title: 'Grease winch', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    const plan = await tools.plan()
    expect(planText(plan)).toContain('also takes the meter from: Grease winch (Winch)')
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    expect((await b.vessel.get('Definitions', ids.grease!)).meterId).toBeNull()
  })

  it('asks again when a correction changes after the job was to be reopened', async () => {
    for (const api of [sandbox, b.vessel]) {
      await api.call('completeTask', { taskId: ids.job, expectedRevision: await revision(api, 'Tasks', ids.job!), completion: { serviceDate: '2026-04-01', dateQuality: 'actual', cost: '10.00', currency: 'USD' } })
    }
    expect((await tools.plan()).out.unresolved).toBe(0)
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    await sandbox.call('undoCompletion', { taskId: ids.job, expectedRevision: await revision(sandbox, 'Tasks', ids.job!) })
    await correct(b.vessel, ids.job!, { cost: '20.00' })
    const asked = open(await tools.plan())
    expect(asked).toEqual([expect.objectContaining({ group: 'lifecycle', shown: expect.objectContaining({ vessel: expect.stringContaining('20.00 USD') }) })])
    w.decide({ [asked[0].id]: { choose: 'sandbox' } })
    const { out } = await tools.plan()
    expect(out.unresolved).toBe(0)
    expect(planText({ out })).toContain('also erases: its service details')
    await correct(b.vessel, ids.job!, { cost: '999.00' })
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state, stopped.out.done]).toEqual([2, 'replanned', 0])
    expect((await b.vessel.get('Tasks', ids.job!)).completion.cost).toBe('999.00')
    expect(open({ out: stopped.out.plan })[0].shown.vessel).toContain('999.00 USD')
    w.decide({ [asked[0].id]: { choose: 'vessel' } })
    expect((await tools.plan()).out.unresolved).toBe(0)
  })

  it('asks again when the terms change after they were to be applied to open work', async () => {
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: ids.terms })
    const change = async (interval: number) => {
      const now = await sandbox.get('Definitions', ids.terms!)
      await sandbox.edit('Definitions', now.id, { ownProcedure: { ...now.procedure, calendar: { kind: 'elapsed', interval, unit: 'year' } } })
    }
    await change(2)
    const [question] = open(await tools.plan())
    expect(question).toMatchObject({ group: 'terms', shown: { sandbox: expect.stringContaining('every 2 years') } })
    w.decide({ [question.id]: { choose: 'keep' } })
    expect((await tools.plan()).out.unresolved).toBe(0)
    await change(5)
    const again = await tools.plan()
    expect([again.code, open(again)[0].shown.sandbox]).toEqual([2, expect.stringContaining('every 5 years')])
    w.decide({ [question.id]: { choose: 'keep' } })
    const { out } = await tools.plan()

    // Other work takes the place of the one that was decided on.
    during(
      (method, path) => method === 'POST' && path.endsWith(`/schedules/${ids.terms}/review`),
      async () => {
        await b.vessel.call('cancelTask', { taskId: task.id, expectedRevision: await revision(b.vessel, 'Tasks', task.id), action: 'suspend', reason: 'x' })
        await b.vessel.call('resumeSchedule', { definitionId: ids.terms, expectedRevision: await revision(b.vessel, 'Definitions', ids.terms!) })
        const next = await b.vessel.call('createNextOccurrence', { definitionId: ids.terms })
        return [`Tasks/${task.id}`, `Tasks/${next.task.id}`, `Definitions/${ids.terms}/status`]
      }
    )
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state]).toEqual([2, 'replanned'])
    expect((await b.vessel.get('Definitions', ids.terms!)).procedure.calendar).toMatchObject({ interval: 1, unit: 'month' })
    tools.meanwhile.length = 0
    w.decide({ [question.id]: { choose: 'keep' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
  })

  it('does not pause a schedule whose work appeared after the plan', async () => {
    await sandbox.call('suspendSchedule', { definitionId: ids.pause, expectedRevision: await revision(sandbox, 'Definitions', ids.pause!) })
    const { out } = await tools.plan()
    expect(out.unresolved).toBe(0)
    let task = ''
    during(
      (method, path) => method === 'POST' && path.endsWith(`/schedules/${ids.pause}/suspend`),
      async () => [`Tasks/${(task = (await b.vessel.call('createNextOccurrence', { definitionId: ids.pause })).task.id)}`]
    )
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state, stopped.out.requests]).toEqual([2, 'replanned', 0])
    tools.meanwhile.length = 0
    const id = `shipkeeperDefinitions/${ids.pause}/paused-review`
    w.decide({ [id]: { choose: 'cancelTask' } })
    const decided = (await tools.plan()).out.id
    // That task is finished aboard and another takes its place. Nobody decided about the new one.
    let other = ''
    during(
      (method, path) => method === 'GET' && path.includes(`definitionId=${ids.pause}`),
      async () => {
        await b.vessel.call('completeTask', { taskId: task, expectedRevision: await revision(b.vessel, 'Tasks', task), completion: { serviceDate: '2026-02-01', dateQuality: 'actual' } })
        other = (await b.vessel.call('createNextOccurrence', { definitionId: ids.pause })).task.id
        return [`Tasks/${task}`, `Tasks/${other}`]
      }
    )
    expect((await tools.apply(decided)).out.state).toBe('replanned')
    expect((await b.vessel.get('Tasks', other)).state).toBe('pending')
    expect((await b.vessel.get('Definitions', ids.pause!)).status).toBe('active')
    tools.meanwhile.length = 0
    w.decide({ [id]: { choose: 'vessel' } })
    expect((await tools.plan()).code).toBe(0)
  })

  it('does not change a model whose schedules gained work after the plan', async () => {
    const winch = await sandbox.get('Components', ids.winch!)
    await sandbox.call('changeComponentModel', { componentId: winch.id, expectedRevision: winch.revision, modelId: ids.other })
    const plan = await tools.plan()
    expect(planText(plan)).toContain('also retires, keeping its history: Grease winch (Winch)')
    await b.vessel.call('recordService', { definitionId: ids.grease, completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    let task = ''
    during(
      (method, path) => method === 'POST' && path.endsWith('/model/review'),
      async () => [`Tasks/${(task = (await b.vessel.call('createNextOccurrence', { definitionId: ids.grease })).task.id)}`]
    )
    const stopped = await tools.apply(plan.out.id)
    expect([stopped.code, stopped.out.state]).toEqual([2, 'replanned'])
    expect((await b.vessel.get('Tasks', task)).state).toBe('pending')
    expect((await b.vessel.get('Components', winch.id)).modelId).toBe(ids.model)
    tools.meanwhile.length = 0
    w.decide({ [`shipkeeperComponents/${winch.id}/model-review`]: { choose: 'cancelTasks' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', task)).state).toBe('canceled')
  })

  it('counts what was written however the run ends', async () => {
    await sandbox.edit('Systems', ids.system!, { name: 'Foredeck' })
    await sandbox.edit('Parties', ids.party!, { displayName: 'Pat S' })
    const { out } = await tools.plan()
    during((method, path) => method === 'PUT' && path.includes('Parties'), async () => {
      await b.vessel.edit('Parties', ids.party!, { displayName: 'Pat Aboard' })
      return [`Parties/${ids.party}/displayName`]
    })
    const said = await w.text('apply', '--to', b.proxy.origin, '--plan', out.id, '--confirm', b.installation)
    expect(said).toContain('1 change was written')
    expect(said).not.toContain('Nothing was written')
    expect((await b.vessel.get('Systems', ids.system!)).name).toBe('Foredeck')
    tools.meanwhile.length = 0

    // The same when the server fails for good partway.
    w.decide({ [`shipkeeperParties/${ids.party}/name`]: { choose: 'sandbox' } })
    await sandbox.edit('Systems', ids.system!, { name: 'Foredeck 2' })
    const next = await tools.plan()
    b.proxy.fail((method, path) => method === 'PUT' && path.includes('Parties'), 500)
    const failed = await tools.apply(next.out.id)
    b.proxy.fail(null)
    expect([failed.code, failed.out.done, failed.out.partial, failed.out.unknown]).toEqual([1, 1, [], expect.stringContaining('Pat')])
    expect(outcome(await tools.apply(next.out.id))).toEqual(done)
  })

  it('never calls a transfer verified when what it added is gone', async () => {
    await sandbox.create('Parties', { kind: 'person', displayName: 'Temp' })
    const { out } = await tools.plan()
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    const temp = await b.vessel.named('Parties', 'Temp')
    await b.vessel.call('removeRecord', { type: 'parties', id: temp.id, expectedRevision: temp.revision })
    const checked = await tools.verify()
    expect([checked.code, checked.out.ok]).toEqual([2, false])
    expect(checked.out.problems).toEqual([expect.stringContaining('Temp is no longer aboard')])
    const said = await w.text('apply', '--to', b.proxy.origin, '--plan', out.id, '--confirm', b.installation)
    expect(said).not.toMatch(/Verified|already had everything/)
    // The next plan asks once why it is gone.
    expect((await tools.plan()).out.details).toContainEqual(expect.stringContaining('Temp'))
    w.decide({ 'vessel/missing': { choose: 'deleted' } })
    // Nor when a value it wrote was changed since.
    await sandbox.edit('Parties', ids.party!, { displayName: 'Pat T' })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    await b.vessel.edit('Parties', ids.party!, { displayName: 'Pat U' })
    expect((await tools.verify()).out.problems).toEqual([expect.stringContaining('Pat U aboard, not Pat T as planned')])
  })

  it('sends a file only if it is still the reviewed one, right up to its upload', async () => {
    const query = (title: string) => new URLSearchParams({ title, type: 'manual', originalFilename: 'm.txt', mediaType: 'text/plain' })
    const upload = async (text: string) => {
      const id = crypto.randomUUID()
      await fetch(`${sandbox.origin}/plugins/signalk-shipkeeper/documents/${id}/content?${query(text)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: text })
      return id
    }
    const first = await upload('the reviewed manual')
    const plan = async () => {
      const { out } = await tools.plan()
      return { id: out.id, file: join(w.dir, '.shipkeeper/files', out.attachments.files[0].digest) }
    }
    const one = await plan()
    writeFileSync(one.file, 'something else')
    const refused = await tools.apply(one.id)
    expect([refused.code, refused.out.error, refused.out.requests ?? 0]).toEqual([1, expect.stringContaining('no longer the file that was reviewed'), 0])
    // Planning again takes a good copy from the sandbox.
    await sandbox.edit('Systems', ids.system!, { name: 'Foredeck 3' })
    const two = await plan()
    during((method, path) => method === 'PUT' && path.includes('Systems'), async () => writeFileSync(two.file, 'something else'))
    expect((await tools.apply(two.id)).out.failed).toEqual([expect.objectContaining({ error: expect.stringContaining('was not sent') })])
    expect((await b.vessel.list('Documents'))[first]).toBeUndefined()
    const three = await plan()
    expect(outcome(await tools.apply(three.id))).toEqual(done)
    expect((await b.vessel.bytes(first)).toString()).toBe('the reviewed manual')
  })
})

describe('a vessel restored from an older backup', () => {
  it('is recognized, and everything can be sent again', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'), { example: true })
    const tools = toolsFor(w, b)
    await sandboxOf(w)
    await w.ok('populate')
    const data = join(b.server.configDir, 'plugin-config-data/signalk-shipkeeper')
    const backup = join(scratch('backup'), 'data')
    const old = await b.vessel.everything()
    await b.server.stop()
    cpSync(data, backup, { recursive: true })
    await b.server.start()
    const { out } = await tools.plan()
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    const transferred = await b.vessel.counts()

    await b.server.stop()
    rmSync(data, { recursive: true })
    cpSync(backup, data, { recursive: true })
    await b.server.start()
    expect(await b.vessel.everything()).toEqual(old)
    // Everything is gone, which could also be the crew's doing.
    const again = await tools.apply(out.id)
    expect([again.code, again.out.error]).toEqual([1, expect.stringContaining('no longer aboard. Did the crew delete them, or was a backup restored?')])
    expect((await tools.verify()).out.ok).toBe(false)
    expect((await tools.plan()).code).toBe(1)
    w.decide({ 'vessel/missing': { choose: 'restored' } })

    expect((await w.ok('pull', '--from', b.proxy.origin)).restored).toBe(true)
    // The old sandbox says nothing about this vessel any more.
    expect((await tools.plan()).out.error).toContain('restored')
    await w.ok('sandbox', 'rebuild')
    await w.ok('populate', '--baseline')
    expect((await w.ok('populate')).conflicts).toEqual([])
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect(await b.vessel.counts()).toEqual(transferred)
  })
})

describe('a vessel in another time zone', () => {
  it('refuses a reading rather than settle on another counter, and the sandbox can share its calendar', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await b.vessel.create('Meters', { componentId: await b.vessel.unit(), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const schedule = await b.vessel.create('Definitions', { target: vesselTarget, ownProcedure: { title: 'Oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }, meterId: meter })
    // The evening of May 1 in New York, and May 2 in UTC.
    await b.vessel.call('confirmMeterReset', { meterId: meter, expectedRevision: 1, kind: 'replacement', effectiveAt: '2026-05-02T02:00:00Z', reason: 'New counter', finalCumulative: 1000 * HOUR, initialPhysical: 0 })
    const w = new Workspace(b.server.token('writer'))
    const tools = toolsFor(w, b)
    await w.ok('pull', '--from', b.proxy.origin)
    await w.ok('sandbox', 'start', '--time-zone', 'America/New_York')
    const sandbox = await sandboxOf(w)
    await w.ok('populate', '--baseline')
    const { id: period } = (await sandbox.call('listMeterOffsets', { meterId: meter }))[0]
    const { task } = await sandbox.call('recordService', { definitionId: schedule, completion: { serviceDate: '2026-05-01', dateQuality: 'actual', reading: { meterId: meter, quality: 'actual', physicalReading: HOUR, offsetId: period } } })
    expect((await sandbox.get('Tasks', task.id)).completion.reading.cumulativeReading).toBe(1001 * HOUR)
    const plan = await tools.plan()
    expect(plan.out.warning).toMatch(/America\/New_York.*UTC/)
    expect(planText(plan)).toContain('America/New')
    const refused = await tools.apply(plan.out.id)
    expect([refused.code, refused.out.failed.length]).toEqual([2, 1])
    expect((await b.vessel.list('Tasks'))[task.id]).toBeUndefined()

    // A sandbox made after the pull keeps the vessel's calendar by itself.
    const same = await sandboxOf(w, 'rebuild')
    expect((await same.settings()).serverTimeZone).toBe((await b.vessel.settings()).serverTimeZone)
    await w.ok('populate', '--baseline')
    expect((await tools.plan()).out.warning).toBeNull()
  })
})

describe('setup.json on a copy of the vessel', () => {
  it('accepts an ID on a document that stays private', async () => {
    const b = await newBoat()
    await b.vessel.create('Systems', { name: 'Deck' })
    const w = new Workspace(b.server.token('writer'), { example: true })
    w.edit((i) => (i.documents.find((d: any) => d.private).id = crypto.randomUUID()))
    await w.ok('pull', '--from', b.proxy.origin)
    await w.ok('sandbox', 'start')
    await w.ok('populate', '--baseline')
    expect((await w.ok('populate')).failed).toEqual([])
  })
})
