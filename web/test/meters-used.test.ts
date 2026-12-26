import { describe, expect, it } from 'vitest'
import { mayHaveUsed, metersUsed } from '../src/lib/meters-used'

const units = [
  { id: 'engine', parentComponentId: null },
  { id: 'pump', parentComponentId: 'engine' },
  { id: 'impeller', parentComponentId: 'pump' },
  { id: 'maker', parentComponentId: null }
]
const meter = (id: string, componentId: string | null, kind = 'runtime', unit = 's') => ({ id, displayName: id, componentId, quantity: { kind, unit } })

describe('meters used by equipment (D17, D84)', () => {
  it("uses a part's own meter of a kind before its parent's, and the parent's for the rest", () => {
    const meters = [meter('engine hours', 'engine'), meter('engine starts', 'engine', 'cycles', 'count'), meter('pump hours', 'pump')]
    expect(metersUsed('impeller', units, meters).map((m) => m.id)).toEqual(['pump hours', 'engine starts'])
    expect(metersUsed('engine', units, meters).map((m) => m.id)).toEqual(['engine hours', 'engine starts'])
  })

  it('puts hours first, and finds nothing for a unit with no meter above it', () => {
    const meters = [meter('output', 'maker', 'volume', 'm3'), meter('hours', 'maker'), meter('log', null, 'distance', 'm')]
    expect(metersUsed('maker', units, meters).map((m) => m.id)).toEqual(['hours', 'output'])
    expect(metersUsed('pump', units, meters)).toEqual([])
  })

  it('knows that the meters of a unit moved to what replaced it (D122)', () => {
    const boat = [
      { id: 'engine', parentComponentId: null, replacesId: null },
      { id: 'first pump', parentComponentId: 'engine', replacesId: null },
      { id: 'second pump', parentComponentId: 'engine', replacesId: 'first pump' },
      { id: 'third pump', parentComponentId: 'engine', replacesId: 'second pump' },
      { id: 'windlass', parentComponentId: null, replacesId: null }
    ]
    const meters = [meter('pump hours', 'third pump'), meter('engine hours', 'engine'), meter('engine starts', 'engine', 'cycles', 'count')]
    const used = (unit: string) => meters.map((m) => m.id).filter((id) => mayHaveUsed(unit, boat, meters, id))
    // The pump has hours of its own, so those of the engine are not what it uses (D84).
    expect(used('third pump')).toEqual(['pump hours', 'engine starts'])
    // Their own meter went to the replacement, which leaves those of the engine as well.
    for (const unit of ['first pump', 'second pump']) expect(used(unit), unit).toEqual(['pump hours', 'engine hours', 'engine starts'])
    expect(used('engine')).toEqual(['engine hours', 'engine starts'])
    expect(used('windlass')).toEqual([])
  })
})
