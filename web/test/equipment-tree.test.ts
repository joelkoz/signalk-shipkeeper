import { describe, expect, it } from 'vitest'
import type { Component } from '../src/api/types'
import { firstToOpen } from '../src/lib/last-viewed'
import { type Node, type TreeFilter, equipmentTree, rowId, trail, unitCount } from '../src/views/equipment/tree'

const unit = (id: string, change: Partial<Component> = {}) =>
  ({ id, displayName: id, manufacturer: null, modelNumber: null, variant: null, serialNumber: null, status: 'installed', systemIds: [], locationId: null, parentComponentId: null, ...change }) as Component
const place = (id: string, parentId: string | null = null) => ({ id, name: id, parentId })
const ALL: TreeFilter = { search: '', status: 'installed' }
/** The tree as indented names. A row shown only for what is beneath it is in brackets. */
const drawn = (nodes: Node[], depth = 0): string[] =>
  nodes.flatMap((n) => [`${'  '.repeat(depth)}${n.match ? n.name : `(${n.name})`}`, ...drawn(n.children, depth + 1)])

const systems = [place('Propulsion'), place('Raw Water', 'Propulsion'), place('Electrical')]
const locations = [place('Engine Room'), place('Aft', 'Engine Room'), place('Salon')]
const units = [
  unit('Engine', { systemIds: ['Propulsion'], locationId: 'Engine Room', serialNumber: 'E-1' }),
  unit('Pump', { systemIds: ['Raw Water'], locationId: 'Aft', parentComponentId: 'Engine' }),
  unit('Impeller', { systemIds: ['Raw Water'], locationId: 'Aft', parentComponentId: 'Pump', serialNumber: 'IMP-9' }),
  unit('Alternator', { systemIds: ['Propulsion', 'Electrical'], locationId: 'Engine Room', parentComponentId: 'Engine' }),
  unit('Old Pump', { systemIds: ['Raw Water'], status: 'retired', parentComponentId: 'Engine' }),
  unit('Old Stove', { status: 'retired' })
]

describe('the equipment tree', () => {
  it('shows a part under its unit, and again where its own system differs', () => {
    expect(drawn(equipmentTree('system', systems, units, ALL))).toEqual([
      'Electrical', '  Alternator',
      'Propulsion', '  Raw Water', '    Pump', '      Impeller', '  Engine', '    Alternator', '    Pump', '      Impeller'
    ])
  })
  it('does the same with locations', () => {
    expect(drawn(equipmentTree('location', locations, units, ALL))).toEqual([
      'Engine Room', '  Aft', '    Pump', '      Impeller', '  Engine', '    Alternator', '    Pump', '      Impeller', 'Salon'
    ])
  })
  it('gives each row its own key and counts a unit once', () => {
    const tree = equipmentTree('system', systems, units, ALL)
    expect(unitCount(tree)).toBe(4)
    const keys = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.key, ...keys(n.children)])
    expect(new Set(keys(tree)).size).toBe(keys(tree).length)
  })
  it('D110: finds a unit by its notes, and quotes them where nothing else explains the match', () => {
    const noted = [unit('Charger', { systemIds: ['Electrical'], notes: 'Never equalize' }), unit('Equalizer', { systemIds: ['Electrical'], notes: 'Never equalize' })]
    const found = equipmentTree('system', systems, noted, { search: 'equalize', status: 'installed' })
    expect(found[0]!.children.map((n) => [n.name, n.notes])).toEqual([['Charger', 'Never equalize'], ['Equalizer', undefined]])
    expect(equipmentTree('system', systems, noted, ALL)[0]!.children.every((n) => n.notes === undefined)).toBe(true)
  })
  it('keeps what leads to a match, and hides empty places', () => {
    expect(drawn(equipmentTree('system', systems, units, { search: ' imp-9 ', status: 'installed' }))).toEqual([
      '(Propulsion)', '  (Raw Water)', '    (Pump)', '      Impeller', '  (Engine)', '    (Pump)', '      Impeller'
    ])
    expect(drawn(equipmentTree('location', locations, units, { search: 'salon', status: 'installed' }))).toEqual(['Salon'])
    expect(drawn(equipmentTree('location', locations, units, { search: 'imp-9 impeller', status: 'installed' }))).toContain('    (Pump)')
    expect(equipmentTree('system', systems, units, { search: 'nothing', status: 'all' })).toEqual([])
  })
  it('keeps retired units findable when they have no place', () => {
    const tree = equipmentTree('location', locations, units, { search: '', status: 'retired' })
    expect(drawn(tree)).toEqual(['(Engine Room)', '  (Engine)', '    Old Pump', '(No location)', '  Old Stove'])
    expect(unitCount(tree)).toBe(2)
  })
  it('finds the way down to a row', () => {
    const tree = equipmentTree('system', systems, units, ALL)
    expect(trail(tree, (n) => rowId(n.kind, n.id) === 'Alternator').map((n) => n.name)).toEqual(['Electrical', 'Alternator'])
    expect(trail(tree, (n) => rowId(n.kind, n.id) === 'system/Raw Water').map((n) => n.name)).toEqual(['Propulsion', 'Raw Water'])
    expect(trail(tree, () => false)).toEqual([])
  })
})

it('opens the entry viewed last while it is listed, and otherwise the first', () => {
  expect(firstToOpen(['a', 'b'], 'b')).toBe('b')
  expect(firstToOpen(['a', 'b'], 'c')).toBe('a')
  expect(firstToOpen(['a', 'b'], 'c', true)).toBe('c')
  expect(firstToOpen(['a', 'b'], undefined)).toBe('a')
  expect(firstToOpen([], 'c')).toBeUndefined()
})
