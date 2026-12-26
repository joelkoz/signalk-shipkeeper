import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const KEY = 'shipkeeper:closed-sections'
/** The one that starts closed (D124). */
const RUNS = 'settings/runs'
let kept: Map<string, string>
beforeEach(() => {
  kept = new Map()
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) })
})
afterEach(() => vi.unstubAllGlobals())
/** A browser tab of its own, which reads what is stored as it starts. */
async function tab() {
  vi.resetModules()
  const { isClosed, setClosed } = await import('../src/lib/closed-sections')
  return { closed: () => ['unit/costs', 'unit/parts', 'settings/runs'].filter(isClosed), setClosed }
}

it('starts with all but the past runs open, and remembers what was closed until it is opened again', async () => {
  const first = await tab()
  expect(first.closed()).toEqual([RUNS])
  first.setClosed('unit/costs', true)
  first.setClosed('unit/parts', true)
  first.setClosed('unit/parts', false)
  expect(first.closed()).toEqual(['unit/costs', RUNS])
  expect((await tab()).closed()).toEqual(['unit/costs', RUNS])
})

it.each(['{', 'null', '7', '"unit/costs"', '{"unit/costs":true}', '[1,null,{}]'])('has everything as it starts when %s is stored, and can close a section', async (nonsense) => {
  kept.set(KEY, nonsense)
  const page = await tab()
  expect(page.closed()).toEqual([RUNS])
  page.setClosed('unit/costs', true)
  expect((await tab()).closed()).toEqual(['unit/costs', RUNS])
})

it.each(['reading', 'writing', 'both'])('works until the page is loaded again when %s is blocked', async (what) => {
  const refuse = () => {
    throw new DOMException('Blocked', 'SecurityError')
  }
  vi.stubGlobal('localStorage', { getItem: what === 'writing' ? () => null : refuse, setItem: what === 'reading' ? () => {} : refuse })
  const page = await tab()
  page.setClosed('unit/costs', true)
  expect(page.closed()).toEqual(['unit/costs', RUNS])
})

it('keeps what another tab closed, without closing it here', async () => {
  const one = await tab()
  const other = await tab()
  one.setClosed('unit/costs', true)
  other.setClosed('unit/parts', true)
  expect(other.closed()).toEqual(['unit/parts', RUNS])
  expect((await tab()).closed()).toEqual(['unit/costs', 'unit/parts', RUNS])
})

it('remembers that one was opened which starts closed, and forgets that once it is closed again', async () => {
  const first = await tab()
  first.setClosed(RUNS, false)
  // Opening it twice, as a link does, is no change.
  first.setClosed(RUNS, false)
  expect([first.closed(), (await tab()).closed()]).toEqual([[], []])
  first.setClosed(RUNS, true)
  expect([first.closed(), (await tab()).closed(), kept.get(KEY)]).toEqual([[RUNS], [RUNS], '[]'])
})
