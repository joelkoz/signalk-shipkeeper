// The controls above a list, and the filters in use. The search box is LateInput.
import { Button, CloseButton } from '@mantine/core'
import type { ReactNode } from 'react'
import classes from './ListTools.module.css'

export const Tools = ({ children }: { children: ReactNode }) => <div className={classes.tools}>{children}</div>

/** Every filter in use, each removable on its own. */
export function ActiveFilters({ filters, onClear }: { filters: { key: string; text: string; remove(): void }[]; onClear?(): void }) {
  if (!filters.length) return null
  return (
    <div className={classes.active} role="group" aria-label="Active filters">
      {filters.map(({ key, text, remove }) => (
        <span key={key} className={classes.chip}>
          {text}
          <CloseButton size={44} iconSize={18} aria-label={`Remove filter: ${text}`} onClick={remove} />
        </span>
      ))}
      {onClear && (
        <Button variant="subtle" onClick={onClear}>
          Clear filters
        </Button>
      )}
    </div>
  )
}

/** How many records match, announced when it changes. */
export const ListTotal = ({ children }: { children: ReactNode }) => (
  <div className={classes.total} role="status">
    {children}
  </div>
)
