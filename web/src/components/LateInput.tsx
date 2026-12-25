import { TextInput, type TextInputProps } from '@mantine/core'
import { IconSearch } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import classes from './LateInput.module.css'

const PAUSE_MS = 350

/**
 * A box that reports its value once typing pauses, for filters. With type
 * `search` it is the search box of a list: name it with `aria-label`.
 */
export function LateInput({ value, onCommit, ...props }: Omit<TextInputProps, 'value' | 'onChange' | 'onBlur'> & { value: string; onCommit(value: string): void }) {
  const [text, setText] = useState(value)
  const committed = useRef(value)
  /** Set only while something typed has not been reported yet. */
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const commit = useRef(onCommit)
  commit.current = onCommit
  useEffect(() => {
    // A change from elsewhere, such as Clear filters or Back, replaces the text. Our own
    // comes back trimmed, and replacing it would swallow a space while someone types.
    if (value.trim() === committed.current.trim()) return
    committed.current = value
    // Someone is typing, as when a default filter arrives late. Their text is reported in a moment, and takes its place.
    if (timer.current === undefined) setText(value)
  }, [value])
  useEffect(() => () => clearTimeout(timer.current), [])
  const search = props.type === 'search'
  const send = (typed: string) => {
    const next = search ? typed.trim() : typed
    clearTimeout(timer.current)
    timer.current = undefined
    if (next === committed.current) return
    committed.current = next
    commit.current(next)
  }
  return (
    <TextInput
      {...(search ? { className: classes.search, placeholder: props['aria-label'], leftSection: <IconSearch size={18} aria-hidden /> } : {})}
      {...props}
      value={text}
      onChange={(event) => {
        const next = event.currentTarget.value
        setText(next)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => send(next), PAUSE_MS)
      }}
      onBlur={() => send(text)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') send(text)
      }}
    />
  )
}
