// The chart plotter around the panel: its theme, whether it is showing the panel,
// and its windows. The panel works without any of it.
import { type ExtensionClient, connectExtension } from 'signalk-plotterext-bus/extension'
import { ApiError } from '../api/errors'
import { Store, useStore } from '../lib/store'
import { CHANGED, READY, SHOW } from './topics'

interface Host {
  scheme: 'light' | 'dark'
  /** It can show the full app. */
  windows: boolean
  /** The panel is on the screen. */
  shown: boolean
}
export const host = new Store<Host>({ scheme: 'dark', windows: false, shown: true })
export const useHost = () => useStore(host)
const set = (change: Partial<Host>) => host.set({ ...host.get(), ...change })

let client: ExtensionClient | null = null
/** What the plotter said last. Undefined is not a word on it, and then the device decides. */
let theme: 'light' | 'dark' | undefined
let night = false
const device = window.matchMedia('(prefers-color-scheme: dark)')
const paint = () => set({ scheme: night || (theme ? theme === 'dark' : device.matches) ? 'dark' : 'light' })

function take(event: string, params: unknown) {
  if (event === 'display.changed') theme = (params as { colorScheme?: typeof theme }).colorScheme
  else if (event === 'nightMode.changed') night = (params as { enabled: boolean }).enabled
  else if (event === 'panel.state') {
    const { panel, visible, collapsed } = params as { panel: string; visible: boolean; collapsed: boolean }
    if (panel === client!.context.id) set({ shown: visible && !collapsed })
    return
  }
  paint()
}

export async function joinHost(): Promise<void> {
  try {
    client = await connectExtension()
  } catch {
    // In a tab of its own, or a plotter that never answered.
    device.addEventListener('change', paint)
    return paint()
  }
  const mine = client
  set({ windows: mine.hasCapability('windows') })
  const follows = (
    [['display', 'display.changed', 'display.get'], ['nightMode', 'nightMode.changed', 'nightMode.get'], ['panels.state', 'panel.state', 'ui.listPanels']] as const
  ).filter(([capability]) => mine.hasCapability(capability))
  const heard = new Set<string>()
  // First what changes and then how it is, so that nothing falls in between.
  if (follows.length) {
    await mine.subscribe(follows.map(([, event]) => event), (event, params) => {
      heard.add(event)
      take(event, params)
    })
  }
  await Promise.all(
    follows.map(async ([, event, get]) => {
      const now = await mine.call(get).catch(() => null)
      // The panel can have been closed again before it could hear of that.
      const state = event === 'panel.state' ? (now as { panels?: { panel: string }[] } | null)?.panels?.find((p) => p.panel === mine.context.id) : now
      if (state && !heard.has(event)) take(event, state)
    })
  )
  if (!theme) device.addEventListener('change', paint)
  paint()
  if (mine.hasCapability('events.publish')) {
    await mine.subscribe([READY], () => {
      if (wanted && Date.now() - wanted.at < 20_000) void mine.publish(SHOW, { address: wanted.address }, 'extension').catch(() => {})
    })
  }
}
/** The page that was asked for last. The window may still have been loading. */
let wanted: { address: string; at: number } | null = null

/** The narrowest that the full app is of any use. */
const MIN_WIDTH = 340
/** Opens the full app in a window over the chart, at `address`. Without one, a window that is open already stays where it is. */
export async function openFull(address?: string): Promise<void> {
  if (!client || !host.get().windows) throw new ApiError(0, { code: 'blocked', message: 'This chart plotter cannot show the full app. Open ShipKeeper in a browser tab.' })
  wanted = address ? { address, at: Date.now() } : null
  const talks = client.hasCapability('events.publish')
  const opened = (await client.call('ui.openWindow', {
    panel: 'app',
    params: address ? { address } : {},
    title: 'ShipKeeper',
    geometry: { anchor: 'center', width: '80%', height: '80%', minWidth: MIN_WIDTH, minHeight: 320 },
    restoreKey: 'app',
    // Its close button cannot ask about entries, so it only puts the window away. See window.ts.
    userClose: 'hide',
    // One that is open already comes to the front, and is told below where to go.
    single: talks || !address
  })) as { area?: { width: number } } | undefined
  if (talks && address) await client.publish(SHOW, { address }, 'extension')
  // On a phone the panel leaves no room beside it, so the window would be out of sight. What was typed stays.
  if (opened?.area && opened.area.width < MIN_WIDTH && client.hasCapability('ui')) await client.call('ui.closePanel')
}

export function tellChanged() {
  if (client?.hasCapability('events.publish')) void client.publish(CHANGED, undefined, 'extension').catch(() => {})
}
