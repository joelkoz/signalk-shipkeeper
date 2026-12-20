// Converts the units people write down into the ones ShipKeeper stores.
import { tidy } from './util.mjs'

const STORED = { runtime: 's', distance: 'm', cycles: 'count', volume: 'm3' }
const FACTORS = {
  runtime: { s: 1, min: 60, h: 3600 },
  distance: { m: 1, km: 1000, nmi: 1852, mi: 1609.344 },
  cycles: { count: 1 },
  volume: { m3: 1, L: 0.001, gal: 0.003785411784, galUK: 0.00454609 }
}

/** The stored form of a quantity, with its unit filled in. */
export const storedQuantity = ({ kind, name = null, unit }) => (kind === 'custom' ? { kind, unit, name } : { kind, unit: STORED[kind], name: null })
export const unitsFor = (quantity) => (quantity.kind === 'custom' ? [quantity.unit] : Object.keys(FACTORS[quantity.kind]))

/** The value in storage units, or null if the unit doesn't fit the quantity. */
export function convert(quantity, value, unit) {
  const factors = quantity.kind === 'custom' ? { [quantity.unit]: 1 } : FACTORS[quantity.kind]
  const factor = factors && Object.hasOwn(factors, unit) ? factors[unit] : undefined
  return factor === undefined ? null : tidy(value * factor)
}
/** A stored value as people usually say it. */
export function say(quantity, value) {
  if (value === null || value === undefined) return 'unknown'
  const round = (n) => Number(n.toFixed(2))
  if (quantity?.kind === 'runtime') return `${round(value / 3600)} h`
  if (quantity?.kind === 'distance') return `${round(value / 1852)} nmi`
  return quantity?.unit ? `${value} ${quantity.unit}` : String(value)
}
