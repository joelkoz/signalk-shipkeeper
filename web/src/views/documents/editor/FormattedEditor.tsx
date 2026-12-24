// The formatted side of the editor. It is large, so it loads when someone edits.
import {
  BlockTypeSelect, BoldItalicUnderlineToggles, CreateLink, InsertTable, ListsToggle, MDXEditor, type MDXEditorMethods, UndoRedo, headingsPlugin, imagePlugin,
  linkDialogPlugin, linkPlugin, listsPlugin, markdown$, markdownShortcutPlugin, quotePlugin, realmPlugin, tablePlugin, thematicBreakPlugin, toolbarPlugin,
  codeBlockPlugin, createRootEditorSubscription$, useCodeBlockEditorContext
} from '@mdxeditor/editor'
import '@mdxeditor/editor/style.css'
import { useComputedColorScheme } from '@mantine/core'
import { BLUR_COMMAND, FOCUS_COMMAND, type LexicalEditor, SKIP_DOM_SELECTION_TAG, getNearestEditorFromDOMNode } from 'lexical'
import { type ReactNode, type Ref, createContext, use, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { readFile } from '../../../api/files'
import { readRecord } from '../../../api/client'
import { MAX_IMAGE_BYTES, imageType, isMarkdown } from '../../../lib/files'
import { leadsTo } from '../AppLink'
import { looksAlike } from '../MarkdownText'
import classes from './Editor.module.css'
import { linkPopupPlace } from './popups'
import { MARKDOWN, rules } from './rules'

export interface FormattedEditorHandle {
  insert(markdown: string): void
  focus(): void
  /** Takes over what was typed in a table cell and not handed over yet. Then `onChange` has told of everything. */
  flush(): void
}
export interface FormattedEditorProps {
  /** Read once. Give another `key` for another text. */
  text: string
  label: string
  disabled: boolean
  /** The text can be edited here, and this is how it is written before any change. */
  onReady(tidied: string): void
  /** It would come out different, so it has to be edited as it is written. */
  onUnfit(): void
  onChange(text: string): void
  /** Something was typed in a table, which the editor hands over only when its cell loses the focus. */
  onTyping(typing: boolean): void
  /** Buttons that belong to the whole editor. */
  tools: ReactNode
  ref?: Ref<FormattedEditorHandle>
}
/** In place of an image that is not in ShipKeeper or cannot be shown. Nothing is fetched for it. */
const NOTHING = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="40"><rect width="240" height="40" fill="#888"/><text x="12" y="26" font-family="sans-serif" font-size="16" fill="#fff">Image not shown</text></svg>')}`

/** Code as it is typed. An editor with colors for each language would be larger than all the rest. */
function CodeBlock({ code }: { code: string }) {
  const { setCode } = useCodeBlockEditorContext()
  return (
    <textarea
      className={classes.code} aria-label="Code" defaultValue={code} rows={Math.min(20, code.split('\n').length + 1)} spellCheck={false}
      onChange={(event) => setCode(event.currentTarget.value)} onKeyDown={(event) => event.nativeEvent.stopImmediatePropagation()}
    />
  )
}

/** Buttons from outside, which can change while the editor stays. */
const Tools = createContext<ReactNode>(null)

function Toolbar() {
  return (
    <>
      <UndoRedo />
      <BoldItalicUnderlineToggles options={['Bold', 'Italic']} />
      <BlockTypeSelect />
      <ListsToggle options={['bullet', 'number', 'check']} />
      <CreateLink />
      <InsertTable />
      {use(Tools)}
    </>
  )
}

export default function FormattedEditor({ text, label, disabled, onReady, onUnfit, onChange, onTyping, tools, ref }: FormattedEditorProps) {
  const dark = useComputedColorScheme('dark') === 'dark'
  const editor = useRef<MDXEditorMethods>(null)
  /** Menus and dialogs of the editor. Outside the dialog around it, they could not get the focus. */
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const typing = useRef(onTyping)
  typing.current = onTyping
  /** The table cell someone is in, which has an editor of its own, and its text as the editor around it knows it. */
  const cell = useRef<{ editor: LexicalEditor; known: string; stop(): void } | null>(null)
  useEffect(() => {
    const entered = ({ target }: FocusEvent) => {
      const inner = target instanceof HTMLElement && target.closest('td, th') ? getNearestEditorFromDOMNode(target) : null
      if (!inner || inner === cell.current?.editor) return
      if (handOver.current()) inner.dispatchCommand(FOCUS_COMMAND, new FocusEvent('focus'))
      cell.current?.stop()
      const watched = { editor: inner, known: JSON.stringify(inner.getEditorState()), stop: () => {} }
      // Typing, pasting, deleting, undoing and formatting all end up here.
      watched.stop = inner.registerUpdateListener(({ editorState, tags }) => {
        const now = JSON.stringify(editorState)
        // This one put the text of the table into the cell.
        if (tags.has(SKIP_DOM_SELECTION_TAG)) watched.known = now
        else if (now !== watched.known) typing.current(true)
      })
      cell.current = watched
    }
    const around = box.current!
    around.addEventListener('focusin', entered)
    return () => {
      around.removeEventListener('focusin', entered)
      cell.current?.stop()
    }
  }, [])
  /**
   * Makes the cell hand over what it has. By itself it does so only when the focus
   * goes straight out of the editor, and not by way of a button or menu of it.
   */
  const handOver = useRef(() => {
    const inner = cell.current
    if (!inner || JSON.stringify(inner.editor.getEditorState()) === inner.known) return false
    inner.editor.dispatchCommand(BLUR_COMMAND, new FocusEvent('blur'))
    return true
  })
  /** The cell has handed over what it had. */
  const handedOver = () => {
    if (cell.current) cell.current.known = JSON.stringify(cell.current.editor.getEditorState())
    typing.current(false)
  }
  useEffect(() => {
    // Closing a menu of the editor can leave the focus nowhere, and then nothing is ever blurred.
    const elsewhere = ({ target }: Event) => {
      if (target instanceof Node && !box.current?.contains(target) && handOver.current()) handedOver()
    }
    const events = ['pointerdown', 'focusin'] as const
    for (const event of events) document.addEventListener(event, elsewhere, true)
    return () => events.forEach((event) => document.removeEventListener(event, elsewhere, true))
  }, [])
  /** The text was read, and can be edited here. */
  const [ready, setReady] = useState(false)
  /** The editor leaves out what the text ends with. */
  const [ending] = useState(() => /\s*$/.exec(text)![0])
  const settled = useRef(false)
  /** `written` is what the editor makes of the text, or null if it cannot read it. */
  const settle = useRef((written: string | null) => {
    if (settled.current) return
    settled.current = true
    if (written === null || !looksAlike(text, written)) return onUnfit()
    setReady(true)
    onReady(written.trim() + ending)
  })
  const pictures = useRef<string[]>([])
  useImperativeHandle(ref, () => ({
    insert: (markdown) => editor.current?.insertMarkdown(markdown),
    focus: () => editor.current?.focus(),
    flush: () => void handOver.current()
  }), [])
  useEffect(() => () => pictures.current.forEach((address) => URL.revokeObjectURL(address)), [])

  const plugins = useMemo(() => {
    /** Only what was uploaded to ShipKeeper is ever loaded (D93). */
    async function preview(source: string): Promise<string> {
      const page = leadsTo(source)?.page
      if (page?.name !== 'document') return NOTHING
      try {
        const found = await readRecord('shipkeeperDocuments', page.params.id)
        const type = found && !isMarkdown(found) && (found.byteLength ?? 0) <= MAX_IMAGE_BYTES ? imageType(found) : null
        if (!type) return NOTHING
        const address = URL.createObjectURL(await readFile(found!.id, type))
        pictures.current.push(address)
        return address
      } catch {
        return NOTHING
      }
    }
    /** Tells when the text was read. The editor's own first change is all there is to go by. */
    const reading = realmPlugin({
      init: (realm) =>
        realm.pub(createRootEditorSubscription$, (root) =>
          // After the listener of the editor itself, which writes the text first. Lexical would call whatever this returns.
          root.registerUpdateListener(() => {
            if (!settled.current) queueMicrotask(() => settle.current(realm.getValue(markdown$)))
          })
        )
    })
    return [
      headingsPlugin({ allowedHeadingLevels: [1, 2, 3, 4, 5, 6] }), listsPlugin(), quotePlugin(), thematicBreakPlugin(),
      linkPlugin({ disableAutoLink: true }), linkDialogPlugin({ onClickLinkCallback: () => {} }), linkPopupPlace(),
      imagePlugin({ imagePreviewHandler: preview, disableImageResize: true, disableImageSettingsButton: true, imageUploadHandler: null }),
      tablePlugin(), codeBlockPlugin({ defaultCodeBlockLanguage: '', codeBlockEditorDescriptors: [{ priority: 0, match: () => true, Editor: CodeBlock }] }),
      markdownShortcutPlugin(), rules(), reading(),
      toolbarPlugin({ toolbarClassName: classes.toolbar, toolbarContents: () => <Toolbar /> })
    ]
  }, [])

  return (
    <div
      ref={box} className={classes.formatted} style={ready ? undefined : { visibility: 'hidden' }}
      onClick={(event) => {
        // Buttons of the editor that do not say what they are, such as those for a link, would send the form around it.
        const button = event.target instanceof Element && event.target.closest('button')
        if (button && !button.hasAttribute('type')) event.preventDefault()
      }}
      onBlur={() =>
        // Once it is known where the focus went. Back in the cell or in a menu of the editor, there may be more to come.
        setTimeout(() => {
          const at = document.activeElement
          if (cell.current?.editor.getRootElement()?.contains(at) || overlay?.contains(at) || at?.closest('[data-toolbar-item], [data-editor-dialog], [data-editor-dropdown]')) return
          handOver.current()
          handedOver()
        })
      }
    >
      <div ref={setOverlay} className={`${classes.popups} ${dark ? 'dark-theme' : ''}`} />
      {overlay && (
        <Tools value={tools}><MDXEditor
          ref={editor} markdown={text} trim={false} suppressHtmlProcessing readOnly={disabled} overlayContainer={overlay}
          className={`${classes.editor} ${dark ? 'dark-theme' : ''}`} contentEditableClassName={classes.text} toMarkdownOptions={MARKDOWN} plugins={plugins}
          translation={(key, normal, values) => (key === 'contentArea.editableMarkdown' ? label : normal.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name] ?? '')))}
          onError={() => queueMicrotask(() => settle.current(null))} onChange={(now) => {
            if (!settled.current) return
            onChange(now.trim() + ending)
            handedOver()
          }}
        /></Tools>
      )}
    </div>
  )
}
