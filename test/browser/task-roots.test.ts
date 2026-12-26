// Scheduled and one-off work are the two roots of the hierarchy in Tasks (D123).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Api, type App, expectNoSideScroll, startApp } from './app.js'
import { DETAIL, LIST, contrast, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL } from './records.js'
import { asked, at, listed, openList, row, rows, scroller, toEnd } from './scrolling.js'

const target = { kind: 'vessel' }
type Name = 'Scheduled' | 'One-off'
const root = (page: Page, name: Name) => page.locator(`${LIST} [data-root="${name === 'Scheduled' ? 'scheduled' : 'oneOff'}"]`)
/** The control that opens and closes a root. An empty one has none. */
const control = (page: Page, name: Name) => page.getByRole('button', { name: new RegExp(`^${name}`) })
/** What each root says, without its tasks. */
const heads = (page: Page) => page.locator(`${LIST} [data-root] > :first-child`).evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))
const under = (page: Page, name: Name) => root(page, name).locator('[data-entry]').evaluateAll((all) => all.map((e) => e.getAttribute('data-entry')))
const all = async (app: App, args: object = {}): Promise<string[]> =>
  (await app.api.ok('listOutstandingTasks', { pageSize: '500', origins: 'true', ...args })).items.map((i: any) => i.task.id)

/** Schedules that are due, and then the tasks that automatic generation makes of them. */
async function schedule({ create, ok, list, day }: Api, names: string[]) {
  for (const title of names) await create('shipkeeperDefinitions', { target, ownProcedure: { title, calendar: { kind: 'fixedAnnual', firstDate: day(-3) } } })
  const { settings } = await ok('getGenerationStatus')
  if (!settings.enabled) await ok('updateGenerationSettings', { expectedRevision: settings.revision, enabled: true })
  const made = Object.values<any>(await list('shipkeeperTasks'))
  return names.map((title) => made.find((t) => t.title === title).id as string)
}
/** Holds back what the list asks for from now on, until the result is called. */
async function hold(page: Page) {
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/tasks/outstanding?*', async (route) => (await held, route.continue()))
  return answer
}
/** What was opened and closed earlier in this browser tab. */
const folded = (page: Page, filters: object, roots: Record<string, boolean>) =>
  page.evaluate((folds) => sessionStorage.setItem('shipkeeper:folds:tasks', folds), JSON.stringify([[JSON.stringify(filters), Object.entries(roots)]]))
const complete = async ({ ok, read }: Api, taskId: string) =>
  ok('completeTask', { taskId, expectedRevision: (await read('shipkeeperTasks', taskId)).revision, completion: { dateQuality: 'unknown' } })

