/** "1.2 MB", in the units phones and computers show for files. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`
  const units = ['kB', 'MB', 'GB']
  let value = bytes / 1000
  let i = 0
  for (; value >= 999.5 && i < units.length - 1; i++) value /= 1000
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${units[i]}`
}
/** An address a browser may open. Anything else, such as a shelf or a file path, is shown as text. */
export function webAddress(locator: string | null): string | null {
  try {
    const url = new URL(locator ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
export const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)
