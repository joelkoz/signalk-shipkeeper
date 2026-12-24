// Markdown texts that can be edited, with every version kept (D112, D113).
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OPERATIONS } from '../../src/api/operations.js'
import { perform } from '../../src/api/http.js'
import { checkArguments, checkResponse } from '../../src/api/validate.js'
import type { Caller } from '../../src/service/core.js'
import { type Agent, startAgent } from './mcp-agent.js'
import { Boat, ann } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => void (boat = new Boat('2027-01-15T12:00:00Z')))
afterEach(() => {
  boat.services.texts.stop()
  boat.dispose()
  expect(boat.errors).toEqual([])
})

const digest = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex')
const run = async (id: string, args: Record<string, unknown>, caller: Caller = ann): Promise<any> => {
  const operation = OPERATIONS.find((o) => o.id === id)!
  const { content, ...given } = operation.upload ? args : { ...args, content: undefined, ...('content' in args ? { content: args.content } : {}) }
  const all = Object.fromEntries(Object.entries({ ...(operation.once ? { requestId: randomUUID() } : {}), ...given, ...(operation.upload || content === undefined ? {} : { content }) }).filter(([, v]) => v !== undefined))
  checkArguments(operation, all)
  const answer = await perform(operation, boat.services, caller, all, operation.upload ? (async function* () { yield Buffer.from(content as string) })() : undefined)
  if (!operation.download) checkResponse(operation, answer)
  return answer
}
const refusal = (promise: Promise<unknown>) => promise.then(() => expect.fail('was not refused'), (error) => error)
const add = async (content: string | Uint8Array, more: Record<string, unknown> = {}) => {
  const documentId = (more.documentId as string) ?? randomUUID()
  return run('uploadDocument', { title: 'Notes', type: 'owner notes', originalFilename: 'notes.md', mediaType: 'text/markdown', ...more, documentId, content })
}
const textOf = async (documentId: string) => {
  const { content } = await run('downloadDocument', { documentId })
  return (Buffer.isBuffer(content) ? content : await buffer(content)).toString()
}
const uploads = () => readdirSync(join(boat.dir, 'uploads'))

describe('uploading Markdown (D113)', () => {
  it('keeps the text in the database, read only unless the caller says otherwise', async () => {
    const text = '# Notes\r\n\r\nGröße 5 ½ in\n'
    const kept = await add(text)
    expect(kept).toMatchObject({ sourceKind: 'memo', readOnly: true, byteLength: Buffer.byteLength(text), contentDigest: digest(text), available: true })
    expect(uploads()).toEqual([])
    expect(await textOf(kept.id)).toBe(text)
    expect(await add(text, { readOnly: false, mediaType: 'text/plain' })).toMatchObject({ sourceKind: 'memo', readOnly: false })
    expect(await add(text, { readOnly: true })).toMatchObject({ readOnly: true })
  })

  it.each([
    ['another kind of file', 'x', { originalFilename: 'n.txt', mediaType: 'text/plain' }],
    ['another encoding', new Uint8Array([0x23, 0x20, 0xe9]), {}],
    ['more than 1 MB', 'x'.repeat(1024 * 1024 + 1), {}]
  ])('stores %s as a file, which cannot be edited', async (_, content, more) => {
    expect(await add(content, more)).toMatchObject({ sourceKind: 'upload', memoId: null, readOnly: null })
    const refused = await refusal(add(content, { ...more, readOnly: false }))
    expect([refused.status, refused.code]).toEqual([400, 'notEditable'])
    expect(uploads()).toHaveLength(1)
  })

  it('gives back the same document when an upload is repeated, also after the text was edited', async () => {
    const first = await add('One', { readOnly: false })
    const again = () => add('One', { documentId: first.id, readOnly: false })
    expect(await again()).toEqual(first)
    await run('editMemo', { memoId: first.memoId, expectedRevision: 1, content: 'Two' })
    expect(await again()).toMatchObject({ id: first.id, contentDigest: digest('Two') })
    expect((await refusal(add('Three', { documentId: first.id }))).code).toBe('alreadyExists')
    expect(uploads()).toEqual([])
  })

  it('switches read only as an ordinary edit, and only for a text', async () => {
    const { documents } = boat.services.catalog
    const { id, memoId } = await add('Text')
    expect((await refusal(run('editMemo', { memoId, expectedRevision: 1, content: 'New' }))).code).toBe('readOnly')
    documents.put(id, { revision: 1, readOnly: false })
    // As a client from before this field, or one that sends everything back as it was read.
    documents.put(id, { revision: 2, title: 'Renamed' })
    documents.put(id, { ...documents.get(id), type: 'log' })
    expect(documents.get(id)).toMatchObject({ readOnly: false, title: 'Renamed', type: 'log', revision: 4 })
    await run('editMemo', { memoId, expectedRevision: 1, content: 'New' })
    documents.put(id, { revision: 4, readOnly: true })
    expect((await refusal(run('editMemo', { memoId, expectedRevision: 2, content: 'Newer' }))).code).toBe('readOnly')
    expect(() => documents.put(id, { revision: 5, readOnly: null })).toThrow(/true or false/)
    expect(() => documents.put(randomUUID(), { title: 'Binder', type: 'manual', locator: 'Shelf', readOnly: false })).toThrow(/can be edited/)
  })

  it('deletes the text and all its versions with the document', async () => {
    const { id, memoId } = await add('Text', { readOnly: false })
    await run('editMemo', { memoId, expectedRevision: 1, content: 'New' })
    boat.services.remove('shipkeeperDocuments', id, 1)
    const { db } = boat.services.core
    expect([db.get('SELECT count(*) AS n FROM memos')!.n, db.get('SELECT count(*) AS n FROM memo_revisions')!.n]).toEqual([0, 0])
    expect((await refusal(run('readMemo', { memoId }))).status).toBe(404)
  })
})

