// The versions of a text: who saved each, what it said and what it changed (D112).
import { Button, Group, Modal, SegmentedControl, Stack, Text } from '@mantine/core'
import { IconRestore } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useOperation } from '../../../api/queries'
import type { Document, MemoRevision } from '../../../api/types'
import { useLayout } from '../../../app/layout'
import { useConfirm } from '../../../components/confirm'
import rows from '../../../components/Row.module.css'
import { SaveNotice } from '../../../components/SaveNotice'
import { PendingState, QueryState } from '../../../components/states'
import { toast } from '../../../components/toast'
import { useSave } from '../../../components/useSave'
import { formatInstant } from '../../../lib/dates'
import { useOffline } from '../../../session/live'
import { useSession } from '../../../session/session'
import { useVessel } from '../../../app/vessel-day'
import { Changes } from './Changes'

/** "Mar 3, 2027, 2:05 PM by ann, an agent" */
export function savedText({ savedAt, savedBy, byAgent }: Pick<MemoRevision, 'savedAt' | 'savedBy' | 'byAgent'>, timeZone: string): string {
  if (savedAt === null) return 'Added before versions were kept'
  const who = byAgent ? (savedBy ? `an agent as ${savedBy}` : 'an agent') : savedBy
  return `${formatInstant(savedAt, timeZone)}${who ? ` by ${who}` : ''}`
}

export function Versions({ memoId, document, readOnly, onClose }: { memoId: string; document: Pick<Document, 'id' | 'title'>; readOnly: boolean; onClose(): void }) {
  const compact = useLayout() === 'compact'
  const versions = useOperation('listMemoRevisions', { memoId })
  const [chosen, setChosen] = useState<number | null>(null)
  const vessel = useVessel()
  return (
    <Modal opened onClose={onClose} title={`Versions of ${document.title}`} size="75rem" fullScreen={compact} closeButtonProps={{ 'aria-label': 'Close', size: 44 }}>
      <QueryState query={versions} what="the versions">
        {(all) => {
          const open = all.find((v) => v.revision === chosen)
          if (open) return <Version memoId={memoId} document={document} version={open} latest={all[0]!.revision} readOnly={readOnly} onBack={() => setChosen(null)} onRestored={onClose} />
          return (
            <ul className={rows.list}>
              {all.map((v, i) => (
                <li key={v.revision}>
                  <button type="button" className={rows.row} style={{ width: '100%', textAlign: 'start' }} onClick={() => setChosen(v.revision)}>
                    <span className={rows.title}>Version {v.revision}{i === 0 ? ' (now)' : ''}{v.formattingOnly ? ' · Formatting only' : ''}</span>
                    <span className={rows.target}>{savedText(v, vessel?.timeZone ?? 'UTC')}</span>
                    {v.comment && <span>{v.comment}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )
        }}
      </QueryState>
    </Modal>
  )
}

function Version({ memoId, document, version: v, latest, readOnly, onBack, onRestored }: { memoId: string; document: Pick<Document, 'id' | 'title'>; version: MemoRevision; latest: number; readOnly: boolean; onBack(): void; onRestored(): void }) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const vessel = useVessel()
  const [show, setShow] = useState<'text' | 'changes'>(v.revision > 1 ? 'changes' : 'text')
  const text = useOperation('readMemo', { memoId, revision: v.revision })
  const before = useOperation('readMemo', { memoId, revision: Math.max(1, v.revision - 1) })
  const formatter = useQuery({ queryKey: ['code', 'markdown'], queryFn: async () => (await import('../MarkdownText')).MarkdownText, staleTime: Infinity })
  async function restore() {
    const agreed = await confirm({ title: `Restore version ${v.revision}?`, body: 'Its text becomes a new version. The present one stays in the list.', action: 'Restore' })
    if (!agreed) return
    if (!(await save.operation('editMemo', { memoId, expectedRevision: latest, content: text.data!.content, comment: `Restored version ${v.revision}` }))) return
    toast.success(`Version ${v.revision} restored.`)
    onRestored()
  }
  const Formatted = formatter.data
  return (
    <Stack>
      <Group justify="space-between">
        <Button variant="subtle" onClick={onBack}>All versions</Button>
        {canWrite && !readOnly && v.revision !== latest && (
          <Button variant="default" onClick={() => void restore()} loading={save.busy} disabled={offline || !text.data} leftSection={<IconRestore size={18} aria-hidden />}>Restore this version</Button>
        )}
      </Group>
      <div>
        <Text fw={650}>Version {v.revision}{v.formattingOnly ? ' · Formatting only' : ''}</Text>
        <Text c="dimmed">{savedText(v, vessel?.timeZone ?? 'UTC')}</Text>
        {v.comment && <Text>{v.comment}</Text>}
      </div>
      <SaveNotice save={save} />
      {v.revision > 1 && (
        <SegmentedControl aria-label="What to show" value={show} onChange={(value) => setShow(value as 'text')} data={[{ value: 'changes', label: 'What changed' }, { value: 'text', label: 'Whole text' }]} />
      )}
      {!text.data || !before.data || !Formatted ? (
        <PendingState queries={[text, before, formatter]} what="this version" />
      ) : show === 'changes' ? (
        <Changes label={`Changes since version ${v.revision - 1}`} before={before.data.content} after={text.data.content} />
      ) : (
        <Formatted text={text.data.content.replace(/^\ufeff/, '')} document={document} />
      )}
    </Stack>
  )
}
