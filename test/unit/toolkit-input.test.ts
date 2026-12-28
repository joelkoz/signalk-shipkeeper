import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { directory, example, exampleDirectory, load } from './toolkit.js'

const HOUR = 3600
let validateInput: (data: unknown, workspace: unknown) => Array<{ key: string; field: string; message: string }>
let assignIds: any
let toDataset: any
let completeInput: any
let emptyDataset: any
let workspace: any
let Workspace: any
beforeAll(async () => {
  ;({ validateInput, assignIds, toDataset, completeInput } = await load('input'))
  ;({ emptyDataset } = await load('dataset'))
  ;({ Workspace } = await load('workspace'))
  workspace = new Workspace(exampleDirectory())
})
/** The problems after one change to the example, as "key field". */
function problems(change: (i: any) => void) {
  const input = example()
  change(input)
  return validateInput(input, workspace).map((p) => `${p.key} ${p.field}`)
}
const find = (i: any, list: string, key: string) => i[list].find((r: any) => r.key === key)

describe('validation', () => {
  it('accepts the example', () => {
    expect(validateInput(example(), workspace)).toEqual([])
  })

  it('reports every problem at once, each with its key and field', () => {
    const found = problems((i) => {
      i.systems[0].nmae = 'typo'
      find(i, 'components', 'engine-port').model = 'model-x'
      find(i, 'services', 'svc-oil-port-0117').serviceDate = '2026-02-30'
      find(i, 'services', 'svc-oil-starboard-0117').currency = undefined
      find(i, 'meters', 'meter-port').currentReading.unit = 'nmi'
    })
    expect(found).toEqual(expect.arrayContaining(['propulsion nmae', 'engine-port model', 'svc-oil-port-0117 serviceDate', 'svc-oil-starboard-0117 currency', 'meter-port currentReading.unit']))
  })

  it('D110: says one thing about a wrong link, and what it should be', () => {
    const said = (links: object[]) => {
      const input = example()
      find(input, 'components', 'pump-current').links = links
      return validateInput(input, workspace).map((p: any) => `${p.field}: ${p.message}`)
    }
    expect(said([{ kind: 'signalkPath', target: 'propulsion/port' }])).toEqual([expect.stringMatching(/^links\.0\.target: Write a Signal K path with dots/)])
    expect(said([{ kind: 'url', target: 'https://example.com' }])).toEqual(['links.0.kind: Must be one of signalkPath, signalkResource'])
    expect(said([{ kind: 'signalkResource', target: 'waypoints' }])).toEqual([expect.stringMatching(/^links\.0\.target: Write a Signal K resource/)])
  })

  it.each<[string, string, (i: any) => void]>([
    ['a key used twice', 'yard key', (i) => (i.systems[0].key = 'yard')],
    ['a link with a path that is none', 'pump-current links.0.target', (i) => (find(i, 'components', 'pump-current').links[0].target = 'propulsion/port')],
    ['a link of an unknown kind', 'pump-current links.0.kind', (i) => (find(i, 'components', 'pump-current').links[0].kind = 'url')],
    ['two links to the same thing', 'pump-current links.1.target', (i) => find(i, 'components', 'pump-current').links.push({ kind: 'signalkPath', target: 'propulsion.port.coolantTemperature' })],
    ['a unit with a document that is not listed', 'pump-current documents', (i) => (find(i, 'components', 'pump-current').documents = ['doc-lost'])],
    ['a unit with a private document', 'pump-current documents', (i) => (find(i, 'components', 'pump-current').documents = ['doc-survey'])],
    ['a unit with one document twice', 'pump-current documents', (i) => (find(i, 'components', 'pump-current').documents = ['doc-pump-notes', 'doc-pump-notes'])],
    ['a document from nobody listed', 'doc-invoice-0117 party', (i) => (find(i, 'documents', 'doc-invoice-0117').party = 'engine-room')],
    ['a key of the wrong kind', 'engine-port location', (i) => (find(i, 'components', 'engine-port').location = 'propulsion')],
    ['systems in a circle', 'propulsion parent', (i) => (i.systems[0].parent = 'cooling')],
    ['a unit inside itself', 'engine-port parent', (i) => (find(i, 'components', 'engine-port').parent = 'alternator-port')],
    ['an installed unit in a retired one', 'alternator-port parent', (i) => (find(i, 'components', 'alternator-port').parent = 'pump-original')],
    ['a replacement for a unit still aboard', 'pump-current replaces', (i) => delete find(i, 'components', 'pump-original').retired],
    ['a unit removed before it was installed', 'pump-original retired.on', (i) => (find(i, 'components', 'pump-original').installedOn = '2026-07-01')],
    ['a unit without a system', 'engine-port systems', (i) => (find(i, 'components', 'engine-port').systems = [])],
    ['a schedule with no interval', 'rec-impeller calendar', (i) => delete find(i, 'recommendations', 'rec-impeller').calendar],
    ['an elapsed rule with a fixed date', 'rec-oil calendar.firstDate', (i) => (find(i, 'recommendations', 'rec-oil').calendar.firstDate = '2026-01-01')],
    ['a unit that does not measure the quantity', 'rec-oil usage.interval.unit', (i) => (find(i, 'recommendations', 'rec-oil').usage.interval.unit = 'L')],
    ['a schedule from another model', 'sched-oil-port recommendation', (i) => (find(i, 'components', 'engine-port').model = 'model-p20')],
    ['two descriptions of one inherited schedule', 'sched-oil-starboard component', (i) => (find(i, 'schedules', 'sched-oil-starboard').component = 'engine-port')],
    ['an inherited schedule with its own terms', 'sched-oil-port title', (i) => (find(i, 'schedules', 'sched-oil-port').title = 'Mine')],
    ['a meter for a calendar schedule', 'sched-raft meter', (i) => (find(i, 'schedules', 'sched-raft').meter = 'meter-port')],
    ['a baseline without a value', 'sched-impeller-port baseline', (i) => delete find(i, 'schedules', 'sched-impeller-port').baseline.date],
    ['an actual date that is missing', 'svc-oil-port-0117 serviceDate', (i) => delete find(i, 'services', 'svc-oil-port-0117').serviceDate],
    ['an unknown date that is given', 'svc-pump-seal serviceDate', (i) => (find(i, 'services', 'svc-pump-seal').serviceDate = '2025-01-01')],
    ['a follow-up that also counts toward a schedule', 'svc-oil-2026 followUpOf', (i) => { const s = i.services.find((x: any) => x.schedule); Object.assign(s, { key: 'svc-oil-2026', followUpOf: i.services.find((x: any) => x !== s).key }) }],
    ['a time on a day that does not exist', 'meter-port currentReading.observedAt', (i) => (find(i, 'meters', 'meter-port').currentReading.observedAt = '2026-02-30T09:00:00Z')],
    ['a service in the future', 'svc-oil-port-0117 serviceDate', (i) => (find(i, 'services', 'svc-oil-port-0117').serviceDate = '2999-01-01')],
    ['a reading of unknown quality with a value', 'svc-oil-port-0117 reading.value', (i) => (find(i, 'services', 'svc-oil-port-0117').reading.quality = 'unknown')],
    ['a cost as a number', 'svc-oil-port-0117 cost', (i) => (find(i, 'services', 'svc-oil-port-0117').cost = 180)],
    ['a made-up currency', 'svc-oil-port-0117 currency', (i) => (find(i, 'services', 'svc-oil-port-0117').currency = 'ZZZ')],
    ['a fixed date that is not scheduled', 'svc-raft-2026 fixedDate', (i) => (find(i, 'services', 'svc-raft-2026').fixedDate = '2026-05-02')],
    ['a private document as evidence', 'svc-pump-seal documents', (i) => (find(i, 'services', 'svc-pump-seal').documents = ['doc-survey'])],
    ['a task on a retired unit', 'task-alternator-plate target.key', (i) => (i.tasks[0].target.key = 'pump-original')],
    ['tasks in a circle', 'task-b partOf', (i) => { i.tasks.push({ key: 'task-a', title: 'A', target: { kind: 'vessel' }, partOf: 'task-b' }, { key: 'task-b', title: 'B', target: { kind: 'vessel' }, partOf: 'task-a' }) }],
    ['a path on a manual meter', 'meter-port path', (i) => (find(i, 'meters', 'meter-port').path = 'propulsion.port.runTime')],
    ['a reading for a read-only meter', 'meter-port currentReading', (i) => Object.assign(find(i, 'meters', 'meter-port'), { sourceMode: 'signalk', path: 'propulsion.port.runTime' })],
    ['an incident that names no record', 'inc-saloon-lights involved', (i) => (find(i, 'incidents', 'inc-saloon-lights').involved = ['saloon-lights'])],
    ['an incident that involves a person', 'inc-saloon-lights involved', (i) => (find(i, 'incidents', 'inc-saloon-lights').involved = ['owner'])],
    ['a private document of an incident', 'inc-saloon-lights documents', (i) => (find(i, 'incidents', 'inc-saloon-lights').documents = ['doc-survey'])],
    ['a cause without how sure it is', 'inc-port-overheating causeCertainty', (i) => delete find(i, 'incidents', 'inc-port-overheating').causeCertainty],
    ['a cause that is unknown', 'inc-port-overheating causeCertainty', (i) => (find(i, 'incidents', 'inc-port-overheating').causeCertainty = 'unknown')],
    ['a confirmed cause without a text', 'inc-port-overheating cause', (i) => Object.assign(find(i, 'incidents', 'inc-port-overheating'), { cause: null, causeCertainty: 'confirmed' })],
    ['a moment and a day', 'inc-port-overheating startedOn', (i) => (find(i, 'incidents', 'inc-port-overheating').startedOn = '2026-05-23')],
    ['a moment without a time zone', 'inc-port-overheating startedAt', (i) => (find(i, 'incidents', 'inc-port-overheating').startedAt = '2026-05-23T14:05:00')],
    ['an incident in the future', 'inc-saloon-lights startedOn', (i) => (find(i, 'incidents', 'inc-saloon-lights').startedOn = '2999-01-01')],
    ['a summary that belongs in a note', 'inc-saloon-lights summary', (i) => (find(i, 'incidents', 'inc-saloon-lights').summary = 'x'.repeat(4001))],
    ['two notes with one key', 'inc-saloon-lights notes.1.key', (i) => (find(i, 'incidents', 'inc-saloon-lights').notes[1].key = 'first-look')],
    ['a note without a text', 'inc-saloon-lights notes.0.text', (i) => delete find(i, 'incidents', 'inc-saloon-lights').notes[0].text],
    ['a note with a text and a file', 'inc-saloon-lights notes.0.text', (i) => (find(i, 'incidents', 'inc-saloon-lights').notes[0].file = 'notes/alarm-measurements.md')],
    ['a note that is in the future', 'inc-saloon-lights notes.0.notedOn', (i) => (find(i, 'incidents', 'inc-saloon-lights').notes[0].notedOn = '2999-01-01')],
    ['a note from a file that is not there', 'inc-port-overheating notes.1.file', (i) => (find(i, 'incidents', 'inc-port-overheating').notes[1].file = 'notes/other.md')],
    ['a note from a file that is no text', 'inc-port-overheating notes.1.file', (i) => (writeFileSync(join(workspace.root, 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff])), (find(i, 'incidents', 'inc-port-overheating').notes[1].file = 'photo.jpg'))],
    ['a source of a note that is not listed', 'inc-saloon-lights notes.0.source.document', (i) => (find(i, 'incidents', 'inc-saloon-lights').notes[0].source = [{ document: 'doc-none' }])],
    ['a note with the ID of another record', 'inc-saloon-lights notes.1.id', (i) => { const { notes } = find(i, 'incidents', 'inc-saloon-lights'); notes[0].id = notes[1].id = '7b8fd0f5-9c33-4f0e-9a3c-2a1f7a0d1c11' }],
    ['a document that is nowhere', 'doc-raft-certificate file', (i) => delete find(i, 'documents', 'doc-raft-certificate').locator]
  ])('refuses %s', (_, expected, change) => {
    expect(problems(change)).toContain(expected)
  })

  it('D115: keeps the text of a private document out of a note, also from a copy of its file', () => {
    for (const f of ['private.md', 'copy.md']) writeFileSync(join(workspace.root, f), 'Gate code')
    const said = (note: object, isPrivate = true) => {
      const input = example()
      input.documents.push({ key: 'doc-log', title: 'Log', type: 'notes', file: 'private.md', private: isPrivate })
      const { notes } = find(input, 'incidents', 'inc-saloon-lights')
      delete notes[0].text
      Object.assign(notes[0], note)
      return validateInput(input, workspace).map((p) => p.message)
    }
    for (const note of [{ file: 'private.md' }, { file: 'copy.md' }, { text: 'Gate code' }]) {
      expect(said(note)).toEqual([expect.stringContaining('This is the text of a private document')])
      expect(said(note, false)).toEqual([])
    }
  })

  it('D115: lets notes of two incidents have the same key, and an incident name a unit that is gone', () => {
    expect(problems((i) => (find(i, 'incidents', 'inc-saloon-lights').notes[0].key = 'measurements'))).toEqual([])
    expect(find(example(), 'incidents', 'inc-port-overheating').involved).toContain('pump-original')
  })

  it('keeps attachments inside the workspace', () => {
    const outside = directory('outside')
    writeFileSync(join(outside, 'secret.pdf'), 'x')
    symlinkSync(join(outside, 'secret.pdf'), join(workspace.root, 'files/link.pdf'))
    mkdirSync(join(workspace.root, 'files/folder'), { recursive: true })
    writeFileSync(join(workspace.root, 'files/empty.pdf'), '')
    for (const file of ['../secret.pdf', join(outside, 'secret.pdf'), 'files/link.pdf', 'files/folder', 'files/empty.pdf', 'files/none.pdf', '.shipkeeper/keys.json']) {
      expect(problems((i) => (find(i, 'documents', 'doc-engine-manual').file = file)), file).toContain('doc-engine-manual file')
    }
  })

  it('keeps checking the rest when one value has the wrong form', () => {
    const found = problems((i) => {
      find(i, 'meters', 'meter-port').quantity = { kind: 'hours' }
      find(i, 'services', 'svc-oil-port-0117').reading = 'about 900'
      find(i, 'recommendations', 'rec-oil').usage.interval = 100
      find(i, 'components', 'engine-starboard').model = 'model-x'
    })
    expect(found).toEqual(expect.arrayContaining(['meter-port quantity.kind', 'svc-oil-port-0117 reading', 'rec-oil usage.interval', 'engine-starboard model']))
  })

  it('survives any value in any place', () => {
    const odd = [null, 7, '', 'x', true, [], {}, [null], { kind: 'x' }, { value: 'x', unit: 3 }]
    const places: Array<[any, string | number]> = []
    const walk = (v: any) => {
      for (const k of Object.keys(v)) {
        places.push([v, k])
        if (v[k] && typeof v[k] === 'object') walk(v[k])
      }
    }
    const input = example()
    find(input, 'meters', 'meter-port').changes = [{ kind: 'reset', effectiveAt: '2026-06-02T12:00:00Z', reason: 'x', finalCumulative: { value: 921, unit: 'h' }, initialPhysical: { value: 0, unit: 'h' } }]
    walk(input)
    for (const [parent, key] of places) {
      const before = parent[key]
      for (const value of odd) {
        parent[key] = value
        expect(() => validateInput(input, workspace), `${String(key)} = ${JSON.stringify(value)}`).not.toThrow()
      }
      parent[key] = before
    }
  }, 30_000)

  it('refuses two records with one ID', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect(problems((i) => i.parties.forEach((p: any) => (p.id = id)))).toEqual(['owner id'])
    expect(problems((i) => (i.schedules[0].id = id))).toEqual(['sched-oil-port id'])
  })

  it('survives input of the wrong shape', () => {
    for (const data of [null, [], 'text', {}, { format: 1, systems: 'x' }, { format: 1, services: [null, 4, { key: 7 }, { key: 'a', reading: 3, target: 5 }] }, { format: 1, meters: [{ key: 'm', quantity: 'x', changes: [{}] }] }]) {
      expect(validateInput(data, workspace).length).toBeGreaterThan(0)
    }
  })
})

