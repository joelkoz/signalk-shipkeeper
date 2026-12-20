import type { UseFormReturnType } from '@mantine/form'
import type { ReactNode } from 'react'

/** A form field for one of our own controls, with the field's type. Inputs from Mantine take `getInputProps`. */
export function field<V extends Record<string, unknown>, K extends keyof V & string>(form: UseFormReturnType<V>, name: K) {
  const { onChange, error } = form.getInputProps(name)
  return { value: form.getValues()[name], onChange: onChange as (value: V[K]) => void, error: error as ReactNode }
}
