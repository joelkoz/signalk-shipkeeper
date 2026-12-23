import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { operationIntent, perform } from '../src/api/saving'
import { type Follower, withFollowers } from '../src/views/documents/following'

interface Stored {
  partyId: string | null
  revision: number
}
let documents: Record<string, Stored>
let written: string[]
/** What happens to a write of one document: refused, or its answer lost before or after it was stored. */
let trouble: Record<string, 'refused' | 'lostBefore' | 'lostAfter'>
let service: (() => Response)[]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
beforeEach(() => {
  documents = { a: { partyId: 'robin', revision: 1 }, b: { partyId: 'robin', revision: 4 } }
  written = []
  trouble = {}
  service = [() => json({ id: 't1' })]
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const id = /shipkeeperDocuments\/(\w+)$/.exec(url)?.[1]
    if (!id) {
      written.push('service')
      return service.shift()!()
    }
    const now = documents[id]
    if (init.method !== 'PUT') return now ? json({ id, ...now }) : json({}, 404)
    const body = JSON.parse(init.body as string)
    const problem = trouble[id]
    delete trouble[id]
    if (problem === 'refused') return json({ code: 'forbidden', message: 'No' }, 403)
    if (problem !== 'lostBefore') {
      expect(body).toEqual({ revision: now!.revision, partyId: body.partyId })
      documents[id] = { partyId: body.partyId, revision: now!.revision + 1 }
      written.push(id)
    }
    if (problem) throw new TypeError('Failed to fetch')
    return json({})
  })
})
afterEach(() => vi.unstubAllGlobals())

const followers: Follower[] = ['a', 'b'].map((id) => ({ id, title: id, given: 'robin' }))
const env = { reconnected: async () => {}, identity: async () => 'user:writer', onStatus: () => {} }
const save = (performerId: string | null, along = followers) =>
  perform(withFollowers(operationIntent('completeTask', { taskId: 't1', expectedRevision: 1, completion: { serviceDate: null, dateQuality: 'unknown' } }), along, performerId), env, 'user:writer')
const people = () => Object.values(documents).map((d) => d.partyId)

describe('documents that go along with who did the work (D98)', () => {
  it.each(['sam', null])('all follow, once the service itself is saved (%s)', async (performerId) => {
    expect(await save(performerId)).toEqual({ result: { id: 't1' }, missed: [] })
    expect(written[0]).toBe('service')
    expect(people()).toEqual([performerId, performerId])
  })
  it('writes nothing for one that is right already, was changed by someone, or is gone', async () => {
    expect((await save('robin')).missed).toEqual([])
    expect(written).toEqual(['service'])
    documents.a!.partyId = 'yard'
    delete documents.b
    service = [() => json({ id: 't1' })]
    expect((await save('sam')).missed).toEqual([])
    expect(documents).toEqual({ a: { partyId: 'yard', revision: 1 } })
  })
  it('names every one that could not be changed, and changes the rest', async () => {
    trouble = { a: 'refused' }
    expect((await save('sam')).missed.map((f) => f.id)).toEqual(['a'])
    expect(people()).toEqual(['robin', 'sam'])
    service = [() => json({ id: 't1' })]
    documents.b!.partyId = 'robin'
    trouble = { a: 'refused', b: 'refused' }
    expect((await save('sam')).missed.map((f) => f.id)).toEqual(['a', 'b'])
  })
  it('finds out what happened when an answer is lost', async () => {
    trouble = { a: 'lostBefore', b: 'lostAfter' }
    expect((await save('sam')).missed).toEqual([])
    expect(people()).toEqual(['sam', 'sam'])
    expect(written.filter((w) => w === 'b')).toHaveLength(1)
  })
  it('follows after the answer to the service itself was lost', async () => {
    service = [() => { throw new TypeError('Failed to fetch') }, () => json({ id: 't1' })]
    expect(await save('sam')).toEqual({ result: { id: 't1' }, missed: [] })
    expect(people()).toEqual(['sam', 'sam'])
  })
  it('leaves every document alone when the service is refused', async () => {
    service = [() => json({ code: 'staleRevision', message: 'Changed' }, 409)]
    await expect(save('sam')).rejects.toMatchObject({ code: 'staleRevision' })
    expect(people()).toEqual(['robin', 'robin'])
  })
})
