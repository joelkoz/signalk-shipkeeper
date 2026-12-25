// Turns Markdown into React elements. The file is untrusted: HTML in it stays
// text, only safe addresses become links, and the only images it can show are
// those uploaded to ShipKeeper (D93).
import { Anchor } from '@mantine/core'
import { RuleType, compiler } from 'markdown-to-jsx'
import { Children, Fragment, type ReactNode, isValidElement, memo, useLayoutEffect, useMemo, useRef } from 'react'
import type { Document } from '../../api/types'
import { useReading } from '../../app/router'
import { linkAddress, ownAddress } from '../../lib/files'
import { headingName, withoutComments } from '../../lib/markdown'
import { AppLink, InLink, Source, leadsTo, mayOpenForm, scrollerOf } from './AppLink'
import classes from './DocumentViewer.module.css'
import { FirstLines } from './FirstLines'
import start from './FirstLines.module.css'
import { Picture } from './Picture'

/** Keeps the IDs of headings and footnotes apart from the app's own. */
const PREFIX = 'document-text-'

/** Goes to a heading or footnote. The address bar belongs to the app's router, so it stays as it is. */
function goTo(hash: string, from: Element) {
  let name = hash
  try {
    name = decodeURIComponent(hash)
  } catch {
    // Not encoded, so it is the name itself.
  }
  // Several notes can be open on one page, with headings of the same name.
  const text = from.closest<HTMLElement>('[data-markdown]')
  const target = ['', 'top'].includes(name) ? text : text?.querySelector<HTMLElement>(`#${CSS.escape(PREFIX + headingName(name))}`)
  if (!target) return
  target.tabIndex = -1
  target.focus({ preventScroll: true })
  target.scrollIntoView()
}

function Link({ href = '', children }: { href?: string; children?: ReactNode }) {
  const inside = <InLink value={true}>{children}</InLink>
  const page = leadsTo(href)
  if (page) return <AppLink to={page.to} data-place>{inside}</AppLink>
  // A form, or no page at all. It means no heading, and opens in no other tab either.
  if (ownAddress(href, window.location.href) !== null || mayOpenForm(href)) return <>{children}</>
  if (href.startsWith('#')) return <Anchor component="button" type="button" inherit onClick={(event) => goTo(href.slice(1), event.currentTarget)}>{inside}</Anchor>
  const address = linkAddress(href)
  return address ? <Anchor href={address} target="_blank" rel="noopener noreferrer" inherit>{inside}</Anchor> : <>{children}</>
}
const Check = ({ checked }: { checked?: boolean }) => <input type="checkbox" checked={!!checked} disabled aria-label={checked ? 'Done' : 'Not done'} />
const Item = ({ children }: { children?: ReactNode }) => (
  <li className={Children.toArray(children).some((child) => isValidElement(child) && child.type === Check) ? classes.task : undefined}>{children}</li>
)
// Wide ones scroll by themselves, so the keyboard has to reach them.
const Table = ({ children }: { children?: ReactNode }) => (
  <div className={classes.wide} role="group" aria-label="Table" tabIndex={0}><table>{children}</table></div>
)
const Code = ({ children }: { children?: ReactNode }) => <pre role="group" aria-label="Code" tabIndex={0}>{children}</pre>

/** The dialog's title is a second-level heading, so those in the document start below it. */
const heading = (level: number) => ({ component: `h${Math.min(level + 2, 6)}` as 'h3', props: { 'data-level': level } })
const overrides = {
  a: Link, img: Picture, input: Check, li: Item, table: Table, pre: Code,
  h1: heading(1), h2: heading(2), h3: heading(3), h4: heading(4), h5: heading(5), h6: heading(6)
}

/** For the start of a text beside other things: nothing to follow, load or reach with the keyboard. */
const plain: typeof overrides = {
  ...overrides,
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <span className={start.picture}>{alt ? `Image: ${alt}` : 'Image'}</span>,
  table: ({ children }) => <div className={start.table}><table>{children}</table></div>,
  pre: ({ children }) => <pre>{children}</pre>
}

/** The only way to have a line break in a table, so it is common in Markdown. */
const withBreaks = (text: string): ReactNode =>
  text.split(/<br\s*\/?>/i).map((part, i) => <Fragment key={i}>{i > 0 && <br />}{part}</Fragment>)

/**
 * The formatter injects the HTML of some of these, so it never gets to. The
 * parser is told to make none. The formatter makes one itself, for the label of
 * a quote such as `[!WARNING]`.
 */
