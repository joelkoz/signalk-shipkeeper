// Which documents are listed, and what the choice of types offers (D96).
import { describe, expect, it, vi } from 'vitest'
import { chosenTypes, hasType, isListed, showing, typeChoices } from '../src/views/documents/filters'

// The router reads the address when it loads.
vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { hash: '' } }, sessionStorage: { getItem: () => null }, document: { cookie: '' } })
})
const { link, match } = await import('../src/app/router')

const doc = (title: string, type: string) => ({ title, type, originalFilename: null, locator: 'Binder 2', documentRevision: null })
const documents = [doc('Pump invoice', 'invoice'), doc('Yard invoice', 'Invoice'), doc('Pump manual', 'manual'), doc('Pump quote', 'email, letter')]
const titles = (filters: Parameters<typeof isListed>[1]) => documents.filter((d) => isListed(d, filters)).map((d) => d.title)

describe('the documents listed', () => {
  it('match every word and any of the types, however they are spelled', () => {
    expect(titles({})).toHaveLength(4)
    expect(titles({ type: [] })).toHaveLength(4)
    expect(titles({ type: ['INVOICE'] })).toEqual(['Pump invoice', 'Yard invoice'])
    expect(titles({ type: ['Invoice', 'Manual'], search: ' pump  binder' })).toEqual(['Pump invoice', 'Pump manual'])
    expect(titles({ type: ['Manual'], search: 'yard' })).toEqual([])
    expect(titles({ type: ['Survey'] })).toEqual([])
    expect(hasType({ type: 'email, letter' }, ['Email'])).toBe(false)
  })
  it('keep the filters that show a new document, and drop those that would hide it', () => {
    const filters = { type: ['Invoice'], search: 'pump' }
    expect(showing(doc('Pump bill', 'invoice'), filters)).toEqual(filters)
    expect(showing(doc('Pump photo', 'photo'), filters)).toEqual({ search: 'pump' })
    expect(showing(doc('Hull bill', 'invoice'), filters)).toEqual({ type: ['Invoice'] })
  })
})

describe('the types offered', () => {
  it('are those in use, each once, with how many the search text finds', () => {
    expect(typeChoices(documents, undefined).map((c) => [c.name, c.count])).toEqual([['Email, letter', 1], ['Invoice', 2], ['Manual', 1]])
    expect(typeChoices(documents, 'yard').map((c) => [c.name, c.count])).toEqual([['Invoice', 1]])
    expect(typeChoices(documents, 'nothing')).toEqual([])
  })
  it('include a chosen one that finds nothing, so that it can be taken back', () => {
    expect(typeChoices(documents, 'yard', ['manual', 'survey']).map((c) => [c.name, c.count])).toEqual([['Invoice', 1], ['Manual', 0], ['Survey', 0]])
  })
  it('say which of the chosen ones no document has', () => {
    expect(chosenTypes(documents, ['INVOICE', 'invoice', 'survey'])).toEqual([
      { key: 'invoice', name: 'Invoice', used: true },
      { key: 'survey', name: 'Survey', used: false }
    ])
  })
})

it('keeps types with any characters apart in the address', () => {
  const type = ['Email, letter', 'R&D = 100% #1?', 'Überprüfung + Prüfung']
  expect(match(link('documents', { search: 'a', type }))).toEqual({ name: 'documents', params: {}, search: { search: 'a', type } })
  expect(link('documents', { type: [] })).toBe('#/documents')
  expect(match('#/documents?type=')).toEqual({ name: 'documents', params: {}, search: {} })
  expect(match('#/documents?type=Invoice')?.search).toEqual({ type: ['Invoice'] })
})
