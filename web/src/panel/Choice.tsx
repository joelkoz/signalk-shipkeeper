import { Input } from '@mantine/core'
import { type ReactNode, useId } from 'react'
import { Explain } from '../components/Explained'
import classes from './panel.module.css'

/** One of a few values, all in sight and each a target for a thumb. Choosing the chosen one again takes it back if `clearable`. */
export function Choice<V extends string>({ label, topic, options, value, onChange, clearable = false, error }: {
  label: string
  /** Explains it, as everywhere else (D90). */
  topic?: 'Priority' | 'Severity'
  options: readonly (readonly [V, string])[]
  value: V | null
  onChange(value: V | null): void
  clearable?: boolean
  error?: ReactNode
}) {
  const id = useId()
  return (
    <Input.Wrapper label={<span id={id}>{label}{topic && <Explain topic={topic} />}</span>} labelElement="div" error={error}>
      <div role="group" aria-labelledby={id} className={classes.choices}>
        {options.map(([key, text]) => (
          <button key={key} type="button" className={classes.choice} aria-pressed={key === value} onClick={() => onChange(key === value && clearable ? null : key)}>
            {text}
          </button>
        ))}
      </div>
    </Input.Wrapper>
  )
}
