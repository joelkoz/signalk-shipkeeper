// What was open last in each tab, until the browser tab is closed (D82).
const KEY = 'shipkeeper:last'

function read(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}
const last = read()
/** Records just deleted. A list can still show one for a moment. */
const gone = new Set<string>()

export const lastViewed = (tab: string): string | undefined => last[tab]
export function remember(tab: string, id: string) {
  gone.delete(id)
  if (last[tab] === id) return
  last[tab] = id
  sessionStorage.setItem(KEY, JSON.stringify(last))
}
/** For a record that was deleted or left its list, so that no list opens it again by itself. */
export function forget(id: string) {
  gone.add(id)
  for (const tab of Object.keys(last)) if (last[tab] === id) delete last[tab]
  sessionStorage.setItem(KEY, JSON.stringify(last))
}

/** The entry to open in a tab where nothing is selected yet. Undefined when there is none. */
export function firstToOpen(listed: readonly string[], before: string | undefined, elsewhere = false): string | undefined {
  return before !== undefined && (elsewhere || listed.includes(before)) ? before : listed.find((id) => !gone.has(id))
}
