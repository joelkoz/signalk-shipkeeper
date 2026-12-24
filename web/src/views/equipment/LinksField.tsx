import { ActionIcon, Button, NativeSelect, Text, TextInput } from '@mantine/core'
import { IconX } from '@tabler/icons-react'
import { type ReactNode, useState } from 'react'
import { LINK_KINDS, type LinkEntry, linkProblems, newLink } from '../../lib/links'
import classes from './Links.module.css'

/** The links of a unit, each in a row of its own (D110). */
export function LinksField({ value, onChange, error, description }: {
  value: LinkEntry[]
  onChange(links: LinkEntry[]): void
  error?: ReactNode
  description: string
}) {
  const [added, setAdded] = useState(-1)
  const problems = linkProblems(value)
  const marked = Boolean(error) && problems.some(Boolean)
  const set = (at: number, change: Partial<LinkEntry>) => onChange(value.map((link, i) => (i === at ? { ...link, ...change } : link)))
  return (
    <fieldset className={classes.links}>
      <legend>Links</legend>
      <Text c="dimmed" size="sm">{description}</Text>
      {value.map((link, i) => {
        const kind = LINK_KINDS[link.kind]
        return (
          <div key={i} role="group" aria-label={`Link ${i + 1}`} className={classes.link}>
            <NativeSelect
              label="Leads to"
              value={link.kind}
              data={Object.entries(LINK_KINDS).map(([value, { name }]) => ({ value, label: name }))}
              onChange={(event) => set(i, { kind: event.currentTarget.value as LinkEntry['kind'] })}
            />
            <TextInput
              label={kind.target} placeholder={kind.example} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus={i === added}
              value={link.target} error={marked && problems[i]} onChange={(event) => set(i, { target: event.currentTarget.value })}
            />
            <TextInput label="Name" placeholder="Optional" autoComplete="off" value={link.label} onChange={(event) => set(i, { label: event.currentTarget.value })} />
            <ActionIcon color="gray" aria-label={`Remove link ${i + 1}`} className={classes.remove} onClick={() => onChange(value.filter((_, at) => at !== i))}>
              <IconX size={20} />
            </ActionIcon>
          </div>
        )
      })}
      {error && !marked && <Text c="var(--mantine-color-error)" size="sm" role="alert">{error}</Text>}
      <Button
        variant="default"
        className={classes.add}
        onClick={() => {
          setAdded(value.length)
          onChange([...value, newLink()])
        }}
      >
        Add link
      </Button>
    </fieldset>
  )
}
