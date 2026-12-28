import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Catalog, type ExploreQuery } from '../../src/service/catalog.js'
import { type Change, Core, type ResourceType } from '../../src/service/core.js'
import { Database, type Row } from '../../src/storage/database.js'

let db: Database
let core: Core
let catalog: Catalog
let changes: Change[][]
let modelAssigned: (componentId: string) => void

beforeEach(() => {
  db = new Database(':memory:')
  core = new Core(db, { now: () => new Date('2027-01-02T12:00:00Z'), timeZone: () => 'UTC' })
  modelAssigned = () => {}
  catalog = new Catalog(core, { modelAssigned: (id) => modelAssigned(id) })
  for (const type of ['shipkeeperTemplates', 'shipkeeperDefinitions', 'shipkeeperTasks'] as const) {
    core.registerReader(type, (id) => (core.exists(type, id) ? { id } : null))
  }
  changes = []
  core.onChanges((c) => changes.push(c))
})
afterEach(() => db.close())

const refused = (code: string, field?: string) =>
  expect.objectContaining(field ? { code, fields: { [field]: expect.any(String) } } : { code })
const announced = () => changes.flat().map(({ type, id }) => [type, id])
const count = (table: string) => Number(db.get(`SELECT count(*) AS n FROM ${table}`)!.n)

const system = (name: string, parentSystemId: string | null = null) =>
  catalog.systems.put(randomUUID(), { name, parentSystemId }).id
const location = (name: string, parentLocationId: string | null = null) =>
  catalog.locations.put(randomUUID(), { name, parentLocationId }).id
const model = (modelNumber: string, variant: string | null = null) =>
  catalog.models.put(randomUUID(), { manufacturer: 'Acme', modelNumber, variant }).id
const external = (title: string) =>
  catalog.documents.put(randomUUID(), { title, type: 'manual', locator: `https://example.com/${title}` }).id

/** One system and one location for tests that don't care which. */
let place: { systemIds: string[]; locationId: string } | null = null
beforeEach(() => void (place = null))
const component = (displayName: string, extra: object = {}) => {
  place ??= { systemIds: [system('Propulsion')], locationId: location('Engine Room') }
  return catalog.components.put(randomUUID(), { displayName, ...place, ...extra }).id
}

/** Stores a record that another service owns. */
const insert = (table: string, columns: Row): string => {
  const row = { id: randomUUID(), ...columns }
  const names = Object.keys(row)
  core.write(() =>
    db.run(
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      ...Object.values(row)
    )
  )
  return row.id
}
const template = (modelId: string, removed = 0) => insert('templates', { model_id: modelId, procedure: '{}', removed })
const definition = (componentId: string, templateId: string | null = null) =>
  insert('definitions', {
    target_kind: 'component',
    target_component_id: componentId,
    template_id: templateId,
    own_procedure: templateId ? null : '{}',
    initial: '{}',
    skip: '{}'
  })
const task = (columns: Row = { target_kind: 'vessel' }) =>
  insert('tasks', { title: 'Service', state: 'pending', created_at: '2027-01-01T00:00:00.000Z', ...columns })
const retire = (id: string, removedOn: string | null = null) =>
  core.write(() => {
    db.run(`UPDATE components SET status = 'retired', removed_on = ? WHERE id = ?`, removedOn, id)
    core.bump('shipkeeperComponents', id)
  })

