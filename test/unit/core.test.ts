import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Change, Core } from '../../src/service/core.js'
import { Database } from '../../src/storage/database.js'

let db: Database
let core: Core
let changes: Change[][]
beforeEach(() => {
  db = new Database(':memory:')
  core = new Core(db, { now: () => new Date('2027-01-02T00:30:00Z'), timeZone: () => 'America/New_York' })
  core.registerReader('shipkeeperSystems', (id) => db.get('SELECT * FROM systems WHERE id = ?', id) ?? null)
  changes = []
  core.onChanges((c) => changes.push(c))
})
afterEach(() => db.close())

const add = (id: string) => {
  db.run('INSERT INTO systems (id, name) VALUES (?, ?)', id, id)
  core.touch('shipkeeperSystems', id)
}
const ann = { principal: 'ann' }
const count = () => db.get('SELECT count(*) AS n FROM systems')!.n

it('uses the server calendar for the vessel date', () => {
  expect(core.vesselDate()).toBe('2027-01-01')
})

describe('change events', () => {
  it('announces a write once, after commit, with the final value', () => {
    core.write(() => {
      add('a')
      core.bump('shipkeeperSystems', 'a')
      core.bump('shipkeeperSystems', 'a')
      expect(changes).toEqual([])
    })
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject([{ type: 'shipkeeperSystems', id: 'a', value: { revision: 3 } }])
  })

  it('announces nothing for a failed write, and nothing left over in the next', () => {
    expect(() =>
      core.write(() => {
        add('a')
        throw new Error('stop')
      })
    ).toThrow('stop')
    expect(changes).toEqual([])
    core.write(() => add('b'))
    expect(changes.flat().map((c) => c.id)).toEqual(['b'])
  })

  it('announces nothing for a preview', () => {
    core.preview(() => add('a'))
    expect(count()).toBe(0)
    core.write(() => add('b'))
    expect(changes.flat().map((c) => c.id)).toEqual(['b'])
  })

  it('marks the record the server publishes itself, and still tells internal listeners', () => {
    core.writeFromResourceApi('shipkeeperSystems', 'a', () => {
      add('a')
      add('b')
    })
    expect(changes.flat().map((c) => [c.id, c.publishedByServer])).toEqual([['a', true], ['b', false]])
  })
})

describe('receipts', () => {
  const create = (input: object, caller = ann) =>
    core.once(caller, 'createSystem', 'request-1', input, () => {
      const id = core.newId()
      add(id)
      return { id }
    })

  it('returns the original result for an identical retry, whatever the key order', () => {
    const first = create({ a: 1, b: { c: 2, d: undefined } })
    expect(create({ b: { c: 2 }, a: 1 })).toEqual(first)
    expect(count()).toBe(1)
    expect(changes).toHaveLength(1)
  })

  it('refuses a different payload under the same request ID', () => {
    create({ a: 1 })
    expect(() => create({ a: 2 })).toThrow(expect.objectContaining({ status: 409, code: 'requestIdReused' }))
    expect(count()).toBe(1)
  })

  it('keeps one caller from seeing another caller\'s receipt', () => {
    expect(create({ a: 1 })).not.toEqual(create({ a: 1 }, { principal: 'ben' }))
  })

  it('keeps no receipt for a write that failed', () => {
    expect(() =>
      core.once(ann, 'createSystem', 'request-1', {}, () => {
        throw new Error('stop')
      })
    ).toThrow('stop')
    expect(create({})).toHaveProperty('id')
  })
})

it('rejects a stale revision and reports the current one', () => {
  core.write(() => add('a'))
  core.write(() => core.bump('shipkeeperSystems', 'a'))
  expect(() => core.expect('shipkeeperSystems', 'a', 1)).toThrow(
    expect.objectContaining({ code: 'staleRevision', details: expect.objectContaining({ currentRevision: 2 }) })
  )
  core.expect('shipkeeperSystems', 'a', 2)
  expect(() => core.expect('shipkeeperSystems', 'zz', 1)).toThrow(expect.objectContaining({ status: 404 }))
})
