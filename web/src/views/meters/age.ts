// How long a reading counts as current, in the largest unit that says it exactly.
export const AGE_UNITS = { day: 86400, hour: 3600, minute: 60, second: 1 } as const
export type AgeUnit = keyof typeof AGE_UNITS

export function ageParts(seconds: number): { amount: number; unit: AgeUnit } {
  const unit = (Object.keys(AGE_UNITS) as AgeUnit[]).find((u) => seconds % AGE_UNITS[u] === 0) ?? 'second'
  return { amount: seconds / AGE_UNITS[unit], unit }
}
export function ageText(seconds: number): string {
  const { amount, unit } = ageParts(seconds)
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`
}
