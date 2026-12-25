import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const KEY = 'shipkeeper:closed-sections'
let kept: Map<string, string>
beforeEach(() => {
  kept = new Map()
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) })
})
afterEach(() => vi.unstubAllGlobals())
/** A browser tab of its own, which reads what is stored as it starts. */
async function tab() {
  vi.resetModules()
  const { closedSections, setClosed } = await import('../src/lib/closed-sections')
  return { closed: () => [...closedSections.get()], setClosed }
}

it('starts with everything open, and remembers what was closed until it is opened again', async () => {
  const first = await tab()
  expect(first.closed()).toEqual([])
  first.setClosed('unit/costs', true)
  first.setClosed('unit/parts', true)
  first.setClosed('unit/parts', false)
  expect(first.closed()).toEqual(['unit/costs'])
  expect((await tab()).closed()).toEqual(['unit/costs'])
})

it.each(['{', 'null', '7', '"unit/costs"', '{"unit/costs":true}', '[1,null,{}]'])('has everything open when %s is stored, and can close a section', async (nonsense) => {
  kept.set(KEY, nonsense)
  const page = await tab()
  expect(page.closed()).toEqual([])
  page.setClosed('unit/costs', true)
  expect((await tab()).closed()).toEqual(['unit/costs'])
})

it.each(['reading', 'writing', 'both'])('works until the page is loaded again when %s is blocked', async (what) => {
  const refuse = () => {
    throw new DOMException('Blocked', 'SecurityError')
  }
  vi.stubGlobal('localStorage', { getItem: what === 'writing' ? () => null : refuse, setItem: what === 'reading' ? () => {} : refuse })
  const page = await tab()
  page.setClosed('unit/costs', true)
  expect(page.closed()).toEqual(['unit/costs'])
})

it('keeps what another tab closed, without closing it here', async () => {
  const one = await tab()
  const other = await tab()
  one.setClosed('unit/costs', true)
  other.setClosed('unit/parts', true)
  expect(other.closed()).toEqual(['unit/parts'])
  expect((await tab()).closed().sort()).toEqual(['unit/costs', 'unit/parts'])
})
