// A page that stands in for a chart plotter: it shows the panel, the counter and
// windows in the sandbox of the Plotter Extensions API, over the real bus.
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { App, Size } from './app.js'
import type { Page } from './playwright.js'
import type { User } from '../integration/server.js'

type FrameLocator = ReturnType<Page['frameLocator']>

const BUS = join(__dirname, '../../node_modules/signalk-plotterext-bus/dist')
/** What Freeboard-SK 3.6 can do, as far as ShipKeeper asks for it. */
export const ALL = ['panels.iframe', 'buttons', 'buttons.decorations', 'background.iframe', 'panels.state', 'events.publish', 'display', 'nightMode', 'windows', 'ui']
export const LEAST = ['panels.iframe', 'buttons']

const host = (can: string[], scheme: string) => `<!doctype html><title>Plotter</title>
<style>body{margin:0;display:flex;height:100vh;background:#a9cfe2}#chart{flex:1;min-width:0;overflow:hidden}#drawer{flex:none;height:100%}iframe{border:0}#drawer iframe{width:100%;height:100%}</style>
<div id="chart"></div><div id="drawer"></div>
<script type="module">
import { HostConnection, windowPort } from '/bus/host.js'
const can = ${JSON.stringify(can)}
const manifest = (await (await fetch('/signalk/v2/api/resources/plotterExtensions')).json())['signalk-shipkeeper']
const all = []
const plotter = { manifest, badge: null, asked: false, opened: [], display: { panelOpacity: null, colorScheme: '${scheme}' }, night: { enabled: false, auto: false }, shown: true }
const tell = (event, params) => all.forEach((c) => c.publish(event, params))
const methods = {
  'display.get': () => plotter.display,
  'nightMode.get': () => plotter.night,
  'ui.listPanels': () => (plotter.asked = true, { panels: [{ panel: 'panel', visible: plotter.shown, collapsed: false }] }),
  'buttons.decorate': ({ ids, badge }) => (ids.includes(manifest.buttons[0].id) && (plotter.badge = badge), {}),
  'events.publish': ({ topic, params }) => (tell(topic, params), {}),
  'ui.openWindow': (request) => {
    plotter.opened.push(request)
    if (request.single && document.querySelector('iframe[title=window]')) plotter.window(true)
    else attach('window', manifest.panels.find((p) => p.id === request.panel), '#chart', { windowId: 'w1', params: request.params })
    return { windowId: 'w1', area: { width: innerWidth - document.querySelector('#drawer').offsetWidth, height: innerHeight } }
  },
  'ui.closePanel': () => (plotter.show(false), {})
}
function attach(kind, page, where, more = {}) {
  const frame = document.createElement('iframe')
  frame.title = kind
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
  frame.src = page.url
  if (kind === 'background') frame.hidden = true
  if (kind === 'window') Object.assign(frame, { width: 600, height: 700 })
  document.querySelector(where).append(frame)
  const offered = Object.fromEntries(Object.entries(methods).filter(([name]) => can.includes({ display: 'display', nightMode: 'nightMode', buttons: 'buttons.decorations', events: 'events.publish', ui: name === 'ui.listPanels' ? 'panels.state' : 'windows' }[name.split('.')[0]])))
  all.push(new HostConnection({ port: windowPort(frame.contentWindow), hostInfo: { host: 'stand-in', hostVersion: '1', apiVersion: '1', capabilities: can }, context: { kind, id: page.id, instanceId: null, ...more }, methods: offered }))
}
window.plotter = Object.assign(plotter, {
  show(visible) { plotter.shown = visible; document.querySelector('#drawer').style.visibility = visible ? '' : 'hidden'; tell('panel.state', { panel: 'panel', visible, collapsed: false }) },
  // The close button of a window, which does what was asked for with userClose.
  window(visible) { const frame = document.querySelector('iframe[title=window]'); if (!visible && plotter.opened.at(-1).userClose !== 'hide') return frame.remove(); frame.style.visibility = visible ? '' : 'hidden'; tell('window.state', { windowId: 'w1', visible }) },
  look(colorScheme) { tell('display.changed', (plotter.display = { ...plotter.display, colorScheme })) },
  dim(enabled) { tell('nightMode.changed', (plotter.night = { ...plotter.night, enabled })) }
})
if (can.includes('background.iframe')) manifest.background.forEach((page) => attach('background', page, '#chart'))
attach('panel', manifest.panels[0], '#drawer')
</script>`

export interface Plotter {
  page: Page
  panel: FrameLocator
  /** The full app in the plotter's window. */
  full: FrameLocator
  /** Live connections that the panel has open to the server. */
  streams(): number
}
/** Opens the stand-in with the panel at the width of Freeboard's drawer, or narrower as on a phone. */
export async function openPlotter(app: App, { as = 'writer', size = 'desktop', can = ALL, scheme = 'dark', width = 390, closed = false, clock = false }: { as?: User | null; size?: Size; can?: string[]; scheme?: 'dark' | 'light'; width?: number; closed?: boolean; /** The test can stop the clock of the pages, and with it all that they do by themselves. */ clock?: boolean } = {}): Promise<Plotter> {
  const page = await app.open('assets/icon.svg', { as, size })
  await page.route('**/bus/*', async (route) => route.fulfill({ contentType: 'text/javascript', body: await readFile(join(BUS, basename(new URL(route.request().url()).pathname))) }))
  await page.route('**/plotter-stand-in', (route) => route.fulfill({ contentType: 'text/html', body: host(can, scheme).replace('shown: true }', `shown: ${!closed} }`).replace('#drawer{', `#drawer{width:${width}px;`) }))
  let open = 0
  page.on('websocket', (socket) => {
    open++
    socket.on('close', () => open--)
  })
  if (clock) await page.clock.install()
  await page.goto(`${app.signalk.origin}/plotter-stand-in`)
  return { page, panel: page.frameLocator('iframe[title=panel]'), full: page.frameLocator('iframe[title=window]').frameLocator('iframe'), streams: () => open }
}
