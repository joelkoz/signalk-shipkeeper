// Reads a paged list a block at a time, so that it is one list without gaps or repeats.

/** Entries read at a time. */
export const BLOCK = 50
/** The most that most operations give in one answer. */
const LARGEST = 500

export interface Page {
  items: unknown[]
  /** Every match, read or not. */
  total: number
  page: number
  pageSize: number
}
/** A job shown only to give one of its steps its context (D63) is in no total. */
const counts = (item: unknown) => (item as { matches?: boolean }).matches !== false
/** How many of the total these are. */
export const counted = (items: unknown[]) => items.filter(counts).length

/**
 * The parts as one. Each part repeats the jobs that its steps belong to, and only the
 * first of those is kept: a job comes before its steps, so the rest of them follow
 * where they belong. `fits` is false if something is seen to have changed between the
 * parts. One entry taking the place of another further on is not seen, and can leave
 * out an entry until the notice of that change comes.
 */
function join<P extends Page>(parts: P[], idOf: (item: P['items'][number]) => string): { all: P; fits: boolean } {
  const totals = ({ items, page, pageSize, evaluatedAt, ...rest }: P & { evaluatedAt?: string }) => JSON.stringify(rest)
  const last = parts.at(-1)!
  let fits = parts.every((p) => totals(p) === totals(last))
  const items = new Map<string, unknown>()
  for (const item of parts.flatMap((p) => p.items)) {
    const id = idOf(item)
    if (items.has(id) && !counts(item)) continue
    fits &&= !items.has(id)
    items.set(id, item)
  }
  return { all: { ...last, items: [...items.values()] }, fits }
}

/**
 * Reads the first `want` entries, in whole blocks. `loaded` is what is known to be
 * right already, so that only the next block has to be read. Anything else is read
 * again from the start in as few answers as possible: an answer is right in itself,
 * but between two of them an entry can move from one to the other. `largest` is the
 * most the operation gives in one. `block` is what is read at a time, if not the usual.
 */
export async function readUpTo<P extends Page>(
  read: (page: number, pageSize: number) => Promise<P>, want: number, idOf: (item: P['items'][number]) => string, loaded?: P, largest = LARGEST, block = BLOCK
): Promise<P> {
  const have = loaded ? counted(loaded.items) : 0
  if (loaded && have > 0 && have % block === 0 && want > have && want <= have + block) {
    const { all, fits } = join([loaded, await read(have / block + 1, block)], idOf)
    if (fits) return all
  }
  // Parts of one size, as few as possible and no larger than they have to be.
  const size = Math.max(1, Math.ceil(want / Math.ceil(want / largest) / block)) * block
  for (let attempt = 1; ; attempt++) {
    const parts = [await read(1, size)]
    while (parts.length * size < Math.min(want, parts.at(-1)!.total)) parts.push(await read(parts.length + 1, size))
    const { all, fits } = join(parts, idOf)
    // If changes keep coming, this has to do. Each is announced, so the list is read again after the last one.
    if (fits || attempt === 3) return all
  }
}
