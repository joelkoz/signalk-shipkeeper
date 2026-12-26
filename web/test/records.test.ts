// The rules behind the history and document forms, apart from how they look.
import { describe, expect, it } from 'vitest'
import type { Completion, Task } from '../src/api/types'
import { mergeList } from '../src/lib/lists'
import { displayUnit } from '../src/lib/units'
import { formatBytes, webAddress } from '../src/lib/files'
import { typeToStore } from '../src/views/documents/types'
import { settle, toArguments, toExportFilters } from '../src/views/history/criteria'
import { type ExportDocument, baseRequest, countDocuments, finalRequest, startingChoices } from '../src/views/history/export'
import { findMatches, twinOf } from '../src/views/history/matches'
import { checkService, possiblePeriods, storedService, toCompletion, toCorrection, unknownService } from '../src/views/history/service-values'

const HOUR = 3600
const meter = { id: 'm', displayName: 'Hours', currentOffset: 2450 * HOUR, quantity: { kind: 'runtime', unit: 's', name: null } }
const info = { meter, unit: displayUnit({ kind: 'runtime', unit: 's' }) } as never
const replaced = [{ id: 'new', kind: 'replacement' as const, effectiveAt: '2026-06-02T12:00:00Z', offset: 2450 * HOUR }]
const on = (date: string) => ({ date, quality: 'actual' as const })

describe('an export', () => {
  const document = (documentId: string, more: Partial<ExportDocument> = {}) =>
    ({ documentId, title: documentId, type: 'invoice', sourceKind: 'upload', locator: null, originalFilename: 'a', byteLength: 1000, available: true, serviceIds: [], ...more }) as ExportDocument
  const zip = { ...startingChoices('all'), archive: true }

  it('never turns an empty selection into everything', () => {
    expect(baseRequest(startingChoices('selected'), {}, [])).toBeNull()
    expect(baseRequest(startingChoices('selected'), {}, ['a'])).toEqual({ format: 'csv', scope: 'selected', taskIds: ['a'], exclude: [] })
  })
  it('names every document, so none stays none', () => {
    const base = baseRequest(zip, {}, [])!
    const preview = (...ids: string[]) => ({ documents: ids.map((id) => document(id)), servicesVersion: 'v1' })
    expect(finalRequest(base, preview('a', 'b'), new Set(['a']))).toMatchObject({ documentIds: ['b'], servicesVersion: 'v1' })
    expect(finalRequest(base, preview('a'), new Set(['a'])).documentIds).toEqual([])
    // A report without a ZIP lists documents as well.
    expect(finalRequest(baseRequest(startingChoices('all'), {}, [])!, preview('a', 'b'), new Set(['a'])).documentIds).toEqual(['b'])
  })
  it('counts files, references and missing uploads apart', () => {
    const documents = [document('a'), document('b', { available: false }), document('c', { sourceKind: 'external', byteLength: null })]
    expect(countDocuments(documents)).toEqual({ files: 1, bytes: 1000, references: 1, missing: 1 })
  })
  it('sends the filters of the list, with null for "none"', () => {
    const search = { category: 'none', performer: 'none', component: 'c', exact: true, from: '2026-01-01', undated: true, sort: 'recorded' } as const
    expect(toExportFilters(search)).toEqual({ category: null, performerId: null, componentId: 'c', includeSubcomponents: false, from: '2026-01-01', includeUndated: true })
    expect(toArguments(search)).toMatchObject({ category: 'none', performerId: 'none', sort: 'recorded' })
  })
})

it('forgets the undated choice with the last date, and the parts choice with the unit', () => {
  expect(settle({ undated: true, from: '2026-01-01', exact: true })).toEqual({ undated: true, from: '2026-01-01' })
  expect(settle({ undated: true })).toEqual({})
})

describe('a past reading', () => {
  it('could be from either counter on the day of the change, or with no date', () => {
    const ids = (value: Parameters<typeof possiblePeriods>[1], zone = 'UTC') => possiblePeriods(replaced, value, zone).map((p) => p.id)
    expect(ids(on('2026-06-01'))).toEqual(['original'])
    expect(ids(on('2026-06-02'))).toEqual(['original', 'new'])
    expect(ids(on('2026-06-03'))).toEqual(['new'])
    expect(ids({ date: '2026-06-03', quality: 'unknown' })).toEqual(['original', 'new'])
    // The vessel's calendar decides, not UTC.
    expect(ids(on('2026-06-03'), 'Pacific/Kiritimati')).toEqual(['original', 'new'])
  })
  it('needs the counter only when the date does not settle it', () => {
    const values = { ...unknownService('USD'), readingQuality: 'actual' as const, reading: '100' }
    const both = possiblePeriods(replaced, values.service, 'UTC')
    expect(checkService(values, info, both)).toHaveProperty('offsetId')
    const chosen = { ...values, offsetId: 'original' }
    expect(checkService(chosen, info, both)).toEqual({})
    expect(toCompletion(chosen, info, both)).toMatchObject({ serviceDate: null, dateQuality: 'unknown', reading: { physicalReading: 100 * HOUR, offsetId: null } })
    expect(toCompletion(values, info, both.slice(1)).reading).not.toHaveProperty('offsetId')
  })
})