describe('generic writes', () => {
  it('creates a record under the caller\'s ID at revision 1', () => {
    const id = randomUUID()
    expect(catalog.systems.put(id, { revision: 0, name: ' Plumbing ' })).toEqual({
      id,
      revision: 1,
      name: 'Plumbing',
      parentSystemId: null
    })
  })

  it('refuses an ID that is not a UUID', () => {
    expect(() => catalog.systems.put('plumbing', { name: 'Plumbing' })).toThrow(refused('invalidInput', 'id'))
  })

  it('D44: refuses a repeated create-only write and keeps one record', () => {
    const id = system('Plumbing')
    for (const input of [{ name: 'Again' }, { name: 'Again', revision: 0 }]) {
      expect(() => catalog.systems.put(id, input)).toThrow(
        expect.objectContaining({ status: 409, code: 'alreadyExists' })
      )
    }
    expect(catalog.systems.list()).toMatchObject([{ name: 'Plumbing', revision: 1 }])
  })

  it('D44: refuses an edit of an older revision', () => {
    const id = system('Plumbing')
    catalog.systems.put(id, { revision: 1, name: 'Fresh water' })
    expect(() => catalog.systems.put(id, { revision: 1, name: 'Salt water' })).toThrow(refused('staleRevision'))
    expect(catalog.systems.get(id)).toMatchObject({ name: 'Fresh water', revision: 2 })
  })

  it('refuses to edit a record that does not exist', () => {
    expect(() => catalog.systems.put(randomUUID(), { revision: 1, name: 'Plumbing' })).toThrow(refused('notFound'))
  })

  it('refuses a revision that is not a whole number', () => {
    for (const revision of [-1, 1.5, '1', null]) {
      expect(() => catalog.systems.put(randomUUID(), { revision, name: 'X' })).toThrow(
        refused('invalidInput', 'revision')
      )
    }
  })

  it('keeps an omitted field on an edit', () => {
    const id = model('M1', 'Port')
    expect(catalog.models.put(id, { revision: 1, modelNumber: 'M2' })).toMatchObject({
      modelNumber: 'M2',
      variant: 'Port'
    })
  })

  it('clears an optional field given an explicit null', () => {
    const id = model('M1', 'Port')
    expect(catalog.models.put(id, { revision: 1, variant: null }).variant).toBeNull()
  })

  it('refuses null or blank text for a required field', () => {
    const id = model('M1')
    for (const modelNumber of [null, '  ', 7]) {
      expect(() => catalog.models.put(id, { revision: 1, modelNumber })).toThrow(refused('invalidInput', 'modelNumber'))
    }
  })

  it('refuses an unknown field', () => {
    expect(() => catalog.systems.put(randomUUID(), { name: 'X', colour: 'red' })).toThrow(
      refused('unknownField', 'colour')
    )
  })

  it('accepts a record sent back as it was read', () => {
    const id = component('Port Engine', { modelId: model('M1', 'Port') })
    expect(catalog.components.put(id, { ...catalog.components.get(id), serialNumber: '007' })).toMatchObject({
      serialNumber: '007',
      revision: 2
    })
  })

  it('D44: refuses a changed managed field, and ignores derived ones that may have moved on', () => {
    const id = component('Port Engine')
    const altered = {
      id: randomUUID(),
      status: 'retired',
      replacesId: randomUUID(),
      removedOn: '2027-01-01'
    }
    for (const [field, value] of Object.entries(altered)) {
      expect(() => catalog.components.put(id, { revision: 1, [field]: value })).toThrow(refused('managedField', field))
    }
    expect(catalog.components.put(id, { revision: 1, manufacturer: 'Other' }).manufacturer).toBeNull()
  })

  it('refuses a managed value on a new record', () => {
    expect(() => component('Port Engine', { status: 'retired' })).toThrow(refused('managedField', 'status'))
  })

  it('changes and announces nothing when a write fails', () => {
    const engine = component('Port Engine')
    const before = catalog.components.get(engine)
    const modelId = model('M1')
    changes = []
    modelAssigned = () => {
      throw new Error('stop')
    }
    const edit = { revision: 1, displayName: 'Renamed', systemIds: [system('Other')], modelId }
    expect(() => catalog.components.put(engine, edit)).toThrow('stop')
    expect(catalog.components.get(engine)).toEqual(before)
    expect(announced().filter(([type]) => type === 'shipkeeperComponents')).toEqual([])
  })

  it('announces one change with the stored record', () => {
    const id = system('Plumbing')
    expect(changes).toEqual([[{ type: 'shipkeeperSystems', id, value: catalog.systems.get(id), publishedByServer: false }]])
  })

  it('lists by name, ignoring case', () => {
    for (const name of ['water', 'Air', 'electrical']) system(name)
    expect(catalog.systems.list().map((s) => s.name)).toEqual(['Air', 'electrical', 'water'])
  })

  it('reads an absent record as null and reports it missing on get', () => {
    for (const type of ['Systems', 'Locations', 'Parties', 'Models', 'Components', 'Documents']) {
      expect(core.read(`shipkeeper${type}` as ResourceType, randomUUID())).toBeNull()
    }
    expect(() => catalog.parties.get(randomUUID())).toThrow(expect.objectContaining({ status: 404 }))
  })
})

describe('trees', () => {
  const trees = {
    systems: { add: system, field: 'parentSystemId' },
    locations: { add: location, field: 'parentLocationId' },
    components: {
      add: (name: string, parent: string | null = null) => component(name, { parentComponentId: parent }),
      field: 'parentComponentId'
    }
  } as const

  for (const kind of ['systems', 'locations', 'components'] as const) {
    const { add, field } = trees[kind]
    const move = (id: string, parent: string | null) => catalog[kind].put(id, { revision: 1, [field]: parent })

    it(`D05: refuses a missing parent among ${kind}`, () => {
      expect(() => add('A', randomUUID())).toThrow(refused('missingReference', field))
    })

    it(`D05: refuses a self link among ${kind}`, () => {
      const id = add('A')
      expect(() => move(id, id)).toThrow(refused('cycle', field))
    })

    it(`D05: refuses a deep cycle among ${kind} and leaves the tree unchanged`, () => {
      const a = add('A')
      const b = add('B', a)
      const c = add('C', b)
      const before = catalog[kind].list()
      expect(() => move(a, c)).toThrow(refused('cycle', field))
      expect(catalog[kind].list()).toEqual(before)
    })

    it(`D05: allows a move to another branch among ${kind}`, () => {
      const a = add('A')
      const b = add('B', a)
      const other = add('Other')
      expect(move(b, other)).toMatchObject({ [field]: other })
    })
  }
})

describe('parties', () => {
  it('D41: holds people and organizations in one directory', () => {
    const yard = catalog.parties.put(randomUUID(), { kind: 'organization', displayName: 'Yard' })
    const mechanic = catalog.parties.put(randomUUID(), { kind: 'person', displayName: 'Mechanic' })
    expect(catalog.parties.list()).toEqual([mechanic, yard])
  })

  it('D41: refuses another kind of party', () => {
    expect(() => catalog.parties.put(randomUUID(), { kind: 'crew', displayName: 'X' })).toThrow(
      refused('invalidInput', 'kind')
    )
  })

  it('D41: refuses to remove one that is an assignee and a performer', () => {
    const { id } = catalog.parties.put(randomUUID(), { kind: 'person', displayName: 'Mechanic' })
    const taskId = task({ target_kind: 'vessel', assignee_id: id, state: 'completed' })
    core.write(() =>
      db.run(
        `INSERT INTO completions (task_id, date_quality, performer_id, recorded_at) VALUES (?, 'unknown', ?, '2027-01-01')`,
        taskId,
        id
      )
    )
    expect(() => catalog.remove('shipkeeperParties', id, 1)).toThrow(
      expect.objectContaining({
        status: 409,
        details: expect.objectContaining({ references: { assignedTasks: 1, performedServices: 1 } })
      })
    )
  })
})

