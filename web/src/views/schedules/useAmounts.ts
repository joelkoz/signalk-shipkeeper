import type { UseFormReturnType } from '@mantine/form'
import { useEffect, useRef } from 'react'
import { type DisplayUnit, amountText, parseAmount } from '../../lib/units'

/**
 * Reads typed amounts exactly. When another meter shows another unit, the text
 * is rewritten to mean the same. The exact amount is kept until someone types,
 * so going back and forth changes nothing.
 */
export function useAmounts<V extends Record<string, unknown>, K extends keyof V & string>(
  form: UseFormReturnType<V>,
  names: readonly K[],
  unit: DisplayUnit | null,
  /** What is measured. A different quantity starts over, with the number as typed. */
  quantity: string,
  stored: Partial<Record<K, number>> = {}
): (name: K) => number | null {
  const kept = useRef<Partial<Record<K, { text: string; amount: number }>>>({})
  const shown = useRef({ unit, quantity })
  const read = (name: K, u: DisplayUnit | null) => {
    const text = form.getValues()[name] as string
    if (kept.current[name]?.text === text) return kept.current[name]!.amount
    const known = stored[name]
    if (known !== undefined && u && text === amountText(known, u)) return known
    return u && parseAmount(text, u)
  }
  useEffect(() => {
    const before = shown.current
    shown.current = { unit, quantity }
    if (before.quantity !== quantity) return void (kept.current = {})
    if (!unit || !before.unit || before.unit.symbol === unit.symbol) return
    for (const name of names) {
      const amount = read(name, before.unit)
      if (amount === null || Number.isNaN(amount)) continue
      const text = amountText(amount, unit)
      kept.current[name] = { text, amount }
      form.setFieldValue(name, text as never)
    }
  }, [unit?.symbol, quantity])
  return (name) => read(name, unit)
}
