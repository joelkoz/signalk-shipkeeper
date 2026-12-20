// Converts between storage units (seconds, metres, counts, m3) and what a
// person reads. A meter fed by a Signal K path follows that path's display
// unit. Everything else uses hours, nautical miles, counts and litres.
import type { Meter } from '../api/types'
import { readNumber } from './numbers'

type Quantity = Pick<Meter['quantity'], 'kind' | 'unit'>

export interface DisplayUnit {
  symbol: string
  decimals: number
  toDisplay(stored: number): number
  toStored(shown: number): number
}
/** As the server resolves it in a path's metadata. */
export interface ServerUnits {
  units?: string
  displayUnits?: { formula?: string; inverseFormula?: string; symbol?: string; displayFormat?: string }
}

/** Removes noise from binary fractions, so 2,450 h stored in seconds comes back exactly. */
const tidy = (value: number) => Number(value.toPrecision(12))
const scaled = (symbol: string, factor: number, decimals: number): DisplayUnit => ({
  symbol,
  decimals,
  toDisplay: (stored) => tidy(stored / factor),
  toStored: (shown) => tidy(shown * factor)
})

const STORAGE = { runtime: 's', distance: 'm', cycles: 'count', volume: 'm3', custom: '' }
const DEFAULTS: Record<Exclude<Quantity['kind'], 'custom'>, DisplayUnit> = {
  runtime: scaled('h', 3600, 1),
  distance: scaled('nmi', 1852, 1),
  cycles: scaled('cycles', 1, 0),
  volume: scaled('L', 0.001, 1)
}

export function displayUnit(quantity: Quantity, server?: ServerUnits | null): DisplayUnit {
  return fromServer(quantity, server) ?? (quantity.kind === 'custom' ? scaled(quantity.unit ?? '', 1, 2) : DEFAULTS[quantity.kind])
}

/** Signal K spells some units out. These are what a gauge shows. */
const SHORT: Record<string, string> = { hour: 'h', hr: 'h', minute: 'min', second: 's', day: 'days' }

function fromServer(quantity: Quantity, server?: ServerUnits | null): DisplayUnit | null {
  const units = server?.displayUnits
  if (!units?.formula || !units.inverseFormula || !units.symbol || quantity.kind === 'cycles') return null
  if (server!.units !== undefined && server!.units !== (quantity.unit ?? STORAGE[quantity.kind])) return null
  const forward = arithmetic(units.formula)
  const back = arithmetic(units.inverseFormula)
  // Durations such as HH:MM:SS are functions, which cannot be typed back in.
  if (!forward || !back) return null
  const probe = back(forward(1000))
  if (!Number.isFinite(probe) || Math.abs(probe - 1000) > 1) return null
  return {
    symbol: SHORT[units.symbol] ?? units.symbol,
    decimals: /\.(0+)/.exec(units.displayFormat ?? '')?.[1]?.length ?? (units.displayFormat ? 0 : 1),
    toDisplay: (stored) => tidy(forward(stored)),
    toStored: (shown) => tidy(back(shown))
  }
}

/** Reads a formula of numbers, `value`, + - * / and brackets. Null for anything else. */
export function arithmetic(formula: string): ((value: number) => number) | null {
  const tokens = formula.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z_]\w*|[-+*/()]|\S/gi) ?? []
  let at = 0
  type Node = (value: number) => number
  const take = (token: string) => tokens[at] === token && ++at > 0
  const fail = (): never => {
    throw new Error('unsupported')
  }
  const atom = (): Node => {
    const token = tokens[at++]
    if (token === '(') {
      const inner = sum()
      return take(')') ? inner : fail()
    }
    if (token === '-') {
      const inner = atom()
      return (v) => -inner(v)
    }
    if (token === 'value') return (v) => v
    const number = Number(token)
    return token === undefined || Number.isNaN(number) ? fail() : () => number
  }
  const product = (): Node => {
    let left = atom()
    for (;;) {
      const a = left
      if (take('*')) {
        const b = atom()
        left = (v) => a(v) * b(v)
      } else if (take('/')) {
        const b = atom()
        left = (v) => a(v) / b(v)
      } else return left
    }
  }
  const sum = (): Node => {
    let left = product()
    for (;;) {
      const a = left
      if (take('+')) {
        const b = product()
        left = (v) => a(v) + b(v)
      } else if (take('-')) {
        const b = product()
        left = (v) => a(v) - b(v)
      } else return left
    }
  }
  try {
    const result = sum()
    return at === tokens.length ? result : null
  } catch {
    return null
  }
}

/** A stored amount with its unit, such as "2,450 h". Rounds for display only. */
export function formatAmount(stored: number, unit: DisplayUnit): string {
  return `${formatNumber(unit.toDisplay(stored), unit.decimals)} ${unit.symbol}`
}
export const formatNumber = (value: number, decimals: number) =>
  // Adding zero turns -0 into 0.
  new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals }).format(Number(value.toFixed(decimals)) + 0)

/** Text for an editable field: no grouping, so it can be typed over. */
export function amountText(stored: number, unit: DisplayUnit): string {
  const text = String(Number(unit.toDisplay(stored).toFixed(unit.decimals)) + 0)
  // Our own text must read back as it was meant in every language, which a further zero ensures.
  return readNumber(text).kind === 'unclear' ? `${text}0` : text
}

/** The stored amount for what someone typed. Null is blank, and NaN is not a number. */
export function parseAmount(text: string, unit: DisplayUnit): number | null {
  const typed = parseDecimal(text)
  return typed === null || Number.isNaN(typed) ? typed : unit.toStored(typed)
}
/** Null is blank. NaN is not a number, or one that could mean two things: `numberProblem` says which. */
export function parseDecimal(text: string): number | null {
  const r = readNumber(text)
  return r.kind === 'blank' ? null : r.kind === 'number' ? Number(r.text) : NaN
}
