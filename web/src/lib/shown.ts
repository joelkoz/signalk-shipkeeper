// Compares records by what a person can see of them. A revision also rises for
// changes shown elsewhere, such as a document linked to a task.

const REVISIONS = new Set(['revision', 'expectedRevision', 'taskRevision'])

/** A record without its revisions. */
export const visible = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(visible)
    : value && typeof value === 'object'
      ? Object.entries(value)
          .filter(([k, v]) => v !== undefined && !REVISIONS.has(k))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, v]) => [k, visible(v)])
      : value
export const looksTheSame = (a: unknown, b: unknown) => JSON.stringify(visible(a)) === JSON.stringify(visible(b))
