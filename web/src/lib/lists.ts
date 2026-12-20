export const isIdList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string')

/** Linked records are added and removed one at a time, so another person's link is not undone by keeping mine. */
export const mergeList = (base: string[], mine: string[], latest: string[]): string[] => [
  ...latest.filter((id) => mine.includes(id) || !base.includes(id)),
  ...mine.filter((id) => !base.includes(id) && !latest.includes(id))
]