describe('models', () => {
  it('D35: keeps variants of one model number independent', () => {
    const first = model('M1', 'Early')
    const second = model('M1', 'Late')
    const manual = external('Early manual')
    catalog.link('model', first, manual)
    const recommendation = template(first)
    expect(catalog.models.get(first)).toMatchObject({ manualIds: [manual], templateIds: [recommendation] })
    expect(catalog.models.get(second)).toMatchObject({ variant: 'Late', manualIds: [], templateIds: [] })
  })

  it('leaves out removed recommendations', () => {
    const id = model('M1')
    template(id, 1)
    expect(catalog.models.get(id).templateIds).toEqual([])
  })

  it('D35: announces only the renamed variant\'s components, with the new name', () => {
    const early = model('M1', 'Early')
    const late = model('M1', 'Late')
    const port = component('Port Engine', { modelId: early })
    component('Starboard Engine', { modelId: late })
    changes = []
    catalog.models.put(early, { revision: 1, variant: 'Original' })
    expect(announced().sort()).toEqual([
      ['shipkeeperComponents', port],
      ['shipkeeperModels', early]
    ])
    expect(changes.flat().find((c) => c.id === port)!.value).toMatchObject({ variant: 'Original', revision: 1 })
  })
})

describe('components', () => {
  it('D08: registers a unit without a model', () => {
    const plumbing = system('Plumbing')
    const room = location('Engine Room')
    const pump = component('Freshwater pump', { systemIds: [plumbing], locationId: room })
    expect(catalog.components.get(pump)).toEqual({
      id: pump,
      revision: 1,
      displayName: 'Freshwater pump',
      modelId: null,
      parentComponentId: null,
      locationId: room,
      systemIds: [plumbing],
      serialNumber: null,
      installedOn: null,
      removedOn: null,
      status: 'installed',
      replacesId: null,
      manufacturer: null,
      modelNumber: null,
      variant: null,
      notes: null,
      links: [],
      documentIds: []
    })
  })

  it('D110: keeps notes and links, which an edit that leaves them out keeps and an empty one clears', () => {
    const links = [
      { kind: 'signalkPath', target: 'electrical.batteries.house.voltage', label: 'House voltage' },
      { kind: 'signalkResource', target: 'wiring/circuit 7/b', label: null }
    ]
    const pump = component('Pump', { notes: '  Runs at 2.1 bar.\nTicks when cold. ', links: [{ ...links[0], label: ' House voltage ' }, { kind: 'signalkResource', target: 'wiring/circuit 7/b' }] })
    expect(catalog.components.get(pump)).toMatchObject({ notes: 'Runs at 2.1 bar.\nTicks when cold.', links })
    expect(catalog.components.put(pump, { revision: 1, displayName: 'Bilge pump' })).toMatchObject({ notes: 'Runs at 2.1 bar.\nTicks when cold.', links, revision: 2 })
    expect(catalog.components.put(pump, { revision: 2, links: [links[1]] }).links).toEqual([links[1]])
    expect(catalog.components.put(pump, { revision: 3, notes: ' ', links: [] })).toMatchObject({ notes: null, links: [] })
  })

  it('D110: checks the form of a link, and never whether it leads anywhere', () => {
    const pump = component('Pump')
    const put = (...links: unknown[]) => catalog.components.put(pump, { revision: 1, links })
    const path = (target: unknown) => ({ kind: 'signalkPath', target })
    const resource = (target: unknown) => ({ kind: 'signalkResource', target })
    for (const link of [path('propulsion/port'), path('vessels.self.propulsion'), path('a..b'), path('.a'), path('a.'), path('a b'), path(''), path(5), resource('waypoints'), resource('/x'), resource('waypoints/'), resource('way points/x'), { kind: 'url', target: 'https://example.com' }, 'x', null]) {
      expect(() => put(link), JSON.stringify(link)).toThrow(refused('invalidInput', 'links'))
    }
    expect(() => put(path('a.b'), resource('a/b'), { ...path('a.b'), label: 'Again' })).toThrow(/twice/)
    expect(catalog.components.get(pump).revision).toBe(1)
    expect(put(path('nothing.is.here'), resource('no-such-type/0')).links).toHaveLength(2)
  })

  it.each([
    ['a blank name', { displayName: ' ' }, 'displayName'],
    ['no location', { locationId: undefined }, 'locationId'],
    ['no system', { systemIds: [] }, 'systemIds'],
    ['systems left out', { systemIds: undefined }, 'systemIds'],
    ['an impossible installation date', { installedOn: '2027-02-30' }, 'installedOn']
  ])('D08: refuses to register with %s', (_, extra, field) => {
    expect(() => component('Pump', extra)).toThrow(refused('invalidInput', field))
    expect(count('components')).toBe(0)
  })

  it('D08: refuses a location, system or model that does not exist', () => {
    const id = randomUUID()
    expect(() => component('Pump', { locationId: id })).toThrow(refused('missingReference', 'locationId'))
    expect(() => component('Pump', { systemIds: [id] })).toThrow(refused('missingReference', 'systemIds'))
    expect(() => component('Pump', { modelId: id })).toThrow(refused('missingReference', 'modelId'))
  })

  it('D08: a parent\'s systems do not cover its child', () => {
    const engine = component('Engine')
    expect(() => component('Pump', { parentComponentId: engine, systemIds: [] })).toThrow(
      refused('invalidInput', 'systemIds')
    )
  })

  it('D08: refuses an edit that leaves an installed unit without a system or location', () => {
    const id = component('Pump')
    const before = catalog.components.get(id)
    expect(() => catalog.components.put(id, { revision: 1, systemIds: [] })).toThrow(refused('invalidInput', 'systemIds'))
    expect(() => catalog.components.put(id, { revision: 1, locationId: null })).toThrow(
      refused('invalidInput', 'locationId')
    )
    expect(catalog.components.get(id)).toEqual(before)
  })

  it('D08: replaces all memberships in one edit', () => {
    const id = component('Pump')
    const next = [system('A'), system('B')].sort()
    expect(catalog.components.put(id, { revision: 1, systemIds: [...next, next[0]] }).systemIds).toEqual(next)
  })

  it('D08: adding a model later keeps the ID and tasks, and reports it once inside the write', () => {
    const pump = component('Freshwater pump')
    const taskId = task({ target_kind: 'component', target_component_id: pump })
    const seen: unknown[] = []
    modelAssigned = (id) => seen.push([id, catalog.components.get(id).modelNumber, db.inTransaction])
    const updated = catalog.components.put(pump, { revision: 1, modelId: model('P1') })
    catalog.components.put(pump, { ...updated, displayName: 'Pump' })
    expect(seen).toEqual([[pump, 'P1', true]])
    expect(db.get('SELECT target_component_id FROM tasks WHERE id = ?', taskId)).toEqual({ target_component_id: pump })
  })

  it('D35: reports a model chosen at registration', () => {
    const seen: string[] = []
    modelAssigned = (id) => seen.push(id)
    const engine = component('Engine', { modelId: model('M1') })
    expect(seen).toEqual([engine])
  })

  it('D80: refuses to change or clear a model', () => {
    const id = component('Engine', { modelId: model('M1') })
    for (const modelId of [model('M2'), null]) {
      expect(() => catalog.components.put(id, { revision: 1, modelId })).toThrow(refused('useModelChange', 'modelId'))
    }
  })

  it('lets a retired unit\'s description be corrected', () => {
    const id = component('Pump')
    retire(id, '2026-06-01')
    expect(
      catalog.components.put(id, { revision: 2, serialNumber: 'A1', systemIds: [], installedOn: '2020-01-01' })
    ).toMatchObject({ status: 'retired', serialNumber: 'A1', systemIds: [] })
  })

  it('refuses an installation date after the removal date', () => {
    const id = component('Pump')
    retire(id, '2026-06-01')
    expect(() => catalog.components.put(id, { revision: 2, installedOn: '2026-06-02' })).toThrow(
      refused('invalidInput', 'installedOn')
    )
  })

  it('refuses a new parent for a retired unit', () => {
    const id = component('Pump')
    const engine = component('Engine')
    retire(id)
    expect(() => catalog.components.put(id, { revision: 2, parentComponentId: engine })).toThrow(
      refused('retired', 'parentComponentId')
    )
  })

  it('refuses a retired unit as a new parent', () => {
    const engine = component('Engine')
    retire(engine)
    expect(() => component('Pump', { parentComponentId: engine })).toThrow(refused('retired', 'parentComponentId'))
  })

  it('still allows edits under a parent that has since been retired', () => {
    const engine = component('Engine')
    const pump = component('Pump', { parentComponentId: engine })
    retire(engine)
    expect(catalog.components.put(pump, { ...catalog.components.get(pump), displayName: 'Raw water pump' })).toMatchObject({
      displayName: 'Raw water pump',
      parentComponentId: engine
    })
  })

  it('D58: a transfer moves the unit between assemblies and changes nothing else', () => {
    const port = component('Port Engine')
    const starboard = component('Starboard Engine')
    const alternator = component('Alternator', { parentComponentId: port })
    const before = catalog.components.get(alternator)
    catalog.components.put(alternator, { revision: 1, parentComponentId: starboard })
    expect(catalog.descendants(port)).toEqual([port])
    expect(catalog.descendants(starboard)).toEqual([starboard, alternator])
    expect(catalog.components.get(alternator)).toEqual({ ...before, revision: 2, parentComponentId: starboard })
  })
})

