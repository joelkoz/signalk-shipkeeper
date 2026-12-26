// The full app in a window of a chart plotter (D126). A plotter only shows pages
// that ShipKeeper named beforehand, and says in `params` what this one is for.
import { connectExtension } from 'signalk-plotterext-bus/extension'
import { READY, SHOW, isAddress } from './topics'

const frame = document.createElement('iframe')
frame.title = 'ShipKeeper'
/** Where the app was when it was put away. */
let last = '#/'
/** Moves within the app once it is there, so that it can ask about entries that were not saved. */
function show(address: string) {
  if (frame.isConnected) frame.contentWindow!.location.hash = address
  else {
    frame.src = `./index.html${address}`
    document.body.append(frame)
  }
}
/**
 * The close button of the window hides it. An app with entries stays as it is, and is
 * there again with the window. Any other is let go, so that nothing runs unseen.
 */
function putAway() {
  const app = frame.contentWindow
  if (!frame.isConnected || !app) return
  // The app answers this as it answers the browser before a page is closed.
  const leaving = new Event('beforeunload', { cancelable: true })
  app.dispatchEvent(leaving)
  if (leaving.defaultPrevented) return
  last = isAddress(app.location.hash) ? app.location.hash : '#/'
  frame.remove()
}
connectExtension().then(
  async (host) => {
    const { params, windowId } = host.context
    show(isAddress(params?.address) ? params.address : '#/')
    if (host.hasCapability('windows')) {
      await host.subscribe(['window.state'], (_, state) => {
        const { windowId: which, visible } = state as { windowId: string; visible: boolean }
        if (which !== windowId) return
        if (!visible) putAway()
        else if (!frame.isConnected) show(last)
      })
    }
    if (host.hasCapability('events.publish')) {
      await host.subscribe([SHOW], (_, asked) => {
        const next = (asked as { address?: unknown } | undefined)?.address
        if (isAddress(next)) show(next)
      })
      await host.publish(READY, undefined, 'extension')
    }
  },
  () => show('#/')
)
