// What severity and priority mean, a tap away from wherever they are labeled (D90).
import { ActionIcon, Input, Popover, Select, type SelectProps, Text } from '@mantine/core'
import { IconInfoCircle } from '@tabler/icons-react'
import { useEffect, useId, useRef, useState } from 'react'
import { SEVERITY } from '../lib/words'
import classes from './Explained.module.css'

const LEVELS = [
  ['critical', 'Don’t leave the dock until it’s fixed.'],
  ['major', 'Fine for a day trip near home. Fix it before a long cruise.'],
  ['minor', 'A nuisance, but it wouldn’t change your plans.'],
  ['cosmetic', 'Only affects how it looks.']
] as const
const TOPICS = {
  Severity: {
    question: 'What could happen if this is left undone?',
    answer: (
      <dl className={classes.levels}>
        {LEVELS.map(([level, meaning]) => (
          <div key={level}>
            <dt>{SEVERITY[level]}:</dt> <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    )
  },
  Priority: {
    question: 'How soon do you want to do it?',
    answer: <Text size="sm">Your choice, whatever the severity. A major problem can wait while the boat is laid up. ShipKeeper only raises it from Normal to High, once, for a scheduled task that is critical or major and long overdue.</Text>
  }
}
type Topic = keyof typeof TOPICS

/** A mouse on its way to the field below only passes over the icon. */
const PAUSE = 250
/** Long enough to move the mouse from the icon to the text. */
const LINGER = 200

/** Closes the explanation that is open. There is never more than one. */
let closeOpen: (() => void) | null = null
// Registered before any dialog's own listener, so that Escape closes the explanation and not the dialog around it.
globalThis.window?.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || event.isComposing || !closeOpen) return
    event.stopImmediatePropagation()
    closeOpen()
  },
  { capture: true }
)

/** A small (i) that explains its label. Resting the mouse on it is enough. A tap, a click or the keyboard keeps it open. */
export function Explain({ topic }: { topic: Topic }) {
  const [state, setState] = useState<'closed' | 'over' | 'kept'>('closed')
  const opened = state !== 'closed'
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const text = useRef<HTMLDivElement>(null)
  const id = useId()
  const [close] = useState(() => () => {
    clearTimeout(timer.current)
    setState('closed')
  })
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!opened) return
    closeOpen?.()
    closeOpen = close
    return () => {
      if (closeOpen === close) closeOpen = null
    }
  }, [opened])
  const mouse = {
    // Moving, and not entering: a page can also change under a mouse that lies still, as when a dialog closes.
    onPointerMove(event: { pointerType: string }) {
      clearTimeout(timer.current)
      if (event.pointerType === 'mouse') timer.current = setTimeout(() => setState((now) => (now === 'closed' ? 'over' : now)), PAUSE)
    },
    onPointerLeave() {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setState((now) => (now === 'over' ? 'closed' : now)), LINGER)
    }
  }
  const { question, answer } = TOPICS[topic]
  const title = `${topic}: ${question.charAt(0).toLowerCase()}${question.slice(1)}`
  return (
    <>
      <Popover opened={opened} onChange={(open) => !open && close()} width={320} position="bottom-start" shadow="md">
        <Popover.Target>
          <ActionIcon
            className={classes.icon} color="gray" variant="transparent" aria-label={`What ${topic.toLowerCase()} means`} aria-describedby={id}
            onClick={(event) => {
              // Safari leaves the focus elsewhere.
              event.currentTarget.focus()
              clearTimeout(timer.current)
              setState(state === 'kept' ? 'closed' : 'kept')
            }}
            onBlur={(event) => !text.current?.contains(event.relatedTarget) && close()}
            {...mouse}
          >
            <IconInfoCircle size={18} stroke={1.9} aria-hidden />
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown ref={text} maw="calc(100vw - 2rem)" {...mouse}>
          <Text size="sm" fw={600} mb={4}>{title}</Text>
          {answer}
        </Popover.Dropdown>
      </Popover>
      {/* The text opens outside a dialog around the icon, where a screen reader may not go. */}
      <div id={id} hidden>{title} {answer}</div>
    </>
  )
}

/** A choice of severity or priority with its explanation. The icon is beside the label, not in it, so the field keeps its name. */
export function ExplainedSelect({ topic, ...props }: { topic: Topic } & Omit<SelectProps, 'label' | 'id'>) {
  const id = useId()
  return (
    <div>
      <div className={classes.label}>
        <Input.Label htmlFor={id} size="md">{topic}</Input.Label>
        <Explain topic={topic} />
      </div>
      {/* Names the list of choices as well. */}
      <Select {...props} id={id} aria-label={topic} />
    </div>
  )
}