describe('documents', () => {
  const upload = () =>
    catalog.createUpload(
      randomUUID(),
      { title: 'Manual', type: 'manual', originalFilename: 'm.pdf', mediaType: 'application/pdf' },
      { fileKey: 'private-key', byteLength: 3, digest: 'abc' }
    )

  it('D29: keeps an external reference without any file details', () => {
    const id = external('Invoice')
    expect(catalog.documents.get(id)).toMatchObject({
      sourceKind: 'external',
      locator: 'https://example.com/Invoice',
      originalFilename: null,
      byteLength: null
    })
  })

  it('D29: refuses an external reference without a locator', () => {
    expect(() => catalog.documents.put(randomUUID(), { title: 'A', type: 'manual' })).toThrow(
      refused('invalidInput', 'locator')
    )
  })

  it('D29: refuses to create an upload through a generic write', () => {
    expect(() => catalog.documents.put(randomUUID(), { title: 'A', type: 'manual', sourceKind: 'upload' })).toThrow(
      refused('managedField', 'sourceKind')
    )
  })

  it('D29: records an upload without revealing its file key', () => {
    const created = upload()
    expect(created).toMatchObject({ sourceKind: 'upload', byteLength: 3, contentDigest: 'abc', revision: 1 })
    const seen = [created, catalog.documents.list(), core.read('shipkeeperDocuments', created.id), changes]
    expect(JSON.stringify(seen)).not.toMatch(/private-key|file_?key/i)
  })

  it('refuses unknown or missing upload metadata', () => {
    const create = (metadata: object) => catalog.createUpload(randomUUID(), metadata, { fileKey: 'k', byteLength: 1, digest: 'd' })
    expect(() => create({ title: 'A', type: 'manual', mediaType: 'x/y' })).toThrow(
      refused('invalidInput', 'originalFilename')
    )
    expect(() => create({ title: 'A', locator: 'x' })).toThrow(refused('unknownField', 'locator'))
  })

  it('D29: lets an upload\'s description be edited, but not its source', () => {
    const created = upload()
    expect(catalog.documents.put(created.id, { ...created, title: 'Engine manual' }).title).toBe('Engine manual')
    expect(() => catalog.documents.put(created.id, { revision: 2, locator: 'https://example.com' })).toThrow(
      refused('managedField', 'locator')
    )
    expect(() => catalog.documents.put(created.id, { revision: 2, byteLength: 4 })).toThrow(
      refused('managedField', 'byteLength')
    )
  })

  it('D98: names who a document is from, which an edit that leaves it out keeps and null clears', () => {
    const yard = catalog.parties.put(randomUUID(), { kind: 'organization', displayName: 'Example Yard' }).id
    const fields = { type: 'invoice', originalFilename: 'i.pdf', mediaType: 'application/pdf' }
    const stored = catalog.createUpload(randomUUID(), { ...fields, title: 'Invoice', partyId: yard }, { fileKey: 'k1', byteLength: 1, digest: 'd1' })
    const reference = catalog.documents.put(randomUUID(), { title: 'Quote', type: 'quote', locator: 'Binder', partyId: yard })
    for (const { id, partyId } of [stored, reference]) {
      expect(partyId).toBe(yard)
      expect(catalog.documents.put(id, { revision: 1, title: 'Renamed' }).partyId).toBe(yard)
      expect(catalog.documents.put(id, { revision: 2, partyId: null }).partyId).toBeNull()
    }
    expect(catalog.documents.get(external('Manual')).partyId).toBeNull()
    // Nobody who is not listed, and no document is left behind by a refusal.
    const documents = count('documents')
    expect(() => catalog.createUpload(randomUUID(), { ...fields, title: 'Bill', partyId: randomUUID() }, { fileKey: 'k2', byteLength: 1, digest: 'd2' })).toThrow(refused('missingReference', 'partyId'))
    expect(() => catalog.documents.put(reference.id, { revision: 3, partyId: randomUUID() })).toThrow(refused('missingReference', 'partyId'))
    expect(count('documents')).toBe(documents)
  })

  it('returns the file key when an upload is removed, and none for an external reference', () => {
    expect(catalog.remove('shipkeeperDocuments', upload().id, 1)).toEqual({ fileKey: 'private-key', memoId: null })
    expect(catalog.remove('shipkeeperDocuments', external('Invoice'), 1)).toEqual({ fileKey: null, memoId: null })
    expect(count('documents')).toBe(0)
  })
})

