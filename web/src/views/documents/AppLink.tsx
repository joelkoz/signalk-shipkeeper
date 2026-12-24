// A link from an uploaded document to a page of ShipKeeper.
import { Anchor } from '@mantine/core'
import { type MouseEvent, type ReactNode, createContext, use } from 'react'
import { currentHash, isPlain, leaveAt, match, navigate, read, shownPage } from '../../app/router'
import { ownAddress } from '../../lib/files'

/** The document that is being read. */
export const Source = createContext<{ id: string; title: string; toTop(from: Element): void } | null>(null)
/** Whether this is part of a link already. One link cannot hold another. */
export const InLink = createContext(false)

/** What scrolls a document: the dialog it is in. Null for a note that is part of a page. */
export const scrollerOf = (e: Element) => e.closest('[role="dialog"]')

/** The page an address in a document leads to. Null for anything that is not a page of ShipKeeper. */
export function leadsTo(href: string) {
  const address = ownAddress(href, window.location.href)
  return address === null ? null : shownPage(address)
}

/**
 * Whether an address of this server could open a page of ShipKeeper that a document
 * may not lead to, such as a form. Goes by the part after `#` alone. The server
 * decodes, resolves and redirects paths in ways of its own, and the browser keeps
 * that part, so many paths end up at the app.
 */
export function mayOpenForm(href: string): boolean {
  try {
    const { origin, hash } = new URL(href)
    return origin === window.location.origin && match(hash) !== null && hash !== '' && !shownPage(hash)
  } catch {
    return false
  }
}

export function AppLink({ to, children, ...rest }: { to: string; children: ReactNode; className?: string; 'data-place'?: boolean }) {
  const source = use(Source)!
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (!isPlain(event)) return
    event.preventDefault()
    const link = event.currentTarget
    const { page } = shownPage(to)!
    const id = page.name === 'document' ? page.params.id : null
    if (id === source.id) return source.toTop(link)
    // The page beneath the dialog.
    if (to === (currentHash() || '#/')) return read(undefined)
    const places = [...link.closest('[data-markdown]')!.querySelectorAll('[data-place]')]
    leaveAt({ top: scrollerOf(link)?.scrollTop ?? 0, place: places.indexOf(link.closest('[data-place]')!) })
    navigate(to, id === null ? {} : { reading: { id, from: source.title } })
  }
  return <Anchor href={to} inherit onClick={follow} {...rest}>{children}</Anchor>
}
