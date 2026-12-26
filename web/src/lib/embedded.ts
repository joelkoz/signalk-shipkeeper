// What differs when a chart plotter shows ShipKeeper inside its own page (D126).

/** Set once at the start of the panel. The full app leaves it alone, also in a plotter's window. */
export const inPanel = { yes: false }

/**
 * Whether the page around this one lets it do something, such as `allow-downloads`.
 * A chart plotter puts what it shows in a sandbox, and the browser then does nothing at all when asked.
 */
export const allowed = (what: 'allow-downloads' | 'allow-popups' | 'allow-modals'): boolean => sandboxes().every((s) => s.contains(what))
/** In any sandbox Chrome shows a broken page in place of a PDF. */
export const sandboxed = (): boolean => sandboxes().length > 0

function sandboxes(): DOMTokenList[] {
  const found: DOMTokenList[] = []
  try {
    for (let page: Window = window; page !== page.parent; page = page.parent) {
      const frame = page.frameElement
      if (frame?.hasAttribute('sandbox')) found.push((frame as HTMLIFrameElement).sandbox)
    }
  } catch {
    // A page from elsewhere, which does not say.
  }
  return found
}

/** Why nothing would happen, and what to do instead. */
export const BLOCKED = {
  'allow-downloads': 'The chart plotter lets no window save files. Open ShipKeeper in a browser tab for that.',
  'allow-popups': 'The chart plotter lets no window open a browser tab. Open ShipKeeper in one for that.'
} as const

/** Says so when someone chooses a link that the sandbox would ignore. */
export function tellOfBlockedLinks(tell: (message: string) => void) {
  document.addEventListener(
    'click',
    (event) => {
      const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]')
      const wants = !link ? null : link.hasAttribute('download') ? 'allow-downloads' : link.target === '_blank' ? 'allow-popups' : null
      if (!wants || allowed(wants)) return
      event.preventDefault()
      tell(BLOCKED[wants])
    },
    { capture: true }
  )
}