describe('document links', () => {
  it('D43: links one invoice to several tasks', () => {
    const invoice = external('Invoice')
    const tasks = [task(), task(), task(), task()]
    for (const id of tasks) catalog.link('task', id, invoice)
    expect(count('documents')).toBe(1)
    expect(tasks.flatMap((id) => catalog.linksFor('task', id)).map((l) => l.documentId)).toEqual(Array(4).fill(invoice))
  })

  it('treats a repeated link as done, and announces the owner once', () => {
    const id = model('M1')
    const manual = external('Manual')
    changes = []
    catalog.link('model', id, manual)
    catalog.link('model', id, manual)
    expect(catalog.linksFor('model', id)).toEqual([
      { ownerKind: 'model', ownerId: id, documentId: manual, section: null }
    ])
    expect(announced()).toEqual([['shipkeeperModels', id]])
  })

  it('D128: links a document to one unit, with or without a model and also once it is retired', () => {
    const [bare, twin] = [component('Windlass'), component('Other windlass', { modelId: model('M1') })]
    const [note, photo] = [external('Bolt sizes'), external('Label')]
    const before = catalog.components.get(bare).revision
    changes = []
    catalog.link('component', bare, note)
    catalog.link('component', bare, note)
    // Like the manuals of a model, so that nobody who edits the unit at the time is interrupted.
    expect(announced()).toEqual([['shipkeeperComponents', bare]])
    expect(catalog.components.get(bare)).toMatchObject({ revision: before, documentIds: [note] })
    catalog.link('component', bare, photo)
    catalog.link('component', twin, note)
    expect(catalog.linksFor('component', bare).map((l) => l.documentId)).toEqual([note, photo].sort())
    expect(catalog.linksFor('component', twin)).toEqual([{ ownerKind: 'component', ownerId: twin, documentId: note, section: null }])
    core.write(() => db.run("UPDATE components SET status = 'retired' WHERE id = ?", bare))
    catalog.unlink('component', bare, note)
    expect(catalog.components.get(bare).documentIds).toEqual([photo])
    expect(catalog.components.get(twin).documentIds).toEqual([note])
    catalog.link('component', bare, note)
    expect(catalog.components.get(bare).documentIds).toEqual([note, photo].sort())
    expect(() => catalog.link('component', bare, note, 'Page 4')).toThrow(refused('invalidInput', 'section'))
    expect(() => catalog.link('component', randomUUID(), note)).toThrow(refused('notFound'))
  })

  it('D128: takes a unit back as it was read, and an older list of its documents changes nothing', () => {
    const id = component('Windlass')
    const note = external('Bolt sizes')
    const read = catalog.components.get(id)
    catalog.link('component', id, note)
    catalog.components.put(id, { ...read, notes: 'Hums' })
    expect(catalog.components.get(id)).toMatchObject({ notes: 'Hums', documentIds: [note] })
  })

  it('D29: removing one link leaves the document and its other link', () => {
    const first = model('M1')
    const second = model('M2')
    const manual = external('Manual')
    catalog.link('model', first, manual)
    catalog.link('model', second, manual)
    changes = []
    catalog.unlink('model', first, manual)
    expect(catalog.models.get(first).manualIds).toEqual([])
    expect(catalog.models.get(second).manualIds).toEqual([manual])
    expect(catalog.documents.get(manual).title).toBe('Manual')
    expect(announced()).toEqual([['shipkeeperModels', first]])
  })

  it('keeps each cited section apart, and announces only a changed document list', () => {
    const id = template(model('M1'))
    const manual = external('Manual')
    changes = []
    catalog.link('template', id, manual, 'Page 4')
    catalog.link('template', id, manual, 'Page 9')
    catalog.unlink('template', id, manual, 'Page 4')
    expect(announced()).toEqual([['shipkeeperTemplates', id]])
    expect(catalog.linksFor('template', id).map((l) => l.section)).toEqual(['Page 9'])
    catalog.unlink('template', id, manual, 'Page 9')
    expect(announced()).toHaveLength(2)
  })

  it('refuses a section on a manual link', () => {
    expect(() => catalog.link('model', model('M1'), external('Manual'), 'Page 4')).toThrow(
      refused('invalidInput', 'section')
    )
  })

  it('reports a missing owner, document or link', () => {
    const id = model('M1')
    const manual = external('Manual')
    expect(() => catalog.link('model', randomUUID(), manual)).toThrow(refused('notFound'))
    expect(() => catalog.link('model', id, randomUUID())).toThrow(refused('notFound'))
    expect(() => catalog.unlink('model', id, manual)).toThrow(refused('notFound'))
  })
})

