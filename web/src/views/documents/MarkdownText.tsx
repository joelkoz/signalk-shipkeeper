// Turns Markdown into React elements. The file is untrusted: HTML in it stays
// text, only safe addresses become links, and no image is ever fetched.
import { Anchor } from '@mantine/core'
import { RuleType, compiler } from 'markdown-to-jsx'
import { Children, Fragment, type ReactNode, isValidElement, memo } from 'react'
import { linkAddress } from '../../lib/files'
import { headingName, withoutComments } from '../../lib/markdown'
import classes from './DocumentViewer.module.css'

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
  const target = ['', 'top'].includes(name) ? from.closest<HTMLElement>('[data-markdown]') : document.getElementById(PREFIX + headingName(name))
  if (!target) return
  target.tabIndex = -1
  target.focus({ preventScroll: true })
  target.scrollIntoView()
}

function Link({ href = '', children }: { href?: string; children?: ReactNode }) {
  if (href.startsWith('#')) return <Anchor component="button" type="button" inherit onClick={(event) => goTo(href.slice(1), event.currentTarget)}>{children}</Anchor>
  const address = linkAddress(href)
  return address ? <Anchor href={address} target="_blank" rel="noopener noreferrer" inherit>{children}</Anchor> : <>{children}</>
}
const Picture = ({ alt }: { alt?: string }) => <span className={classes.picture}>{alt ? `Image not shown: ${alt}` : 'Image not shown'}</span>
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

/** The only way to have a line break in a table, so it is common in Markdown. */
const withBreaks = (text: string): ReactNode =>
  text.split(/<br\s*\/?>/i).map((part, i) => <Fragment key={i}>{i > 0 && <br />}{part}</Fragment>)

/**
 * The formatter injects the HTML of some of these, so it never gets to. The
 * parser is told to make none. The formatter makes one itself, for the label of
 * a quote such as `[!WARNING]`.
 */
const HTML: readonly RuleType[] = [RuleType.htmlBlock, RuleType.htmlSelfClosing, RuleType.htmlComment]

function format(text: string): ReactNode {
  try {
    return compiler(withoutComments(text), {
      wrapper: Fragment,
      forceBlock: true,
      disableParsingRawHTML: true,
      preserveFrontmatter: true,
      slugify: (title) => PREFIX + headingName(title),
      overrides,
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
export const MarkdownText = memo(({ text }: { text: string }) => <div className={classes.text} data-markdown>{format(text)}</div>)
