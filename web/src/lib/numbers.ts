// Reads numbers the way people write them: 1,234.5 or 1.234,5 or 1 234,5.
// A number that could mean two things is never guessed at.

export type Reading = { kind: 'number'; /** Plain decimal text, such as "1234.5". */ text: string } | { kind: 'blank' } | { kind: 'unclear'; whole: string; decimal: string } | { kind: 'invalid' }

const separators = (locale?: string) => {
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.6)
  const get = (type: string) => parts.find((p) => p.type === type)?.value
  return { decimal: get('decimal'), group: get('group') }
}
/** Groups of three. India groups the higher ones in pairs. */
const GROUPED = /^\d{1,3}(?:,\d{2,3})*,\d{3}$/
const plain = (digits: string) => digits.replace(/^0+(?=\d)/, '')

/** `locale` is the browser's own unless a test says otherwise. */
export function readNumber(typed: string, locale?: string): Reading {
  const t = typed.trim().replace(/^\u2212/, '-')
  if (t === '') return { kind: 'blank' }
  const sign = t.startsWith('-') ? '-' : ''
  // Spaces and apostrophes only ever group.
  const digits = t.slice(sign.length).trim().replace(/[\s\u00a0\u202f\u2019]/g, "'")
  const number = (whole: string, fraction?: string): Reading => ({ kind: 'number', text: `${sign}${plain(whole || '0')}${fraction ? `.${fraction}` : ''}` })
  const invalid: Reading = { kind: 'invalid' }
  if (!/^[\d.,']*\d[\d.,']*$/.test(digits)) return invalid

  const spaced = digits.includes("'")
  const marks = [...new Set(digits.match(/[.,]/g) ?? [])]
  if (marks.length === 2 && spaced) return invalid
  const last = digits.search(/[.,][^.,]*$/)
  const ungroup = (whole: string): string | null => {
    const mark = /[.,']/.exec(whole)?.[0]
    if (!mark) return whole
    const same = whole.replaceAll(mark, ',')
    return GROUPED.test(same) && !/[.']/.test(same) ? same.replaceAll(',', '') : null
  }
  const split = (): Reading => {
    const [whole, fraction] = [ungroup(digits.slice(0, last)), digits.slice(last + 1)]
    return whole === null || !/^\d*$/.test(fraction) ? invalid : number(whole, fraction)
  }
  if (marks.length === 0) {
    const whole = ungroup(digits)
    return whole === null ? invalid : number(whole)
  }
  // Two kinds of mark, or a mark after spaced groups: the last one is the decimal.
  if (marks.length === 2 || spaced) return split()
  const mark = marks[0]!
  if (digits.split(mark).length > 2) {
    const whole = ungroup(digits)
    return whole === null ? invalid : number(whole)
  }
  // One mark. Only before exactly three digits, and after one to three that don't start with 0, could it group.
  if (!/^[1-9]\d{0,2}[.,]\d{3}$/.test(digits)) return split()
  const { decimal, group } = separators(locale)
  if (mark === '.' && decimal === '.') return split()
  if (mark === ',' && group === ',') return number(digits.replace(',', ''))
  return { kind: 'unclear', whole: `${sign}${digits.replace(mark, '')}`, decimal: `${sign}${digits}0` }
}

/** How to write a number that could mean two things, or undefined if this one is clear. */
export function unclear(typed: string, locale?: string): string | undefined {
  const r = readNumber(typed, locale)
  return r.kind === 'unclear' ? `This can be read two ways. Enter ${r.whole} or ${r.decimal}.` : undefined
}
/** What to say about a number that cannot be used, or undefined if it can. Blank is fine. */
export const numberProblem = (typed: string, locale?: string): string | undefined =>
  unclear(typed, locale) ?? (readNumber(typed, locale).kind === 'invalid' ? 'Enter a number' : undefined)
