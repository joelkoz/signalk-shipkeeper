import type { ReactNode } from 'react'
import classes from './Facts.module.css'

/** Labeled values, such as the details of a record. Skips entries without a value. Help is an icon beside the label. */
export function Facts({ items }: { items: [label: string, value: ReactNode, help?: ReactNode][] }) {
  return (
    <dl className={classes.facts}>
      {items.map(([label, value, help]) =>
        value === null || value === undefined || value === false || value === '' ? null : (
          <div key={label} className={classes.fact}>
            <dt>{label}{help}</dt>
            <dd>{value}</dd>
          </div>
        )
      )}
    </dl>
  )
}
