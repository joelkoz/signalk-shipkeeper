// Which documents are listed, and what the choice of types offers (D96), or of people (D98).
import { describe, expect, it, vi } from 'vitest'
import { NOBODY, chosenTypes, hasType, isListed, personCounts, showing, typeChoices, whyLeftOut } from '../src/views/documents/filters'

// The router reads the address when it loads.
vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { hash: '' } }, sessionStorage: { getItem: () => null }, document: { cookie: '' } })
})
const { link, match } = await import('../src/app/router')

const doc = (title: string, type: string, partyId: string | null = null) => ({ title, type, partyId, originalFilename: null, locator: 'Binder 2', documentRevision: null })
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
    expect(typeChoices(documents, {}).map((c) => [c.name, c.count])).toEqual([['Email, letter', 1], ['Invoice', 2], ['Manual', 1]])
    expect(typeChoices(documents, { search: 'yard' }).map((c) => [c.name, c.count])).toEqual([['Invoice', 1]])
    expect(typeChoices(documents, { search: 'nothing' })).toEqual([])
  })
  it('include a chosen one that finds nothing, so that it can be taken back', () => {
    expect(typeChoices(documents, { search: 'yard' }, ['manual', 'survey']).map((c) => [c.name, c.count])).toEqual([['Invoice', 1], ['Manual', 0], ['Survey', 0]])
  })
  it('say which of the chosen ones no document has', () => {
    expect(chosenTypes(documents, ['INVOICE', 'invoice', 'survey'])).toEqual([
      { key: 'invoice', name: 'Invoice', used: true },
      { key: 'survey', name: 'Survey', used: false }
    ])
  })
})

describe('the person', () => {
  const named = [doc('Pump invoice', 'invoice', 'yard'), doc('Pump quote', 'quote', 'yard'), doc('Hull invoice', 'invoice', 'diver'), doc('Pump manual', 'manual')]
  const found = (filters: Parameters<typeof isListed>[1]) => named.filter((d) => isListed(d, filters)).map((d) => d.title)
  it('combines with the text and the types, and finds documents that name nobody', () => {
    expect(found({ person: 'yard' })).toEqual(['Pump invoice', 'Pump quote'])
    expect(found({ person: 'yard', type: ['Invoice'], search: 'pump' })).toEqual(['Pump invoice'])
    expect(found({ person: NOBODY })).toEqual(['Pump manual'])
    expect(found({ person: 'someone else' })).toEqual([])
  })
  it('is offered with how many the other filters find, and narrows what the types count', () => {
    expect([...personCounts(named, {})].sort()).toEqual([['diver', 1], [NOBODY, 1], ['yard', 2]])
    expect([...personCounts(named, { type: ['invoice'], search: 'pump' })].sort()).toEqual([['diver', 0], [NOBODY, 0], ['yard', 1]])
    expect(personCounts([], {}).get(NOBODY)).toBe(0)
    expect(typeChoices(named, { person: 'yard' }).map((c) => [c.name, c.count])).toEqual([['Invoice', 1], ['Quote', 1]])
  })
  it('goes when it would hide a new document, and the list says why another is left out', () => {
    expect(showing(doc('Bill', 'invoice'), { person: 'yard', type: ['Invoice'] })).toEqual({ type: ['Invoice'] })
    expect(showing(doc('Bill', 'invoice', 'yard'), { person: 'yard' })).toEqual({ person: 'yard' })
    expect(whyLeftOut(named[0]!, { person: 'diver' })).toBe('names someone else')
    expect(whyLeftOut(named[0]!, { person: NOBODY })).toBe('names someone')
    expect(whyLeftOut(named[3]!, { person: 'yard' })).toBe('names nobody')
    expect(whyLeftOut(named[0]!, { person: 'yard', search: 'hull' })).toBe('does not match the search')
    expect(whyLeftOut(named[0]!, { person: 'yard', type: ['Manual'] })).toBe('has another type')
  })
  it('stays in the address', () => {
    expect(match(link('documents', { person: 'yard', type: ['Invoice'] }))?.search).toEqual({ person: 'yard', type: ['Invoice'] })
    expect(match(link('document', { id: 'd', person: NOBODY }))).toEqual({ name: 'document', params: { id: 'd' }, search: { person: NOBODY } })
  })
})

it('keeps types with any characters apart in the address', () => {
  const type = ['Email, letter', 'R&D = 100% #1?', 'Überprüfung + Prüfung']
  expect(match(link('documents', { search: 'a', type }))).toEqual({ name: 'documents', params: {}, search: { search: 'a', type } })
  expect(link('documents', { type: [] })).toBe('#/documents')
  expect(match('#/documents?type=')).toEqual({ name: 'documents', params: {}, search: {} })
  expect(match('#/documents?type=Invoice')?.search).toEqual({ type: ['Invoice'] })
})
