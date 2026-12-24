// What makes the editor write Markdown that ShipKeeper shows the same way (D114).
// By itself it drops line breaks, and escapes marks inside web addresses.
import { type ImageNode, type MDXEditorProps, $isImageNode, UnrecognizedMarkdownConstructError, addExportVisitor$, addImportVisitor$, createActiveEditorSubscription$, realmPlugin } from '@mdxeditor/editor'
import { $createLineBreakNode, $createTextNode, $isLineBreakNode, type ElementNode, type LexicalNode, TextNode } from 'lexical'

const LINE_BREAK = /^<br\s*\/?>$/i
/** Where text can stand. HTML anywhere else is a block of its own. */
const HOLDS_TEXT = new Set(['paragraph', 'heading', 'tableCell', 'emphasis', 'strong', 'link', 'delete'])
/** Bold, italic, struck through and code. The rest would need HTML, which is shown as text. */
const KNOWN_FORMATS = 1 | 2 | 4 | 16

/** The parts of the tree that these rules look at. */
interface Imported {
  mdastNode: { value: string }
  mdastParent: { type: string } | null
  lexicalParent: LexicalNode
  actions: { getParentFormatting(): number; addAndStepInto(node: LexicalNode): void }
}
interface Exported {
  mdastParent: never
  actions: { appendToParent(parent: never, node: never): void }
}

export const rules = realmPlugin({
  init(realm) {
    realm.pub(addExportVisitor$, [
      {
        priority: 10,
        testLexicalNode: $isLineBreakNode,
        visitLexicalNode: ({ mdastParent, actions }: Exported) => actions.appendToParent(mdastParent, { type: 'break' } as never)
      },
      {
        // A pasted image has a size, which only HTML could keep.
        priority: 10,
        testLexicalNode: $isImageNode,
        visitLexicalNode: ({ lexicalNode, mdastParent, actions }: Exported & { lexicalNode: ImageNode }) =>
          actions.appendToParent(mdastParent, { type: 'image', url: lexicalNode.getSrc(), alt: lexicalNode.getAltText(), title: lexicalNode.getTitle() ?? null } as never)
      }
    ] as never)
    realm.pub(addImportVisitor$, [
      {
        // A comment is not among them. It is hidden, so nobody could see what they are editing.
        // Only this kind of error is reported as a text that does not fit. Any other takes the page down.
        priority: 10,
        testNode: (node: { type: string; value?: string }) => node.type === 'html' && !node.value!.startsWith('<!--'),
        visitNode({ mdastNode, mdastParent, lexicalParent, actions }: Imported) {
          if (!mdastParent || !HOLDS_TEXT.has(mdastParent.type)) throw new UnrecognizedMarkdownConstructError('A block of HTML')
          const node = LINE_BREAK.test(mdastNode.value) ? $createLineBreakNode() : $createTextNode(mdastNode.value)
          if (node instanceof TextNode) node.setFormat(actions.getParentFormatting())
          ;(lexicalParent as ElementNode).append(node)
        }
      },
      {
        // Lines that were only wrapped in the file are one line to a reader.
        priority: 10,
        testNode: 'text',
        visitNode({ mdastNode, actions }: Imported) {
          const node = $createTextNode(mdastNode.value.replace(/[ \t]*\r?\n[ \t]*/g, ' '))
          node.setFormat(actions.getParentFormatting())
          actions.addAndStepInto(node)
        }
      }
    ] as never)
    // Pasted text brings colors and fonts, and a keyboard shortcut underlines.
    realm.pub(createActiveEditorSubscription$, (editor) =>
      editor.registerNodeTransform(TextNode, (node) => {
        if (node.getStyle()) node.setStyle('')
        if (node.getFormat() & ~KNOWN_FORMATS) node.setFormat(node.getFormat() & KNOWN_FORMATS)
      })
    )
  }
})

interface State {
  stack: string[]
  safe(text: string, info: unknown): string
}
/** A web address as it is typed. Every mark in it belongs to it. */
const ADDRESS = /(https?:\/\/[^\s<>]+)/g
export const MARKDOWN: MDXEditorProps['toMarkdownOptions'] = {
  bullet: '-',
  emphasis: '*',
  rule: '-',
  listItemIndent: 'one',
  handlers: {
    break: (_node: unknown, _parent: unknown, state: State) => (state.stack.includes('tableCell') ? '<br>' : state.stack.includes('headingAtx') ? ' ' : '  \n'),
    text: (node: { value: string }, _parent: unknown, state: State, info: { before: string; after: string }) => {
      const parts = node.value.split(ADDRESS)
      return parts
        .map((part, i) =>
          i % 2 ? (state.stack.includes('tableCell') ? part.replaceAll('|', '\\|') : part) : state.safe(part, { ...info, before: parts[i - 1]?.at(-1) ?? info.before, after: parts[i + 1]?.[0] ?? info.after })
        )
        .join('')
    }
  } as never
}
