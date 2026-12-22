// A stream that is blocked is not a boat that is out of reach (D01).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, startApp } from './app.js'
import { pick, settles } from './helpers.js'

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

it('says so when the boat cannot be reached at the first load, and recovers', async () => {
  const page = await app.open('#/more')
  await page.route('**/skServer/loginStatus', (route) => route.abort())
  await page.reload()
  await page.getByText('Cannot reach the boat.').waitFor()
  await page.unroute('**/skServer/loginStatus')
  await settles(() => page.getByRole('heading', { name: 'More' }).count()).toBe(1)
})