describe('a list that fits', () => {
  let app: App
  const ids: Record<string, string> = {}
  beforeAll(async () => {
    app = await startApp()
    const { create } = app.api
    ids.leak = await create('shipkeeperTasks', { title: 'Stop the leak', target, priority: 'urgent' })
    ids.refit = await create('shipkeeperTasks', { title: 'Winter refit', target, priority: 'low' })
    ids.paint = await create('shipkeeperTasks', { title: 'Paint the hull', target, parentTaskId: ids.refit })
    ids.primer = await create('shipkeeperTasks', { title: 'Sand and prime', target, parentTaskId: ids.paint })
  })
  afterAll(() => app?.close())

  it('D123: shows the root without tasks too, with 0 and nothing to open', async () => {
    const page = await app.open('#/tasks?all=true')
    await settles(() => heads(page)).toEqual(['Scheduled 0 tasks', 'One-off 4 tasks'])
    expect(await control(page, 'Scheduled').count()).toBe(0)
    expect(await control(page, 'One-off').getAttribute('aria-expanded')).toBe('true')
    expect(await under(page, 'One-off')).toEqual([ids.leak, ids.refit, ids.paint, ids.primer])
    await shot(page, 'task-roots-empty')
    // Nothing at all keeps its message.
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?search=nowhere`)
    await page.getByText('No tasks match').waitFor()
    expect(await heads(page)).toEqual([])
    await page.context().close()
  })

  describe('with both kinds of work', () => {
    beforeAll(async () => {
      [ids.oil, ids.rig] = await schedule(app.api, ['Change engine oil', 'Inspect the rig']) as [string, string]
      // A step of a scheduled job is one-off itself, and stays with its job.
      ids.filter = await app.api.create('shipkeeperTasks', { title: 'Cut open the filter', target, parentTaskId: ids.oil })
    })

    it.each(ALL.flatMap((size) => [[size, false], [size, true]] as const))('D123: has scheduled work first, then one-off work, on a %s (dark: %s)', async (size, dark) => {
      const page = await app.open('#/tasks?all=true', { size, dark })
      await settles(() => heads(page)).toEqual(['Scheduled 3 tasks', 'One-off 4 tasks'])
      await page.getByText('7 outstanding tasks', { exact: true }).waitFor()
      expect((await under(page, 'Scheduled')).sort()).toEqual([ids.oil, ids.filter, ids.rig].sort())
      expect(await under(page, 'One-off')).toEqual([ids.leak, ids.refit, ids.paint, ids.primer])
      expect(await listed(page)).toEqual(await all(app))
      for (const name of ['Scheduled', 'One-off'] as const) {
        const { height, width } = (await control(page, name).boundingBox())!
        expect(Math.min(height, width)).toBeGreaterThanOrEqual(44)
        expect(await contrast(control(page, name).getByText(/tasks$/))).toBeGreaterThanOrEqual(4.5)
      }
      await expectNoSideScroll(page)
      await shot(page, `task-roots-${size}${dark ? '-dark' : ''}`)
      await control(page, 'Scheduled').click()
      await settles(() => listed(page)).toEqual([ids.leak, ids.refit, ids.paint, ids.primer])
      expect(await heads(page)).toEqual([expect.stringMatching(/^Scheduled 3 tasks/), 'One-off 4 tasks'])
      await page.getByText('7 outstanding tasks', { exact: true }).waitFor()
      await shot(page, `task-roots-closed-${size}${dark ? '-dark' : ''}`)
      await page.context().close()
    })

    it('D123: opens and closes from the keyboard, and stays that way like the jobs, for each set of filters', async () => {
      const page = await app.open('#/tasks?all=true')
      await control(page, 'Scheduled').focus()
      await page.keyboard.press('Enter')
      await settles(() => control(page, 'Scheduled').getAttribute('aria-expanded')).toBe('false')
      expect(await control(page, 'Scheduled').evaluate((e) => e === document.activeElement)).toBe(true)
      await page.keyboard.press('Tab')
      expect(await control(page, 'One-off').evaluate((e) => e === document.activeElement)).toBe(true)
      await page.reload()
      await settles(() => control(page, 'Scheduled').getAttribute('aria-expanded')).toBe('false')
      // A search has its own, so what it finds is in sight.
      await page.getByRole('searchbox', { name: 'Search tasks' }).fill('oil')
      await settles(() => heads(page)).toEqual(['Scheduled 1 task', 'One-off 0 tasks'])
      expect(await under(page, 'Scheduled')).toEqual([ids.oil])
      await page.getByRole('searchbox', { name: 'Search tasks' }).fill('')
      await settles(() => heads(page)).toEqual([expect.stringMatching(/^Scheduled 3 tasks/), 'One-off 4 tasks'])
      expect(await under(page, 'Scheduled')).toEqual([])
      await control(page, 'Scheduled').focus()
      await page.keyboard.press('Space')
      await settles(async () => (await under(page, 'Scheduled')).length).toBe(3)
      // Flat has no roots, and coming back finds them again.
      await page.getByText('Flat', { exact: true }).click()
      await settles(() => page.locator('[data-root]').count()).toBe(0)
      expect(await rows(page).count()).toBe(7)
      await page.getByText('Hierarchy', { exact: true }).click()
      await settles(() => heads(page)).toEqual(['Scheduled 3 tasks', 'One-off 4 tasks'])
      await page.context().close()
    })

    it('D123: keeps the old tasks open and closed as they were, without counts, until a slow answer comes', async () => {
      const page = await app.open(`#/tasks/${ids.leak}?all=true`)
      await control(page, 'Scheduled').click()
      await settles(async () => (await under(page, 'Scheduled')).length).toBe(0)
      const answer = await hold(page)
      await page.getByRole('searchbox', { name: 'Search tasks' }).fill('oil')
      await page.getByRole('status').filter({ hasText: 'Loading…' }).waitFor()
      expect(await heads(page)).toEqual(['Scheduled', 'One-off'])
      expect(await under(page, 'Scheduled')).toEqual([])
      expect((await under(page, 'One-off')).length).toBe(4)
      answer()
      await settles(() => heads(page)).toEqual(['Scheduled 1 task', 'One-off 0 tasks'])
      expect(await under(page, 'Scheduled')).toEqual([ids.oil])
      await page.context().close()
    })

    it('D123, D63: counts what matches under each root, also where only a step does', async () => {
      const page = await app.open('#/tasks?search=prime')
      await settles(() => heads(page)).toEqual(['Scheduled 0 tasks', 'One-off 1 task'])
      await page.getByText('1 matching task', { exact: true }).waitFor()
      expect(await under(page, 'One-off')).toEqual([ids.refit, ids.paint, ids.primer])
      expect(await page.getByText('Context only').count()).toBe(2)
      await page.context().close()
    })

    it('D123: says that the open task is inside a closed root, and leaves the root closed', async () => {
      const page = await app.open(`#/tasks/${ids.leak}?all=true`)
      await row(page, ids.leak!).waitFor()
      await control(page, 'One-off').click()
      await control(page, 'One-off').getByText('Open task inside').waitFor()
      expect(await control(page, 'Scheduled').getByText('Open task inside').count()).toBe(0)
      // A task in the other root is no longer inside this one.
      await row(page, ids.rig!).getByRole('link').click()
      await settles(() => page.getByText('Open task inside').count()).toBe(0)
      // By a link from another page, and after a reload.
      await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${ids.primer}?all=true`)
      await page.locator(DETAIL).getByRole('heading', { level: 1, name: 'Sand and prime' }).waitFor()
      await control(page, 'One-off').getByText('Open task inside').waitFor()
      await page.reload()
      await control(page, 'One-off').getByText('Open task inside').waitFor()
      expect(await control(page, 'One-off').getAttribute('aria-expanded')).toBe('false')
      await page.context().close()
    })

    it('D123: opens the first task in sight beside the list, not one in a closed root', async () => {
      const page = await app.open('#/')
      await folded(page, {}, { scheduled: false })
      await page.reload()
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
      await page.locator(DETAIL).getByRole('heading', { level: 1, name: 'Stop the leak' }).waitFor()
      await page.context().close()
    })

    it('D123: tells a screen reader which list a task is in, and which job a step belongs to', async () => {
      const page = await app.open('#/tasks?all=true')
      await row(page, ids.primer!).waitFor()
      const tree = await page.locator(`${LIST} [data-list-body]`).ariaSnapshot()
      const depth = (text: string) => tree.split('\n').find((line) => line.includes(text))!.search(/\S/)
      expect(depth('button "One-off 4 tasks" [expanded]')).toBeLessThan(depth('link "Stop the leak'))
      expect(tree.match(/- list:/g)).toHaveLength(3)
      expect(await row(page, ids.primer!).getByRole('link').ariaSnapshot()).toContain('Part of Paint the hull')
      expect(await row(page, ids.leak!).getByRole('link').ariaSnapshot()).not.toContain('Part of')
      await page.context().close()
    })

    it('D123: leaves room for the titles on a narrow phone with large text', async () => {
      const page = await app.open('#/tasks?all=true', { size: 'phone' })
      await page.setViewportSize({ width: 320, height: 640 })
      // The font of Linux, as on a Raspberry Pi, is a fifth wider than that of a Mac.
      await page.addStyleTag({ content: 'html { font-size: 200% !important } * { font-family: Verdana, "DejaVu Sans", sans-serif !important }' })
      await row(page, ids.primer!).waitFor()
      await expectNoSideScroll(page)
      // Steps as deep as they are indented still fit, though a word may have to break.
      const deep = await app.api.create('shipkeeperTasks', { title: 'Compounding', target, parentTaskId: ids.primer })
      const deeper = await app.api.create('shipkeeperTasks', { title: 'Polishing', target, parentTaskId: deep })
      try {
        await row(page, deeper).waitFor()
        await expectNoSideScroll(page)
        const { width } = (await row(page, ids.primer!).getByRole('link').boundingBox())!
        expect(width).toBeGreaterThan(150)
        // What they say stays inside their rows, clear of the arrows.
        const outside = (id: string) => row(page, id).getByRole('link').evaluate((link) =>
          [...link.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > link.getBoundingClientRect().right).map((e) => e.textContent))
        for (const id of [ids.primer!, deep, deeper]) expect(await outside(id)).toEqual([])
      } finally {
        // The next test counts the tasks.
        await complete(app.api, deeper)
        await complete(app.api, deep)
      }
      await settles(() => row(page, deep).count()).toBe(0)
      await root(page, 'One-off').evaluate((e) => e.scrollIntoView())
      await shot(page, 'task-roots-large-text')
      await page.context().close()
    })

    it('D123: moves the counts when tasks are completed and added, and keeps a closed root closed', async () => {
      const { create } = app.api
      const page = await app.open('#/tasks?all=true')
      await control(page, 'One-off').click()
      const extra = await create('shipkeeperTasks', { title: 'Buy a new bucket', target })
      await settles(() => heads(page)).toEqual(['Scheduled 3 tasks', expect.stringMatching(/^One-off 5 tasks/)])
      expect(await under(page, 'One-off')).toEqual([])
      await complete(app.api, extra)
      await settles(async () => (await heads(page))[1]).toMatch(/^One-off 4 tasks/)
      // The last scheduled ones go while the root has the focus. It stays, without a control.
      await control(page, 'Scheduled').focus()
      for (const id of [ids.filter, ids.oil, ids.rig]) await complete(app.api, id!)
      await settles(async () => (await heads(page))[0]).toBe('Scheduled 0 tasks')
      expect(await control(page, 'Scheduled').count()).toBe(0)
      expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toMatch(/^Scheduled 0 tasks/)
      await page.context().close()
    })
  })
})

describe('a list that is read in parts (D94)', () => {
  const SCHEDULED = 60
  const STEPS = 70
  const SINGLE = 60
  const [FIRST, SECOND] = [SCHEDULED + STEPS, SINGLE]
  const TOTAL = FIRST + SECOND
  let app: App
  let job: string
  beforeAll(async () => {
    app = await startApp()
    const { create } = app.api
    const three = (n: number) => String(n).padStart(3, '0')
    const made = await schedule(app.api, Array.from({ length: SCHEDULED }, (_, i) => `Service ${three(i)}`))
    job = made[0]!
    // Otherwise its random ID says where it is among the others.
    await app.api.edit('shipkeeperTasks', job, { priority: 'high' })
    await Promise.all([
      ...Array.from({ length: STEPS }, (_, i) => create('shipkeeperTasks', { title: `Step ${three(i)}`, target, parentTaskId: job })),
      ...Array.from({ length: SINGLE }, (_, i) => create('shipkeeperTasks', { title: `Single ${three(i)}`, target, priority: i % 2 ? 'urgent' : 'low' }))
    ])
  })
  afterAll(() => app?.close())
  const open = (size: (typeof ALL)[number] = 'desktop') => openList(app, size, '#/tasks?all=true')

  it.each(ALL)('D123: goes on from one root to the next, with nothing moving above, on a %s', async (size) => {
    const page = await open(size)
    const parts = asked(page, 'tasks/outstanding')
    // The other root is not shown before its place in the list is known.
    expect(await heads(page)).toEqual([`Scheduled ${FIRST} tasks`])
    await scroller(page, 'end')
    await settles(() => rows(page).count()).toBe(100)
    // The next block ends the first root and brings in the second.
    const order = await all(app)
    const answer = await hold(page)
    await row(page, order[90]!).evaluate((e) => e.scrollIntoView({ block: 'center' }))
    const top = await at(page, order[90]!)
    answer()
    await settles(async () => (await heads(page)).length).toBe(2)
    expect(Math.abs((await at(page, order[90]!)) - top)).toBeLessThan(2)
    await toEnd(page, TOTAL)
    expect(await listed(page)).toEqual(await all(app))
    expect(await heads(page)).toEqual([`Scheduled ${FIRST} tasks`, `One-off ${SECOND} tasks`])
    expect(parts).toEqual(['2×50', '3×50', '4×50'])
    await page.getByText(`All ${TOTAL} tasks are loaded`).waitFor()
    await page.context().close()
  })

  it('D123: reads nothing more while both are closed, and past the first at once when only that is', async () => {
    const page = await open()
    const parts = asked(page, 'tasks/outstanding')
    // Closing the first shows the second, whose tasks come after all of those that are hidden.
    await control(page, 'Scheduled').click()
    await settles(() => rows(page).count()).toBeGreaterThan(0)
    expect(parts).toEqual(['1×200'])
    expect(await under(page, 'One-off')).toEqual((await all(app)).slice(FIRST))
    await page.context().close()

    const second = await open()
    const later = asked(second, 'tasks/outstanding')
    await folded(second, {}, { scheduled: false, oneOff: false })
    await second.reload()
    await settles(() => heads(second)).toEqual([expect.stringMatching(/^Scheduled 130 tasks/), `One-off ${SECOND} tasks`])
    await second.waitForTimeout(500)
    expect(later).toEqual(['1×50'])
    expect(await second.getByRole('button', { name: 'Show more' }).count()).toBe(0)
    expect(await second.getByText(/tasks are loaded$/).count()).toBe(0)
    // Opened again, it goes on as it did before.
    await control(second, 'Scheduled').click()
    await settles(() => rows(second).count()).toBe(50)
    await toEnd(second, FIRST)
    // One block holds the end of the first root and the start of the second. The rest of that is not read.
    expect(later).toEqual(['1×50', '2×50', '3×50'])
    await second.waitForTimeout(500)
    expect(later).toHaveLength(3)
    await control(second, 'One-off').click()
    await toEnd(second, TOTAL)
    expect(await listed(second)).toEqual(await all(app))
    await second.context().close()
  })

  it('D123: shows the second root while its tasks are on their way, past those of the closed one', async () => {
    const page = await open()
    const answer = await hold(page)
    await control(page, 'Scheduled').click()
    await page.getByRole('button', { name: 'Loading more…' }).waitFor()
    expect(await heads(page)).toEqual([expect.stringMatching(new RegExp(`^Scheduled ${FIRST} tasks`)), `One-off ${SECOND} tasks`])
    expect(await rows(page).count()).toBe(0)
    answer()
    await settles(() => rows(page).count()).toBe(SECOND)
    await page.context().close()
  })

  it('D123: scrolls to the closed root that the open task is in, and not when someone closes one', async () => {
    const { items } = await app.api.ok('listOutstandingTasks', { search: 'single 00' })
    const page = await app.open('#/')
    await folded(page, { search: '00' }, { oneOff: false })
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${items[0].task.id}?search=00`)
    await page.reload()
    await control(page, 'One-off').getByText('Open task inside').waitFor()
    await settles(() => scroller(page, 'place')).toBeGreaterThan(200)
    // How far it is out of sight at either end.
    await settles(() => control(page, 'One-off').evaluate((e) => {
      const [a, b] = [e.getBoundingClientRect(), e.closest('[data-list-body]')!.getBoundingClientRect()]
      return Math.round(Math.max(0, b.top - a.top, a.bottom - b.bottom))
    })).toBe(0)
    // By hand, the root stays under the pointer.
    await control(page, 'One-off').click()
    await settles(async () => (await under(page, 'One-off')).length).toBe(10)
    const place = await scroller(page, 'place')
    await control(page, 'One-off').click()
    await settles(async () => (await under(page, 'One-off')).length).toBe(0)
    expect(await scroller(page, 'place')).toBe(place)
    await page.context().close()
  })

  it.each(ALL)('D123: returns to the same place under a root, with the other one closed, on a %s', async (size) => {
    const page = await open(size)
    await control(page, 'Scheduled').click()
    await toEnd(page, SECOND)
    const id = (await all(app))[FIRST + 45]!
    await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
    const [place, top] = [await scroller(page, 'place'), await at(page, id)]
    await row(page, id).getByRole('link').click()
    await page.locator(DETAIL).getByRole('heading', { level: 1, name: /^Single/ }).waitFor()
    if (size === 'desktop') await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'People' }).click()
    else await page.reload()
    await page.getByRole('heading', { level: 1, name: size === 'desktop' ? 'People' : /^Single/ }).waitFor()
    await page.goBack()
    await settles(() => rows(page).count()).toBe(SECOND)
    await settles(() => scroller(page, 'place')).toBe(place)
    await settles(() => at(page, id)).toBe(top)
    // Work that ends in the closed root changes its count, and moves nothing.
    const before = await heads(page)
    const extra = await app.api.create('shipkeeperTasks', { title: 'One more step', target, parentTaskId: job })
    await settles(async () => (await heads(page))[0]).toMatch(new RegExp(`^Scheduled ${FIRST + 1} tasks`))
    await complete(app.api, extra)
    await settles(() => heads(page)).toEqual(before)
    expect(Math.abs((await at(page, id)) - top)).toBeLessThan(2)
    await page.context().close()
  })

  it('D123, D62: closes a job of 70 steps under its root, and says when more could not be read', async () => {
    const page = await open()
    await page.getByRole('button', { name: `Steps of ${(await app.api.read('shipkeeperTasks', job)).title}` }).click()
    await toEnd(page, TOTAL - STEPS)
    expect(await heads(page)).toEqual([`Scheduled ${FIRST} tasks`, `One-off ${SECOND} tasks`])
    await page.context().close()

    const second = await open()
    await second.route('**/tasks/outstanding?*', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Not now.' } }))
    await control(second, 'Scheduled').click()
    await second.getByRole('alert').filter({ hasText: 'Could not load more tasks' }).waitFor()
    await second.unroute('**/tasks/outstanding?*')
    await second.getByRole('button', { name: 'Try again' }).click()
    await settles(() => rows(second).count()).toBe(SECOND)
    await second.context().close()
  })
})