describe('removal', () => {
  const inUse = (references: Record<string, number>, message?: RegExp) =>
    expect.objectContaining({
      status: 409,
      code: 'inUse',
      details: expect.objectContaining({ references }),
      ...(message && { message: expect.stringMatching(message) })
    })

  it('removes an unused record and announces its absence', () => {
    const id = location('Lazarette')
    changes = []
    catalog.remove('shipkeeperLocations', id, 1)
    expect(changes).toEqual([[{ type: 'shipkeeperLocations', id, value: null, publishedByServer: false }]])
    expect(catalog.locations.find(id)).toBeNull()
  })

  it('refuses a stale revision', () => {
    const id = system('A')
    catalog.systems.put(id, { revision: 1, name: 'B' })
    expect(() => catalog.remove('shipkeeperSystems', id, 1)).toThrow(refused('staleRevision'))
  })

  it('D08: refuses a system or location in use, and says by what', () => {
    const electrical = system('Electrical')
    system('AC', electrical)
    const salon = location('Salon')
    component('Inverter 1', { systemIds: [electrical], locationId: salon })
    component('Inverter 2', { systemIds: [electrical], locationId: salon })
    task({ target_kind: 'system', target_system_id: electrical })
    changes = []
    expect(() => catalog.remove('shipkeeperSystems', electrical, 1)).toThrow(
      inUse({ systems: 1, components: 2, tasks: 1 }, /1 subordinate system, 2 components, and 1 task/)
    )
    expect(() => catalog.remove('shipkeeperLocations', salon, 1)).toThrow(inUse({ components: 2 }))
    expect(catalog.systems.get(electrical).revision).toBe(1)
    expect(changes).toEqual([])
  })

  it('refuses a model with components or recommendations', () => {
    const id = model('M1')
    component('Engine', { modelId: id })
    template(id)
    expect(() => catalog.remove('shipkeeperModels', id, 1)).toThrow(inUse({ components: 1, recommendations: 1 }))
  })

  it('D80: refuses a model whose removed recommendation still has a retired schedule', () => {
    const id = model('M1')
    definition(component('Engine'), template(id, 1))
    expect(() => catalog.remove('shipkeeperModels', id, 1)).toThrow(inUse({ retiredSchedules: 1 }))
  })

  it('removes an unused model with its links, and keeps the documents', () => {
    const id = model('M1')
    const manual = external('Manual')
    catalog.link('model', id, manual)
    const old = template(id)
    catalog.link('template', old, manual)
    core.write(() => db.run('UPDATE templates SET removed = 1 WHERE id = ?', old))
    catalog.remove('shipkeeperModels', id, 1)
    expect([count('models'), count('templates'), count('document_links'), count('documents')]).toEqual([0, 0, 0, 1])
  })

  it('D98: refuses a person while documents name them, and says how many', () => {
    const yard = catalog.parties.put(randomUUID(), { kind: 'organization', displayName: 'Example Yard' }).id
    const [first, second] = [external('Quote'), external('Invoice')]
    for (const id of [first, second]) catalog.documents.put(id, { revision: 1, partyId: yard })
    expect(() => catalog.remove('shipkeeperParties', yard, 1)).toThrow(inUse({ documents: 2 }, /2 documents/))
    catalog.documents.put(first, { revision: 2, partyId: null })
    catalog.remove('shipkeeperDocuments', second, 2)
    catalog.remove('shipkeeperParties', yard, 1)
    expect(catalog.parties.find(yard)).toBeNull()
  })

  it('D29: refuses a linked document', () => {
    const manual = external('Manual')
    const id = model('M1')
    const recommendation = template(id)
    catalog.link('model', id, manual)
    catalog.link('template', recommendation, manual, 'Page 4')
    catalog.link('template', recommendation, manual, 'Page 9')
    catalog.link('task', task(), manual)
    expect(() => catalog.remove('shipkeeperDocuments', manual, 1)).toThrow(
      inUse({ models: 1, recommendations: 1, tasks: 1 })
    )
  })

  it('D128: refuses a document of a unit, and a unit with documents, until the link is removed', () => {
    const id = component('Windlass')
    const [note, photo] = [external('Bolt sizes'), external('Label')]
    catalog.link('component', id, note)
    catalog.link('component', id, photo)
    expect(() => catalog.remove('shipkeeperDocuments', note, 1)).toThrow(inUse({ components: 1 }, /while it has 1 component\./))
    expect(() => catalog.remove('shipkeeperComponents', id, 1)).toThrow(inUse({ documents: 2 }, /while it has 2 documents of its own\./))
    expect(count('document_links')).toBe(2)
    for (const d of [note, photo]) catalog.unlink('component', id, d)
    catalog.remove('shipkeeperComponents', id, 1)
    catalog.remove('shipkeeperDocuments', note, 1)
    expect([count('components'), count('documents')]).toEqual([0, 1])
  })

  it('removes a mistaken component with its schedules', () => {
    const id = component('Mistake')
    const schedule = definition(id)
    insert('occurrences', { definition_id: schedule, due: '{}', procedure: '{}', state: 'open' })
    changes = []
    catalog.remove('shipkeeperComponents', id, 1)
    expect([count('components'), count('memberships'), count('definitions'), count('occurrences')]).toEqual([0, 0, 0, 0])
    expect(announced().sort()).toEqual([
      ['shipkeeperComponents', id],
      ['shipkeeperDefinitions', schedule]
    ])
  })

  it('refuses a component with subcomponents or tasks, and keeps its schedules', () => {
    const engine = component('Engine')
    component('Pump', { parentComponentId: engine })
    const schedule = definition(engine)
    task({ target_kind: 'component', target_component_id: engine, definition_id: schedule, state: 'completed' })
    expect(() => catalog.remove('shipkeeperComponents', engine, 1)).toThrow(inUse({ subcomponents: 1, tasks: 1 }))
    expect(count('definitions')).toBe(1)
  })

  it('D06: refuses either unit of a replacement', () => {
    const old = component('Old pump')
    const replacement = component('New pump')
    core.write(() => db.run('UPDATE components SET replaces_id = ? WHERE id = ?', old, replacement))
    expect(() => catalog.remove('shipkeeperComponents', old, 1)).toThrow(inUse({ successors: 1 }))
    expect(() => catalog.remove('shipkeeperComponents', replacement, 1)).toThrow(inUse({ predecessors: 1 }))
  })
})

