import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, startApp } from './app.js'
import { ago, meter, openAt } from './boat.js'
import { block } from './helpers.js'

describe('taking back a reading that was accepted by mistake', () => {
  let app: App
  beforeAll(async () => {
    app = await startApp()
  })
  afterAll(() => app?.close())

  it('accepts the readings that a typing mistake had held back', async () => {
    const id = await meter(app.api, 'Typing mistake', null)
    const read = (hours: number, at: number) => app.api.ok('recordReading', { meterId: id, physicalReading: hours * HOUR, observedAt: ago(at) })
    await read(1000, 3)
    await read(10050, 2)
    await read(1006, 1)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    const compare = page.getByRole('list', { name: 'Readings to compare' })
    await compare.getByText('10,050 h').waitFor()
    await compare.getByText('1,006 h').waitFor()
    await page.getByRole('button', { name: 'Discard 10,050 h' }).click()
    await block(page, 'Now').getByText('1,006 h').first().waitFor()
    expect(await app.api.read('shipkeeperMeters', id)).toMatchObject({ reviewPending: false, physicalReading: 1006 * HOUR })
    await page.context().close()
  })

  it('takes back the last reading when nothing is held', async () => {
    const id = await meter(app.api, 'Too high', null)
    for (const [hours, at] of [[500, 3], [5000, 2]] as const) await app.api.ok('recordReading', { meterId: id, physicalReading: hours * HOUR, observedAt: ago(at) })
    const page = await openAt(app, `#/equipment/meters/${id}`, 'desktop')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Take back the last reading' }).click()
    await page.getByRole('button', { name: 'Take it back' }).click()
    await block(page, 'Now').getByText('500 h', { exact: true }).first().waitFor()
    await page.context().close()
  })
})
