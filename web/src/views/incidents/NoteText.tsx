import { useOperation } from '../../api/queries'
import { PendingState } from '../../components/states'
import { useMarkdown } from '../documents/markdown-code'

/** The text of a note, formatted. */
export function NoteText({ memoId, document }: { memoId: string; document: { id: string; title: string } }) {
  const text = useOperation('readMemo', { memoId })
  const formatter = useMarkdown()
  if (!text.data || !formatter.data) return <PendingState queries={[text, formatter]} what="this note" />
  const Formatted = formatter.data.MarkdownText
  return <Formatted text={text.data.content} document={document} />
}