describe('editing (D112)', () => {
  const agent: Caller = { principal: 'ann', agent: true }

  it('adds a version with who, when and why, and never changes an earlier one', async () => {
    const { id, memoId } = await add('First', { readOnly: false })
    boat.at('2027-01-16T08:00:00Z')
    expect(await run('editMemo', { memoId, expectedRevision: 1, content: 'Second', comment: ' After the test ' }, agent)).toEqual({ memoId, revision: 2 })
    expect(await run('listMemoRevisions', { memoId })).toMatchObject([
      { revision: 2, savedAt: '2027-01-16T08:00:00.000Z', savedBy: 'ann', byAgent: true, comment: 'After the test', contentDigest: digest('Second') },
      { revision: 1, savedAt: '2027-01-15T12:00:00.000Z', savedBy: 'ann', byAgent: false, comment: null }
    ])
    expect(await run('readMemo', { memoId, revision: 1 })).toMatchObject({ content: 'First', revision: 1, latestRevision: 2, shown: expect.stringContaining('The latest is 2') })
    expect(boat.services.catalog.documents.get(id)).toMatchObject({ revision: 1, contentDigest: digest('Second') })
    expect(boat.services.memos.save(ann, memoId, 2, { content: 'Second' })).toEqual({ memoId, revision: 2 })
  })

  it('refuses a save that started from an older version, and tells other clients of one that worked', async () => {
    const { id, memoId } = await add('First', { readOnly: false })
    const changed: string[] = []
    boat.services.core.onChanges((changes) => changed.push(...changes.map((c) => c.id)))
    await run('editMemo', { memoId, expectedRevision: 1, content: 'Mine' })
    const refused = await refusal(run('editMemo', { memoId, expectedRevision: 1, content: 'Theirs' }))
    expect([refused.status, refused.code, refused.details]).toEqual([409, 'staleRevision', { memoId, expectedRevision: 1, currentRevision: 2 }])
    expect(await textOf(id)).toBe('Mine')
    expect(changed).toEqual([id])
  })

  it('replaces passages, all or none', async () => {
    const { id, memoId } = await add('- Pump 41 V\n- Fuse 3 A\n- Fuse 5 A\n', { readOnly: false })
    const edit = (...edits: Array<[string, string]>) => run('editMemo', { memoId, expectedRevision: 1, edits: edits.map(([oldText, newText]) => ({ oldText, newText })) })
    for (const [edits, field, why] of [
      [[['Pump', 'Motor'], ['Fuse', 'Breaker']], 'edits.1.oldText', /more than once/],
      [[['Pump', 'Motor'], ['Relay', 'x']], 'edits.1.oldText', /not found/]
    ] as const) {
      const refused = await refusal(edit(...(edits as never as Array<[string, string]>)))
      expect([refused.status, refused.code]).toEqual([400, 'editNotApplied'])
      expect(refused.fields[field]).toMatch(why)
    }
    expect((await refusal(run('editMemo', { memoId, expectedRevision: 1 }))).fields).toHaveProperty('content')
    expect((await refusal(run('editMemo', { memoId, expectedRevision: 1, content: ' \n' }))).fields).toHaveProperty('content')
    expect(await textOf(id)).toContain('Pump 41 V')
    // The second one finds what the first one wrote, and a $ is nothing special.
    await edit(['Pump 41 V', 'Pump $& 24 V'], ['24 V\n', '24 V, steady\n'])
    expect(await textOf(id)).toBe('- Pump $& 24 V, steady\n- Fuse 3 A\n- Fuse 5 A\n')
  })

  it('finds passages that overlap each other', () => {
    const memoId = boat.services.core.write(() => {
      const id = boat.services.memos.create(ann, 'aaa')
      boat.services.catalog.createUpload(randomUUID(), { title: 'a', type: 'a', originalFilename: 'a.md', mediaType: 'text/markdown' }, { memoId: id, readOnly: false })
      return id
    })
    expect(() => boat.services.memos.save(ann, memoId, 1, { edits: [{ oldText: 'aa', newText: 'b' }] })).toThrow(/could not be replaced/)
  })

  it('keeps a change of the formatting apart from the change that somebody made', async () => {
    const { memoId } = await add('* one', { readOnly: false })
    expect(await run('editMemo', { memoId, expectedRevision: 1, content: '- one\n- two', tidied: '- one' })).toEqual({ memoId, revision: 3 })
    expect((await run('listMemoRevisions', { memoId })).map((r: any) => [r.revision, r.formattingOnly])).toEqual([[3, false], [2, true], [1, false]])
    expect(await run('editMemo', { memoId, expectedRevision: 3, content: 'x', tidied: '- one\n- two' })).toEqual({ memoId, revision: 4 })
  })

  it('saves once when a request is repeated', async () => {
    const { memoId } = await add('First', { readOnly: false })
    const args = { memoId, expectedRevision: 1, content: 'Second', requestId: randomUUID() }
    expect(await run('editMemo', args)).toEqual(await run('editMemo', args))
    expect(await run('listMemoRevisions', { memoId })).toHaveLength(2)
  })
})

