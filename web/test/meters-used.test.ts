import { describe, expect, it } from 'vitest'
import { metersUsed } from '../src/lib/meters-used'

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
})