describe('counter changes', () => {
  const changed = (i: any) =>
    (find(i, 'meters', 'meter-port').changes = [{ kind: 'reset', effectiveAt: '2026-06-01T12:00:00Z', reason: 'New display', finalCumulative: { value: 921, unit: 'h' }, initialPhysical: { value: 0, unit: 'h' } }])

  it('asks which counter a reading came from only when the date leaves it open', () => {
    expect(problems(changed)).toEqual(['svc-oil-port-0117 reading.counter'])
    expect(problems((i) => (changed(i), (find(i, 'services', 'svc-oil-port-0117').serviceDate = '2026-05-20')))).toEqual([])
  })

  it('counts total usage through the chosen counter', async () => {
    for (const [counter, value, total] of [['original', 920, 920], ['2026-06-01T12:00:00Z', 5, 926]] as const) {
      const input = example()
      changed(input)
      Object.assign(find(input, 'services', 'svc-oil-port-0117').reading, { counter, value })
      expect(validateInput(input, workspace)).toEqual([])
      const keys = assignIds(input, workspace)
      const { dataset } = await toDataset(input, keys, workspace)
      const { records } = completeInput(dataset, emptyDataset(), 'Etc/UTC')
      expect(records.shipkeeperTasks[keys['svc-oil-port-0117'].id].values.reading).toMatchObject({ physical: value * HOUR, cumulative: total * HOUR })
    }
  })
})