describe('reading', () => {
  it('searches and reads the present text, and exports it', async () => {
    const { id, memoId } = await add('The flange leaks', { readOnly: false })
    await run('editMemo', { memoId, expectedRevision: 1, content: 'The gasket leaks' })
    const found = async (search: string) => (await run('searchEverything', { search })).documents?.total ?? 0
    expect([await found('gasket'), await found('flange')]).toEqual([1, 0])
    expect(await run('readDocument', { documentId: id })).toMatchObject({ memo: { memoId, revision: 2, readOnly: false }, pages: [{ text: 'The gasket leaks' }] })
    expect((await run('findInDocument', { documentId: id, search: 'gasket' })).total).toBe(1)
    expect((await refusal(run('viewDocument', { documentId: id }))).code).toBe('documentHasNoPicture')
  })

  it('gives an agent a long text in parts that make up exactly the text', async () => {
    const text = Array.from({ length: 3000 }, (_, i) => `Line ${i}\r\n`).join('')
    const { memoId } = await add(text)
    expect((await run('readMemo', { memoId })).content).toBe(text)
    let [all, from, rounds] = ['', 1, 0]
    while (from) {
      const answer = await run('readMemo', { memoId, from }, { principal: 'ann', agent: true })
      expect(answer.content.length).toBeLessThanOrEqual(40_000)
      all += answer.content
      from = Number(/ask from part (\d+)/.exec(answer.shown)?.[1] ?? 0)
      rounds++
    }
    expect(all).toBe(text)
    expect(rounds).toBeGreaterThan(0)
    expect((await refusal(run('readMemo', { memoId, from: 99 }))).fields).toHaveProperty('from')
  })
})

describe('over MCP', () => {
  let client: Agent
  beforeEach(async () => void (client = await startAgent(() => boat.services)))
  afterEach(() => client.close())

  it('writes a document as text, reads it, and changes a passage', async () => {
    const documentId = randomUUID()
    const about = { documentId, title: 'Log', type: 'owner notes', originalFilename: 'log.md', mediaType: 'text/markdown' }
    expect((await client.refusal('upload_document', { ...about, text: 'a', contentBase64: 'YQ==' })).fields).toHaveProperty('text')
    expect((await client.refusal('upload_document', about)).fields).toHaveProperty('contentBase64')
    await client.call('upload_document', { ...about, text: '# Größe\n\nTank 1', readOnly: false })
    const { memo, pages } = await client.call('read_document', { documentId })
    expect(pages[0].text).toBe('# Größe\n\nTank 1')
    await client.call('edit_memo', { requestId: randomUUID(), memoId: memo.memoId, expectedRevision: memo.revision, edits: [{ oldText: 'Tank 1', newText: 'Tank 2' }], comment: 'Wrong tank' })
    const { items } = await client.call('list_memo_revisions', { memoId: memo.memoId })
    expect(items.map((r: any) => [r.byAgent, r.comment])).toEqual([[true, 'Wrong tank'], [true, null]])
    expect((await client.call('list_documents')).items[0]).toMatchObject({ editable: true })
    expect(client.errors).toEqual([])
  })

  it('offers no way to write to an account that may only read', async () => {
    const reader = await startAgent(() => boat.services, { write: false })
    const { memoId } = await add('Text', { readOnly: false })
    expect((await reader.call('read_memo', { memoId })).content).toBe('Text')
    await expect(reader.call('edit_memo', { requestId: randomUUID(), memoId, expectedRevision: 1, content: 'x' })).rejects.toThrow()
    expect(boat.services.memos.read(memoId).revision).toBe(1)
    await reader.close()
  })
})

it('leaves files that are not Markdown where they are', async () => {
  const { id } = await add('plain', { originalFilename: 'n.txt', mediaType: 'text/plain' })
  const { path } = boat.services.storedFile(id)
  expect(existsSync(path)).toBe(true)
  writeFileSync(path, 'plain')
  expect(await textOf(id)).toBe('plain')
})