const HTML: readonly RuleType[] = [RuleType.htmlBlock, RuleType.htmlSelfClosing, RuleType.htmlComment]

function format(text: string, parts = overrides, prefix = PREFIX): ReactNode {
  try {
    return compiler(withoutComments(text), {
      wrapper: Fragment,
      forceBlock: true,
      disableParsingRawHTML: true,
      preserveFrontmatter: true,
      slugify: (title) => prefix + headingName(title),
      overrides: parts,
      renderRule(next, node, renderChildren, state) {
        if (HTML.includes(node.type)) {
          const inside = 'children' in node && Array.isArray(node.children) && node.children.length > 0 ? renderChildren(node.children, state) : 'text' in node ? node.text : null
          return <strong key={state.key} className={classes.label}>{inside}</strong>
        }
        return node.type === RuleType.text ? <Fragment key={state.key}>{withBreaks(node.text)}</Fragment> : next()
      }
    })
  } catch {
    // Nested beyond reason. It can still be read as it was written.
    return <pre>{text}</pre>
  }
}
/** The components in the order they were first seen, so that each has one name in a comparison. */
const names = new Map<unknown, string>()
const nameOf = (type: unknown) => {
  if (typeof type === 'string') return type
  if (!names.has(type)) names.set(type, `c${names.size}`)
  return names.get(type)!
}
/** What does not begin a line of its own, so that a space beside it counts. */
const INLINE: ReadonlySet<unknown> = new Set(['strong', 'em', 'del', 'code', 'a', 'sup', 'span', Link, Picture])
function outline(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(outline).join('')
  if (!isValidElement<Record<string, unknown>>(node)) return ''
  const { children, ...props } = node.props
  const inside = outline(children as ReactNode)
  if (node.type === Fragment) return inside
  const about = Object.entries(props).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => `${k}=${String(v)}`).sort()
  // Around a block, a space means nothing. These two characters are taken out of the texts first.
  const mark = INLINE.has(node.type) ? '\u0002' : '\u0001'
  return `${mark}${nameOf(node.type)} ${about}${mark}${inside}${mark}/${mark}`
}
/** Whether two texts look the same to a reader, so that one can take the place of the other (D114). */
export function looksAlike(a: string, b: string): boolean {
  const [one, other] = [a, b].map((text) =>
    outline(format(text.replace(/\r\n/g, '\n').replace(/[\u0001\u0002]/g, '?')))
      .replace(/\s+/g, ' ')
      .replace(/ ?(\u0001[^\u0001]*\u0001) ?/g, '$1')
      .trim()
  )
  return one === other
}

/** The text of a document. Coming back to it shows the place where one of its links was followed. */
export const MarkdownText = memo(({ text, document }: { text: string; document: Pick<Document, 'id' | 'title'> }) => {
  const root = useRef<HTMLDivElement>(null)
  const left = useReading()?.left
  const content = useMemo(() => format(text), [text])
  const { id, title } = document
  const source = useMemo(() => ({ id, title, toTop: (from: Element) => goTo('top', from) }), [id, title])
  // Only on opening. Afterwards the reader scrolls.
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current!)
    // What was left there is a place in the viewer, not in a note on the page.
    if (!left || !scroller) return
    scroller.scrollTop = left.top
    const place = root.current!.querySelectorAll<HTMLElement>('[data-place]')[left.place]
    const link = place && (place.closest('a') ?? place.querySelector('a'))
    if (!link) return
    // The text has another height once the window has another width.
    const [box, view] = [place.getBoundingClientRect(), scroller.getBoundingClientRect()]
    if (box.bottom < view.top || box.top > view.bottom) place.scrollIntoView({ block: 'center' })
    // The page and the dialog move the focus as they open, and the dialog then picks this.
    link.dataset.autofocus = ''
    link.focus({ preventScroll: true })
  }, [])
  return <Source value={source}><div ref={root} className={classes.text} data-markdown>{content}</div></Source>
})

/** How a Markdown text begins. `cut` says that `text` is not all of it. */
export const MarkdownStart = memo(({ text, cut }: { text: string; cut: boolean }) => {
  // The viewer can show the same text at the same time, with names of its own for the headings.
  const content = useMemo(() => format(text, plain, 'document-start-'), [text])
  return <FirstLines cut={cut}>{content}</FirstLines>
})