describe('conversion', () => {
  it('keeps the ID of each key, and the difference between left out and empty', async () => {
    const own = new Workspace(exampleDirectory())
    const input = example()
    const first = assignIds(input, own)
    find(input, 'components', 'engine-port').name = 'Renamed'
    find(input, 'components', 'engine-port').serialNumber = null
    expect(assignIds(input, own)).toEqual(first)
    const { dataset, realReadings } = await toDataset(input, first, own)
    const engine = dataset.records.shipkeeperComponents[first['engine-port'].id].values
    expect(engine).toMatchObject({ name: 'Renamed', serialNumber: null })
    expect(engine).not.toHaveProperty('installedOn')
    expect(realReadings).toHaveLength(2)
    expect(first).not.toHaveProperty('doc-survey')
    const invoice = dataset.records.shipkeeperDocuments[first['doc-invoice-0117'].id]
    expect(invoice.info).toMatchObject({ sourceKind: 'upload', mediaType: 'application/pdf', filename: 'yard-invoice-0117.pdf' })
    // Who it is from: named, not said, and cleared (D98).
    expect(invoice.values.party).toBe(first.yard.id)
    const partyOf = (d: any, key: string) => d.records.shipkeeperDocuments[first[key].id].values
    expect(partyOf(dataset, 'doc-engine-manual')).not.toHaveProperty('party')
    find(input, 'documents', 'doc-invoice-0117').party = null
    expect(partyOf((await toDataset(input, first, own)).dataset, 'doc-invoice-0117').party).toBeNull()
  })

  it('accepts any name as a key, and never gives two keys one ID', async () => {
    const own = new Workspace(exampleDirectory())
    const input = example()
    input.parties.push({ key: 'constructor', kind: 'person', name: 'Builder' })
    const keys = assignIds(input, own)
    expect(keys.constructor.id).toMatch(/^[0-9a-f-]{36}$/)
    expect((await toDataset(input, assignIds(input, own), own)).dataset.records.shipkeeperParties[keys.constructor.id].values.name).toBe('Builder')
    input.parties.push({ key: 'copy', id: keys.yard.id, kind: 'person', name: 'X' })
    expect(validateInput(input, own)).toEqual([])
    expect(() => assignIds(input, own)).toThrow(/yard and copy both stand for/)
  })

  it('refuses to reuse a key for another kind of record', () => {
    const own = new Workspace(exampleDirectory())
    const input = example()
    assignIds(input, own)
    input.parties.push({ key: 'propulsion', kind: 'person', name: 'X' })
    input.systems = input.systems.filter((s: any) => s.key !== 'propulsion')
    expect(() => assignIds(input, own)).toThrow(/different kind of record/)
  })

  it('stores units as Signal K does', async () => {
    const { convert, storedQuantity } = await load('units')
    expect(convert({ kind: 'runtime' }, 100, 'h')).toBe(360000)
    expect(convert({ kind: 'distance' }, 1, 'nmi')).toBe(1852)
    expect(convert({ kind: 'volume' }, 1000, 'L')).toBe(1)
    expect(convert({ kind: 'cycles' }, 1, 'h')).toBeNull()
    expect(convert({ kind: 'custom', unit: 'lift', name: 'lifts' }, 3, 'lift')).toBe(3)
    expect(storedQuantity({ kind: 'volume' })).toEqual({ kind: 'volume', unit: 'm3', name: null })
  })
})
