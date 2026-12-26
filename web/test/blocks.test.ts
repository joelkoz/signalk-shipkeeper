import { describe, expect, it } from 'vitest'
import { BLOCK, counted, readUpTo } from '../src/lib/blocks'

const idOf = (item: unknown) => item as string
const names = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `s${i + from}`)
/** A server whose list can change between two answers. */
function serving(list: string[], changes: ((list: string[]) => string[])[] = []) {
  const asked: [number, number][] = []
  return {
    asked,
    read: async (page: number, pageSize: number) => {
      asked.push([page, pageSize])
      const answer = { items: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, pageSize }
      list = changes.shift()?.(list) ?? list
      return answer
    }
  }
}

it('reads one block at first, and then only the next one', async () => {
  const { asked, read } = serving(names(130))
  const first = await readUpTo(read, BLOCK, idOf)
  const second = await readUpTo(read, 2 * BLOCK, idOf, first)
  const third = await readUpTo(read, 3 * BLOCK, idOf, second)
  expect(asked).toEqual([[1, 50], [2, 50], [3, 50]])
  expect(third.items).toEqual(names(130))
})

it('reads smaller blocks for a list that starts short, and never more answers than it needs', async () => {
  const { asked, read } = serving(names(230))
  const few = await readUpTo(read, 10, idOf, undefined, 200, 10)
  expect(few.items).toEqual(names(10))
  const more = await readUpTo(read, 50, idOf, few, 200, 10)
  expect((await readUpTo(read, 100, idOf, more, 200, 10)).items).toEqual(names(100))
  expect((await readUpTo(read, 230, idOf, undefined, 200, 10)).items).toEqual(names(230))
  expect(asked).toEqual([[1, 10], [1, 50], [1, 100], [1, 120], [2, 120]])
})

it('reads what was loaded again in one answer, in whole blocks', async () => {
  const { asked, read } = serving(names(131))
  expect((await readUpTo(read, 100, idOf)).items).toHaveLength(100)
  // All 130 were loaded when another one was added.
  expect((await readUpTo(read, 130, idOf)).items).toHaveLength(131)
  expect(asked).toEqual([[1, 100], [1, 150]])
})

it.each([
  ['added', (list: string[]) => ['new', ...list]],
  ['removed', (list: string[]) => list.slice(1)]
])('reads everything again when a service was %s since the last block', async (_, change) => {
  const { asked, read } = serving(names(130), [change])
  const first = await readUpTo(read, 50, idOf)
  const second = await readUpTo(read, 100, idOf, first)
  expect(asked).toEqual([[1, 50], [2, 50], [1, 100]])
  expect(second.items).toEqual(change(names(130)).slice(0, 100))
})

it('reads a very long list in parts, and again if it changes between them', async () => {
  const { asked, read } = serving(names(730), [(list) => ['new', ...list]])
  const all = await readUpTo(read, 730, idOf)
  expect(asked).toEqual([[1, 400], [2, 400], [1, 400], [2, 400]])
  expect(all.items).toEqual(['new', ...names(730)])
})

it('reads hardly more than was loaded, however long the list is', async () => {
  const { asked, read } = serving(names(1200))
  expect((await readUpTo(read, 550, idOf)).items).toHaveLength(600)
  expect((await readUpTo(read, 600, idOf)).items).toHaveLength(600)
  expect(asked).toEqual([[1, 300], [2, 300], [1, 300], [2, 300]])
})

it('shows nothing twice, even if the list changes all the time', async () => {
  const add = (list: string[]) => [`new${list.length}`, ...list]
  const { read } = serving(names(730), Array.from({ length: 10 }, () => add))
  const { items } = await readUpTo(read, 730, idOf)
  expect(new Set(items).size).toBe(items.length)
})

describe('jobs with steps (D62, D63)', () => {
  interface Item { id: string; parent: string | null; matches: boolean }
  const itemId = (item: unknown) => (item as Item).id
  /** Gives each page the jobs its steps belong to, as the server does. */
  const jobs = (list: Item[]) => async (page: number, pageSize: number) => {
    const shown = new Set(list.filter((i) => i.matches).slice((page - 1) * pageSize, page * pageSize))
    const needed = new Set(shown)
    for (const step of shown) for (let up = step.parent; up; ) {
      const job = list.find((i) => i.id === up)!
      needed.add(job)
      up = job.parent
    }
    const items = list.filter((i) => needed.has(i)).map((i) => (shown.has(i) ? i : { ...i, matches: false }))
    return { items, total: list.filter((i) => i.matches).length, page, pageSize, evaluatedAt: `${page}×${pageSize}` }
  }
  const steps = (count: number, parent: string): Item[] => names(count).map((name) => ({ id: `${parent}/${name}`, parent, matches: true }))
  const list: Item[] = [
    { id: 'haul', parent: null, matches: true }, ...steps(30, 'haul'),
    { id: 'valves', parent: 'haul', matches: false }, ...steps(60, 'valves'),
    { id: 'rig', parent: null, matches: true }, ...steps(40, 'rig')
  ]
  it('shows each job once with all its steps under it, whichever block they came with', async () => {
    let loaded = await readUpTo(jobs(list), 50, itemId)
    // The step that is there for context is not one of the 50.
    expect([loaded.items.length, counted(loaded.items)]).toEqual([51, 50])
    loaded = await readUpTo(jobs(list), 100, itemId, loaded)
    expect(loaded.items).toEqual(list.slice(0, 101))
    loaded = await readUpTo(jobs(list), 150, itemId, loaded)
    expect(loaded.items).toEqual(list)
    expect(counted(loaded.items)).toBe(loaded.total)
  })
  it('reads one block for each, even though the jobs come again and the time differs', async () => {
    const asked: string[] = []
    const read = (page: number, size: number) => (asked.push(`${page}×${size}`), jobs(list)(page, size))
    await readUpTo(read, 100, itemId, await readUpTo(read, 50, itemId))
    expect(asked).toEqual(['1×50', '2×50'])
  })
  it('reads everything again when a task that matched before comes a second time', async () => {
    const loaded = await readUpTo(jobs(list), 50, itemId)
    // One was completed and another added, so the total is the same.
    const now = [{ id: 'new', parent: null, matches: true }, ...list.slice(0, 60), ...list.slice(61)]
    expect((await readUpTo(jobs(now), 100, itemId, loaded)).items).toEqual(now.slice(0, 101))
  })
})

it('asks for no more at once than the operation gives', async () => {
  const { asked, read } = serving(names(330))
  expect((await readUpTo(read, 300, idOf, undefined, 200)).items).toEqual(names(300))
  expect(asked).toEqual([[1, 150], [2, 150]])
})
