// Asks before something that is hard to take back. Focus returns to the control
// that asked.
import { Button, Group, Modal, Stack, Text } from '@mantine/core'
import { type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { askLeaveWith, currentPath, useLocation } from '../app/router'

/** It may be asked from inside another dialog. */
const ABOVE_DIALOGS = 300

export interface Question {
  title: string
  body: ReactNode
  /** Names the action, such as "Delete entry". */
  action: string
  cancel?: string
  danger?: boolean
}
let answeredBy: Event | undefined
/**
 * Whether the event being handled is the one that just answered a question.
 * Every open dialog hears the same Escape, and only the question should act on it.
 */
export const justAnswered = () => answeredBy !== undefined && window.event === answeredBy

/** Resolves once answered. Leaving the page answers no, and so does aborting `signal`, for a question that no longer applies. */
type Ask = (question: Question, signal?: AbortSignal) => Promise<boolean>
const Context = createContext<Ask>(() => Promise.resolve(false))
/** `if (await confirm({ … })) …` */
export const useConfirm = () => useContext(Context)

interface Asked extends Question {
  answer(yes: boolean): void
}
export function ConfirmProvider({ children }: { children: ReactNode }) {
  // One at a time, in the order asked, so none is ever replaced and left without an answer.
  const [waiting, setWaiting] = useState<Asked[]>([])
  const [opened, setOpened] = useState(false)
  const asked = waiting[0]
  // Still shown while the dialog fades.
  const shown = useRef(asked)
  if (asked) shown.current = asked
  const confirm = useCallback<Ask>(
    (question, signal) =>
      new Promise((answer) => {
        if (signal?.aborted) return answer(false)
        const mine: Asked = { ...question, answer }
        signal?.addEventListener('abort', () => {
          setWaiting((all) => all.filter((q) => q !== mine))
          answer(false)
        })
        setWaiting((all) => [...all, mine])
      }),
    []
  )
  useEffect(() => askLeaveWith((title) => confirm({ title, body: 'They have not been saved.', action: 'Leave', cancel: 'Stay here', danger: true })), [])
  useEffect(() => {
    // The one before was answered or taken back.
    setOpened(false)
    if (!asked) return
    // After the current event, or the Escape that asked would also answer.
    const timer = setTimeout(() => setOpened(true))
    return () => clearTimeout(timer)
  }, [asked])

  useLocation()
  const path = currentPath()
  const answerAll = useRef(() => {})
  answerAll.current = () => {
    if (!waiting.length) return
    setOpened(false)
    setWaiting((all) => all.filter((q) => !waiting.includes(q)))
    for (const question of waiting) question.answer(false)
  }
  useEffect(() => () => answerAll.current(), [path])

  const reply = (yes: boolean) => {
    if (!opened || !asked) return
    answeredBy = window.event
    setOpened(false)
    setWaiting((all) => all.filter((q) => q !== asked))
    asked.answer(yes)
  }
  const question = shown.current
  return (
    <Context value={confirm}>
      {children}
      <Modal opened={opened} onClose={() => reply(false)} title={question?.title} centered zIndex={ABOVE_DIALOGS}>
        <Stack>
          <Text component="div">{question?.body}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => reply(false)} data-autofocus>
              {question?.cancel ?? 'Cancel'}
            </Button>
            <Button color={question?.danger ? 'red' : undefined} onClick={() => reply(true)}>
              {question?.action}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Context>
  )
}
