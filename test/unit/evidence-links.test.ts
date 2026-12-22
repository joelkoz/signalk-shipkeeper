// Which documents an undo unlinks (D27): those that support the completion, not
// those that were linked to the task before the work was done (D89).
import { afterEach, beforeEach, expect, it } from 'vitest'
import { type Services, createServices } from './harness.js'

const ann = { principal: 'ann' }
let s: Services
let task: string
const docs: Record<string, string> = {}
beforeEach(() => {
  s = createServices()
  for (const title of ['before', 'invoice', 'after', 'other']) {
    docs[title] = s.id()
    s.catalog.documents.put(docs[title], { title, type: 'photo', locator: 'Binder' })
  }
  task = s.id()
  s.tasks.put(task, { title: 'Stop the leak', target: { kind: 'vessel' } })
  s.catalog.link('task', task, docs.before!)
})
afterEach(() => {
  expect(s.errors).toEqual([])
  s.close()
})
const revision = () => s.tasks.get(task).revision
const complete = (...titles: string[]) =>
  s.tasks.complete(ann, task, revision(), { dateQuality: 'unknown', documentIds: titles.map((t) => docs[t]!) })
const linked = () => s.tasks.get(task).documentIds.map((id) => Object.keys(docs).find((t) => docs[t] === id)).sort()

it('keeps a document linked before the work was done, and unlinks its evidence', () => {
  complete('invoice')
  s.catalog.link('task', task, docs.after!)
  expect(linked()).toEqual(['after', 'before', 'invoice'])
  s.tasks.undo(task, revision())
  expect(linked()).toEqual(['before'])
  expect(s.catalog.documents.get(docs.invoice!).title).toBe('invoice')
})

it('keeps an earlier link that the completion names again', () => {
  complete('before', 'invoice')
  s.tasks.undo(task, revision())
  expect(linked()).toEqual(['before'])
})

it('a correction replaces the list shown, and an undo after it still knows which came first', () => {
  complete('invoice')
  s.tasks.correct(ann, task, revision(), { documentIds: [docs.before!, docs.other!] })
  expect(linked()).toEqual(['before', 'other'])
  expect(s.tasks.get(task).evidenceIds).toEqual([docs.other])
  s.tasks.undo(task, revision())
  expect(linked()).toEqual(['before'])
  // Leaving it out of a correction unlinks it, as anyone can see in the list.
  complete('invoice')
  s.tasks.correct(ann, task, revision(), { documentIds: [docs.invoice!] })
  s.tasks.undo(task, revision())
  expect(linked()).toEqual([])
})

it('counts every document of past work as evidence', () => {
  const id = s.id()
  s.tasks.backfill(ann, { id, title: 'Polish', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown', documentIds: [docs.invoice!] } })
  expect(s.tasks.get(id).evidenceIds).toEqual([docs.invoice])
})

it('D89: links what a new task or follow-up names in the same write, or adds nothing', () => {
  const [id, next, bad] = [s.id(), s.id(), s.id()]
  s.tasks.put(id, { title: 'Patch the hose', target: { kind: 'vessel' }, documentIds: [docs.before!, docs.before!] })
  expect(s.tasks.get(id)).toMatchObject({ documentIds: [docs.before], evidenceIds: [], revision: 1 })
  s.tasks.complete(ann, id, 1, { dateQuality: 'unknown' })
  expect(s.tasks.get(id).documentIds).toEqual([docs.before])
  s.tasks.followUp(id, { id: next, title: 'Patch it again', documentIds: [docs.after!] })
  expect(s.tasks.get(next)).toMatchObject({ documentIds: [docs.after], evidenceIds: [] })
  expect(() => s.tasks.put(bad, { title: 'Broken', target: { kind: 'vessel' }, documentIds: [docs.after!, s.id()] })).toThrow('No document with this ID')
  expect(() => s.tasks.get(bad)).toThrow()
})

it('D89: takes a task back as it was read, but refuses another list of documents instead of ignoring it', () => {
  const { documentIds } = s.tasks.get(task)
  s.tasks.put(task, { revision: revision(), notes: 'Drips', documentIds })
  expect(s.tasks.get(task).notes).toBe('Drips')
  for (const other of [[], [docs.other!], [docs.before!, docs.other!]]) {
    expect(() => s.tasks.put(task, { revision: revision(), documentIds: other })).toThrow('Link or unlink documents one at a time')
  }
  expect(linked()).toEqual(['before'])
})