describe('equipment explorer', () => {
  /** The six-unit electrical installation in docs/webapp.md. */
  const electricalInstallation = () => {
    const electrical = system('Electrical')
    const ac = system('AC Systems', electrical)
    const dc = system('DC Systems', electrical)
    const salon = location('Salon')
    const engineRoom = location('Engine Room')
    const forward = location('Forward', engineRoom)
    const inverters = [1, 2].map(() => component('Inverter', { systemIds: [ac, dc], locationId: salon }))
    const converters = [1, 2].map((n) =>
      component('DC converter', { systemIds: [dc], locationId: forward, serialNumber: `C-${n}` })
    )
    const batteries = [1, 2].map((n) => component(`Battery ${n}`, { systemIds: [dc], locationId: engineRoom }))
    return { electrical, ac, dc, salon, engineRoom, forward, inverters, converters, batteries }
  }
  const found = (query: ExploreQuery) => catalog.explore(query).items.map((unit) => unit.id)
  const total = (query: ExploreQuery) => catalog.explore(query).total

  it('D56: includes descendants and counts a unit in two systems once', () => {
    const s = electricalInstallation()
    expect([
      total({ systemId: s.electrical }),
      total({ systemId: s.dc }),
      total({ systemId: s.ac }),
      total({ locationId: s.engineRoom }),
      total({ locationId: s.forward })
    ]).toEqual([6, 6, 2, 4, 2])
  })

  it('D56: returns each unit once across pages', () => {
    const s = electricalInstallation()
    const pages = [1, 2, 3].map((page) => catalog.explore({ systemId: s.electrical, page, pageSize: 2 }))
    expect(pages.map((p) => [p.items.length, p.total])).toEqual([[2, 6], [2, 6], [2, 6]])
    expect(new Set(pages.flatMap((p) => p.items.map((unit) => unit.id))).size).toBe(6)
  })

  it('D56: intersects system and location, and follows a unit that moves', () => {
    const s = electricalInstallation()
    const [moved, kept] = s.converters as [string, string]
    expect(found({ systemId: s.dc, locationId: s.forward }).sort()).toEqual([...s.converters].sort())
    const before = catalog.components.get(moved)
    catalog.components.put(moved, { revision: 1, locationId: s.salon })
    expect(found({ systemId: s.dc, locationId: s.forward })).toEqual([kept])
    expect(catalog.components.get(moved).systemIds).toEqual(before.systemIds)
    expect(found({ locationId: s.salon, search: 'C-1' })).toEqual([moved])
  })

  it('D56: browses an assembly, searches within it and reaches the same record by location', () => {
    const modelId = model('M1')
    const port = component('Port Engine', { modelId })
    component('Starboard Engine', { modelId })
    const pump = component('Raw Water Pump', { parentComponentId: port })
    const store = location('Spares')
    const impeller = component('Impeller', { parentComponentId: pump, serialNumber: 'IMP-9', locationId: store })
    expect(found({ assemblyId: port }).sort()).toEqual([port, pump, impeller].sort())
    expect(found({ assemblyId: port, search: 'imp-9' })).toEqual([impeller])
    expect(catalog.explore({ locationId: store }).items).toEqual(catalog.explore({ assemblyId: impeller }).items)
  })

  it('D56: searches each identity field, trimmed and ignoring case', () => {
    const identity = { manufacturer: 'Écluse', modelNumber: 'QX-7', variant: 'Tropical' }
    const modelId = catalog.models.put(randomUUID(), identity).id
    const id = component('Watermaker', { modelId, serialNumber: 'SN55' })
    component('Pump')
    for (const search of [' waterMAKER ', 'éCLUSE', 'qx-7', 'TROPIC', 'sn5', 'sn55 watermaker', 'tropical ÉCLUSE maker']) expect(found({ search })).toEqual([id])
  })

  it('D110: searches the notes too and quotes them, but only where nothing else has the word', () => {
    const pump = component('Raw water pump', { notes: 'Ticks when cold. The pump was rebuilt.' })
    const old = component('Old pump', { notes: 'Ticks too' })
    retire(old)
    const { items, hiddenByStatus } = catalog.explore({ search: 'ticks PUMP' })
    expect(items).toMatchObject([{ id: pump, foundIn: [{ field: 'notes', text: 'Ticks when cold. The pump was rebuilt.' }] }])
    expect(hiddenByStatus).toEqual({ installed: 0, retired: 1 })
    expect(catalog.explore({ search: 'water' }).items[0]).not.toHaveProperty('foundIn')
    // A list that shows no notes does not find by them.
    expect(catalog.units({ search: 'ticks' })).toEqual([])
    expect(catalog.units({ search: 'pump' })).toHaveLength(2)
  })

  it('D111: finds a unit by a link, by part of its label or by its whole target, and quotes that link', () => {
    const device = randomUUID()
    const links = [
      { kind: 'signalkPath', target: 'electrical.dcdc.7.current', label: null },
      { kind: 'signalkResource', target: `wiringDevices/${device}`, label: 'Charger, DC side' },
      { kind: 'signalkResource', target: 'wiringPlans/sheet 7/b', label: null }
    ]
    const charger = component('Kestrel 900', { links, notes: 'Set to 14.2 V' })
    component('Kestrel 900 spare', { links: [{ kind: 'signalkResource', target: `wiringDevices/${randomUUID()}`, label: null }] })
    const quotes = (search: string) => catalog.explore({ search }).items.map((unit) => [unit.id, unit.foundIn])
    const found = (text: string) => [[charger, [{ field: 'links', text }]]]
    for (const search of [device, `wiringDevices/${device}`, `kestrel ${device.toUpperCase()},`, 'DC side']) expect(quotes(search), search).toEqual(found(`Charger, DC side: wiringDevices/${device}`))
    expect(quotes('electrical.dcdc.7.current')).toEqual(found('electrical.dcdc.7.current'))
    expect(quotes('sheet 7/b')).toEqual(found('wiringPlans/sheet 7/b'))
    // Of an address only the whole counts. Otherwise "wiring" finds every unit with a device there, and any number an ID by chance.
    for (const part of ['wiring', 'wiringDevices', device.slice(0, 8), 'dcdc', '7.current']) expect(quotes(part), part).toEqual([])
    expect(quotes('14.2 side')).toEqual([[charger, [{ field: 'notes', text: 'Set to 14.2 V' }, { field: 'links', text: `Charger, DC side: wiringDevices/${device}` }]]])
    // The list of units shows no links, so it does not find by them.
    expect(catalog.units({ search: device })).toEqual([])
  })

  it('D56: takes % and _ literally', () => {
    const percent = component('100% spare')
    const underscore = component('tank_a')
    component('tank b')
    expect(found({ search: '%' })).toEqual([percent])
    expect(found({ search: '_' })).toEqual([underscore])
  })

  it('D56: an empty search changes nothing', () => {
    component('Pump')
    expect(total({ search: '  ' })).toBe(1)
  })

  it('D56: shows retired units only on request', () => {
    const pump = component('Pump')
    const old = component('Old pump')
    retire(old)
    expect(found({})).toEqual([pump])
    expect(found({ status: 'retired' })).toEqual([old])
    expect(found({ status: 'all' })).toEqual([old, pump])
    // What the status leaves out is counted, so nobody takes a retired unit for one that never was (D100).
    expect(catalog.explore({ search: 'pump' })).toMatchObject({ total: 1, hiddenByStatus: { installed: 0, retired: 1 } })
    expect(catalog.explore({ search: 'pump', status: 'retired' })).toMatchObject({ total: 1, hiddenByStatus: { installed: 1, retired: 0 } })
    expect(catalog.explore({ status: 'all' }).hiddenByStatus).toEqual({ installed: 0, retired: 0 })
  })

  it('D56: orders by display name, then ID', () => {
    const twins = [component('pump'), component('Pump')].sort()
    const filter = component('Air filter')
    expect(found({})).toEqual([filter, ...twins])
  })

  it('reports a branch that does not exist', () => {
    for (const key of ['systemId', 'locationId', 'assemblyId']) {
      expect(() => catalog.explore({ [key]: randomUUID() })).toThrow(refused('notFound'))
    }
  })

  it('refuses an impossible page', () => {
    expect(() => catalog.explore({ page: 0 })).toThrow(refused('invalidInput', 'page'))
    expect(() => catalog.explore({ pageSize: 501 })).toThrow(refused('invalidInput', 'pageSize'))
  })

  it('D05: lists an assembly\'s members, including itself', () => {
    const engine = component('Port Engine')
    const pump = component('Raw water pump', { parentComponentId: engine })
    const impeller = component('Impeller', { parentComponentId: pump })
    expect(catalog.descendants(engine)).toEqual([engine, pump, impeller])
    expect(catalog.descendants(impeller)).toEqual([impeller])
  })
})
