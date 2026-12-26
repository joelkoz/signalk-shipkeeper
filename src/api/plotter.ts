// Offers a side panel to any chart plotter that knows the Plotter Extensions
// API (D126). A plotter finds it as a resource of the type plotterExtensions.
// Nothing here depends on one: without a plotter nobody asks for it.
// https://github.com/SignalK/freeboard-sk/blob/master/docs/api/plotter-extensions-api.md
import type { ServerAPI } from '@signalk/server-api'

const TYPE = 'plotterExtensions'
/** The webapp's own pages, which the server gives to anyone. What they show needs a login as usual. */
const PAGES = '/signalk-shipkeeper'

export const plotterManifest = (version: string) => ({
  name: 'ShipKeeper',
  description: 'Tasks and incidents beside the chart.',
  version,
  apiVersion: '1',
  // Without a button there would be no way to open the panel.
  requires: ['panels.iframe', 'buttons'],
  optional: ['buttons.decorations', 'background.iframe', 'panels.state', 'events.publish', 'display', 'nightMode', 'windows', 'ui'],
  buttons: [{ id: 'open', title: 'ShipKeeper', slot: 'mapToolbar', icon: 'build', action: { type: 'togglePanel', panel: 'panel' } }],
  panels: [
    // Kept while it is closed, with whatever someone was typing.
    { id: 'panel', title: 'ShipKeeper', type: 'iframe', url: `${PAGES}/panel.html`, lifecycle: 'keepAlive' },
    // Only ever shown in a window that the panel opens.
    { id: 'app', title: 'ShipKeeper', type: 'iframe', url: `${PAGES}/panel-window.html` }
  ],
  background: [{ id: 'count', title: 'ShipKeeper', type: 'iframe', url: `${PAGES}/panel-count.html` }]
})

/** The server drops a plugin's providers when it stops, so this belongs in every start. */
export function offerPanel(app: ServerAPI, pluginId: string, version: string, running: () => boolean) {
  const manifest = plotterManifest(version)
  const readOnly = async () => {
    throw new Error('This comes with ShipKeeper and cannot be changed')
  }
  app.registerResourceProvider({
    type: TYPE,
    methods: {
      listResources: async () => (running() ? { [pluginId]: manifest } : {}),
      getResource: async (id: string) => {
        if (running() && id === pluginId) return manifest
        throw Object.assign(new Error(`No plotter extension with ID ${id}`), { code: 'ENOENT' })
      },
      setResource: readOnly,
      deleteResource: readOnly
    }
  } as never)
}
