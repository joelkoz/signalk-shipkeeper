// What a chart plotter is offered (D126).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { offerPanel, plotterManifest } from '../../src/api/plotter.js'

const manifest = plotterManifest('1.2.3')

it('offers one button that opens the panel, and needs nothing else of the plotter', () => {
  expect(manifest).toMatchObject({ apiVersion: '1', version: '1.2.3', requires: ['panels.iframe', 'buttons'] })
  expect(manifest.buttons).toEqual([expect.objectContaining({ icon: 'build', slot: 'mapToolbar', action: { type: 'togglePanel', panel: 'panel' } })])
  expect(manifest.panels.map((p) => p.id)).toEqual(['panel', 'app'])
  // What someone typed is still there after the panel was closed.
  expect(manifest.panels[0]).toMatchObject({ lifecycle: 'keepAlive' })
})

it('names only pages that the webapp has', () => {
  const pages = [...manifest.panels, ...manifest.background].map((p) => p.url)
  expect(pages).toHaveLength(3)
  for (const url of pages) {
    expect(url).toMatch(/^\/signalk-shipkeeper\/[\w-]+\.html$/)
    expect(existsSync(join(__dirname, '../../web', url.split('/').at(-1)!)), url).toBe(true)
  }
})

it('is there only while the plugin runs, and cannot be changed', async () => {
  let running = true
  let provider: any
  offerPanel({ registerResourceProvider: (p: unknown) => void (provider = p) } as never, 'signalk-shipkeeper', '1.2.3', () => running)
  expect(provider.type).toBe('plotterExtensions')
  const { listResources, getResource, setResource, deleteResource } = provider.methods
  expect(await listResources({})).toEqual({ 'signalk-shipkeeper': manifest })
  expect(await getResource('signalk-shipkeeper')).toEqual(manifest)
  await expect(getResource('other')).rejects.toMatchObject({ code: 'ENOENT' })
  for (const write of [setResource, deleteResource]) await expect(write('signalk-shipkeeper', {})).rejects.toThrow('cannot be changed')
  running = false
  expect(await listResources({})).toEqual({})
  await expect(getResource('signalk-shipkeeper')).rejects.toMatchObject({ code: 'ENOENT' })
})
