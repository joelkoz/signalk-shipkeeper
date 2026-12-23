// A stream that is blocked is not a boat that is out of reach (D01).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, startApp } from './app.js'
import { pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
beforeAll(async () => {
  app = await startApp()
})
afterAll(() => app?.close())

it('keeps saving and refreshing when only the live stream is blocked', async () => {
  const page = await app.open('#/more')
  await page.clock.install()
  const requests: string[] = []
  page.on('request', (r) => void requests.push(new URL(r.url()).pathname))
  await page.routeWebSocket(/\/signalk\/v1\/stream/, (socket) => socket.close())
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks`)
  await page.reload()
  await page.getByText('Live updates are blocked.').waitFor()
  expect(await page.getByText('Not connected to the boat.').count()).toBe(0)

  // Ten seconds of retries, by the page's own clock.
  for (let i = 0; i < 20; i++) await page.clock.runFor(500)
  const count = (end: string) => requests.filter((path) => path.endsWith(end)).length
  expect(count('/loginStatus')).toBeLessThanOrEqual(4)
  expect(count('/tasks/outstanding')).toBeLessThanOrEqual(4)

  await page.getByRole('link', { name: 'Add task' }).click()
  await page.getByLabel('Title').fill('Saved without a stream')
  await pick(page, 'For', 'vessel', 'Vessel')
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByRole('heading', { name: 'Saved without a stream' }).waitFor()

  // Nothing announces this one. Trying again now is what brings it in.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
  await app.api.create('shipkeeperTasks', { title: 'Added elsewhere', target: { kind: 'vessel' } })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.getByText('Added elsewhere').waitFor()
})

/** Everything read for the views from now on, with how often. Who is signed in is asked again on purpose when the stream opens. */
function reads(page: Page) {
  const seen: Record<string, number> = {}
  page.on('request', (r) => {
    const { pathname, search } = new URL(r.url())
    if (/^\/(plugins|signalk)\//.test(pathname) && pathname !== '/signalk/v1/stream') seen[pathname + search] = (seen[pathname + search] ?? 0) + 1
  })
  return seen
}

it.each(['tasks', 'history', 'schedules', ''])('reads everything once when the stream opens late: #/%s', async (path) => {
  // Signal K tells every new subscriber about this again.
  await app.api.create('shipkeeperTasks', { title: `Changed before ${path}`, target: { kind: 'vessel' } })
  const page = await app.open(`#/${path}`)
  await page.getByRole('heading', { level: 1 }).waitFor()
  await page.waitForLoadState('networkidle')
  // Its messages come in order, but not before the view is there and would have read what it shows.
  let open = () => {}
  let line = new Promise<void>((done) => (open = done))
  await page.routeWebSocket(/\/signalk\/v1\/stream/, (socket) => {
    socket.connectToServer().onMessage((message) => void (line = line.then(() => socket.send(message))))
  })
  // The page waits a second for the stream, and then reads everything twice on purpose. On a busy computer
  // that second can be over before the stream is let through here. So the page's clock only moves on with
  // each look at the page: half a second in all, for the pause React makes before it shows a view, and then
  // a millisecond at a time. That stays below the second until a look has failed for good.
  await page.clock.install()
  // Well ahead, because a time that is over by then is refused.
  await page.clock.pauseAt(Date.now() + 10_000)
  let passed = 0
  const comes = (look: () => unknown) => settles(async () => {
    const step = passed < 500 ? 10 : 1
    passed += step
    await page.clock.runFor(step)
    return look()
  })
  const seen = reads(page)
  await page.reload()
  await comes(() => page.getByRole('heading', { level: 1 }).count()).toBe(1)
  await page.waitForTimeout(50)
  open()
  await comes(() => Object.keys(seen).length).toBeGreaterThan(1)
  await page.clock.resume()
  await page.waitForTimeout(1500)
  expect(Object.entries(seen).filter(([, times]) => times > 1)).toEqual([])
  // It still hears of what changes now.
  if (path === 'tasks') {
    await app.api.create('shipkeeperTasks', { title: 'Changed while open', target: { kind: 'vessel' } })
    await page.getByText('Changed while open').first().waitFor()
  }
  await page.context().close()
})

it('shows what there is without waiting for a stream that never answers', async () => {
  await app.api.create('shipkeeperTasks', { title: 'Shown without a stream', target: { kind: 'vessel' } })
  const page = await app.open('#/more')
  await page.routeWebSocket(/\/signalk\/v1\/stream/, () => {})
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks`)
  await page.reload()
  await page.getByText('Shown without a stream').first().waitFor({ timeout: 5000 })
  await page.context().close()
})

it('says so when the boat cannot be reached at the first load, and recovers', async () => {
  const page = await app.open('#/more')
  await page.route('**/skServer/loginStatus', (route) => route.abort())
  await page.reload()
  await page.getByText('Cannot reach the boat.').waitFor()
  await page.unroute('**/skServer/loginStatus')
  await settles(() => page.getByRole('heading', { name: 'More' }).count()).toBe(1)
})