describe('a correction', () => {
  const done = {
    serviceDate: '2026-03-01', dateQuality: 'actual', performerId: null, notes: null, cost: '10', currency: 'USD',
    reading: { meterId: 'm', quality: 'estimated', unit: 's', physicalReading: 920.04 * HOUR, offset: 0, cumulativeReading: 920.04 * HOUR, observationId: null }
  } as unknown as Completion
  const unit = (id: string) => ({ kind: 'component' as const, id })
  const base = { ...storedService(done, ['d'], new Map([['m', info]]), null), target: unit('11111111-1111-4111-8111-111111111111') }
  const correct = (change: object) => toCorrection({ ...base, ...change }, base, done, info, [])

  it('sends only what changed', () => {
    expect(correct({})).toEqual({})
    expect(correct({ notes: ' Found wear ' })).toEqual({ notes: 'Found wear' })
    expect(correct({ amount: '' })).toEqual({ cost: null, currency: null })
    expect(correct({ documentIds: [] })).toEqual({ documentIds: [] })
    expect(correct({ service: { date: '2026-03-01', quality: 'unknown' } })).toEqual({ serviceDate: null, dateQuality: 'unknown' })
  })
  it('sends what the work was for only when that is something else (D122)', () => {
    const other = unit('22222222-2222-4222-8222-222222222222')
    expect(correct({ target: other })).toEqual({ target: other })
    expect(correct({ target: { kind: 'vessel' } })).toEqual({ target: { kind: 'vessel' } })
    // As a picker gives it, with its parts in another order.
    expect(correct({ target: { id: base.target.id, kind: 'component' } })).toEqual({})
    // Cleared, there is nothing to send. The form asks for one first.
    expect(correct({ target: null })).toEqual({})
    // The meter goes only when someone takes it away.
    expect(toCorrection({ ...base, target: other, meterId: null, readingQuality: 'unknown', reading: '' }, base, done, null, [])).toEqual({ target: other, reading: null })
  })
  it('sends the scheduled date shown with any new date, where there is one', () => {
    const moved = { ...base, service: { date: '2026-04-01', quality: 'actual' as const } }
    expect(toCorrection(moved, base, done, info, [], true)).toEqual({ serviceDate: '2026-04-01', dateQuality: 'actual', fixedDate: null })
    expect(toCorrection({ ...base, fixedDate: '2026-03-01' }, base, done, info, [], true)).toEqual({ fixedDate: '2026-03-01' })
    expect(toCorrection(moved, base, done, info, [])).not.toHaveProperty('fixedDate')
  })
  it('keeps the exact stored reading unless it is typed again', () => {
    expect(base.reading).toBe('920.04')
    expect(correct({ readingQuality: 'actual' }).reading).toMatchObject({ quality: 'actual', physicalReading: 920.04 * HOUR })
    // The same number on another meter is still that number.
    expect(correct({ meterId: 'other' }).reading).toMatchObject({ physicalReading: 920.04 * HOUR })
    expect(correct({ reading: '925' }).reading).toMatchObject({ physicalReading: 925 * HOUR })
  })
})

it('finds open and past work that may be the same service', () => {
  const task = (id: string, title: string, target: string, serviceDate: string | null, more: object = {}) =>
    ({ id, title, target: { kind: 'component', id: target }, state: 'completed', definitionId: null, completion: { serviceDate }, ...more }) as unknown as Task
  const tasks = [
    task('old', 'Change oil', 'port', '2025-01-01'), task('new', 'Oil and filter', 'port', '2026-01-01'), task('other', 'Change oil', 'starboard', '2026-01-01'),
    task('open', 'Change oil', 'port', null, { state: 'pending', completion: null }), task('dropped', 'Change oil', 'port', null, { state: 'canceled', completion: null })
  ]
  const port = { kind: 'component', id: 'port' } as const
  const ids = (wanted: object) => findMatches(tasks, { definitionId: null, title: '', target: null, ...wanted }).map((t) => t.id)
  expect(ids({ title: 'Engine oil', target: port })).toEqual(['open', 'new', 'old'])
  expect(ids({ title: 'change the oil' })).toEqual(['open', 'new', 'other', 'old'])
  expect(ids({})).toEqual([])
  expect(twinOf(tasks, on('2025-01-01'))?.id).toBe('old')
  const estimate = { date: '2025-01-06', quality: 'estimated' as const }
  expect(twinOf(tasks, estimate)?.id).toBe('old')
  expect(twinOf(tasks, on('2025-01-06'))).toBeUndefined()
  expect(twinOf(tasks, { ...estimate, date: '2025-03-01' })).toBeUndefined()
  // A date unknown on either side leaves the question open.
  const undated = task('undated', 'Change oil', 'port', null)
  expect(twinOf([...tasks, undated], on('2024-05-05'))?.id).toBe('undated')
  expect(twinOf([undated], { date: '', quality: 'unknown' })?.id).toBe('undated')
  expect(twinOf([task('dated', 'Change oil', 'port', '2025-01-01')], { date: '', quality: 'unknown' })?.id).toBe('dated')
})

it('keeps what each person linked and unlinked', () => {
  expect(mergeList(['a', 'b'], ['a', 'b', 'mine'], ['a', 'b', 'theirs'])).toEqual(['a', 'b', 'theirs', 'mine'])
  expect(mergeList(['a', 'b'], ['b'], ['a', 'b', 'theirs'])).toEqual(['b', 'theirs'])
  expect(mergeList(['a', 'b'], ['a', 'b', 'mine'], ['b'])).toEqual(['b', 'mine'])
  expect(mergeList([], ['same'], ['same'])).toEqual(['same'])
})

it('opens only web addresses, and reuses the spelling of a known type', () => {
  expect(webAddress('https://example.com/a')).toBe('https://example.com/a')
  for (const other of ['javascript:alert(1)', 'Binder 2', 'file:///etc/passwd', null]) expect(webAddress(other)).toBeNull()
  expect(typeToStore(' INVOICE ', [])).toBe('invoice')
  expect(typeToStore('warranty', [{ type: 'Warranty' }])).toBe('Warranty')
  expect([999, 1000, 1_234_567, 999_900].map(formatBytes)).toEqual(['999 bytes', '1 kB', '1.2 MB', '1 MB'])
})
