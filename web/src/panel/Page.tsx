import { ActionIcon, Button } from '@mantine/core'
import { IconChevronLeft, IconExternalLink } from '@tabler/icons-react'
import { type ReactNode, useEffect, useRef } from 'react'
import { toast } from '../components/toast'
import { openFull, useHost } from './host'
import classes from './panel.module.css'

/** One record over the list, with the way back at the top and what can be done at the bottom. */
export function Page({ kind, onBack, actions, children }: { kind: string; onBack(): void; actions?: ReactNode; children: ReactNode }) {
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => back.current?.focus({ preventScroll: true }), [])
  return (
    <section className={classes.page} aria-label={kind}>
      <div className={classes.head}>
        <ActionIcon ref={back} color="gray" onClick={onBack} aria-label="Back">
          <IconChevronLeft size={22} aria-hidden />
        </ActionIcon>
        <span className={classes.kind}>{kind}</span>
      </div>
      <div className={classes.content}>{children}</div>
      {actions && <div className={classes.actions}>{actions}</div>}
    </section>
  )
}

export const showFull = (address?: string) => openFull(address).catch((error) => toast.failure('ShipKeeper could not be opened', error))

/** The way to everything the panel leaves out. Not there if the chart plotter has no windows. */
export function FullPage({ address, children = 'Open in ShipKeeper' }: { address: string; children?: ReactNode }) {
  if (!useHost().windows) return null
  return (
    <div>
      <Button variant="subtle" px="xs" leftSection={<IconExternalLink size={18} aria-hidden />} onClick={() => void showFull(address)}>
        {children}
      </Button>
    </div>
  )
}
