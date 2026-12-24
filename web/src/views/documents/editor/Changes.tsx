import { Input, Text } from '@mantine/core'
import { useMemo } from 'react'
import { textDiff } from '../../../lib/text-diff'
import classes from './Editor.module.css'

/** Unchanged text shown on each side of a change. */
const AROUND = 300
/** The middle of a long stretch that stayed the same left out. */
function shortened(text: string, first: boolean, last: boolean): string {
  const [head, tail] = [first ? 0 : AROUND, last ? 0 : AROUND]
  if (text.length <= head + tail + 100) return text
  return `${head ? `${text.slice(0, head)}…\n` : ''}⋯\n${tail ? `…${text.slice(-tail)}` : ''}`
}

/** What differs between two versions, as they are written. */
export function Changes({ label, before, after }: { label: string; before: string; after: string }) {
  const pieces = useMemo(() => textDiff(before, after), [before, after])
  return (
    <Input.Wrapper label={label} labelElement="div">
      {pieces.every((p) => p.kind === 'same') ? (
        <Text c="dimmed">Nothing is different.</Text>
      ) : (
        <pre className={classes.changes} tabIndex={0} role="group" aria-label={label}>
          {pieces.map((p, i) => (p.kind === 'added' ? <ins key={i}>{p.text}</ins> : p.kind === 'removed' ? <del key={i}>{p.text}</del> : <span key={i}>{shortened(p.text, i === 0, i === pieces.length - 1)}</span>))}
        </pre>
      )}
    </Input.Wrapper>
  )
}
