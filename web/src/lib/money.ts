import { readNumber } from './numbers'

// Amounts are exact decimal text and never become floating point numbers.
export function formatMoney(amount: string, currency: string): string {
  const places = amount.split('.')[1]?.length ?? 0
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: Math.max(2, places) })
  return format.format(amount as unknown as number)
}
/** Cleans typed money to the decimal text the server takes, or null if it is not an amount or could mean two. */
export function parseMoney(typed: string): string | null {
  const r = readNumber(typed)
  return r.kind === 'number' && /^\d{1,12}(\.\d{1,4})?$/.test(r.text) ? r.text : null
}
export const currencies = (): string[] => Intl.supportedValuesOf('currency')
