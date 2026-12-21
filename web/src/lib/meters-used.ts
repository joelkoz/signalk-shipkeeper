// Which meters a piece of equipment uses (D17, D84): one of each kind, its own
// or else that of the closest unit it is part of. The provider binds schedules
// by the same rule. Here it only chooses what a form offers.

interface Unit {
  id: string
  parentComponentId: string | null
}
interface Measuring {
  id: string
  displayName: string
  componentId: string | null
  quantity: { kind: string; unit?: string; name?: string | null }
}

const kindOf = (m: Measuring) => `${m.quantity.kind}|${m.quantity.unit ?? ''}|${m.quantity.name ?? ''}`

/** Hours first, then by name, so the first is the one a form starts with. */
export function metersUsed<M extends Measuring>(componentId: string, units: readonly Unit[], meters: readonly M[]): M[] {
  const parents = new Map(units.map((u) => [u.id, u.parentComponentId]))
  const found = new Map<string, M>()
  const seen = new Set<string>()
  for (let at: string | null | undefined = componentId; at && !seen.has(at); at = parents.get(at)) {
    seen.add(at)
    for (const m of meters) if (m.componentId === at && !found.has(kindOf(m))) found.set(kindOf(m), m)
  }
  return [...found.values()].sort(
    (a, b) => Number(b.quantity.kind === 'runtime') - Number(a.quantity.kind === 'runtime') || a.displayName.localeCompare(b.displayName)
  )
}

/** The meter of this kind that a schedule of the unit takes when none is chosen (D84). */
export function ruleMeter<M extends Measuring>(componentId: string, units: readonly Unit[], meters: readonly M[], quantity: { kind: string; unit?: string; name?: string | null }): M | undefined {
  const want = `${quantity.kind}|${quantity.kind === 'custom' ? (quantity.unit ?? '') : ''}|${quantity.name ?? ''}`
  return metersUsed(componentId, units, meters).find((m) => `${m.quantity.kind}|${m.quantity.kind === 'custom' ? (m.quantity.unit ?? '') : ''}|${m.quantity.name ?? ''}` === want)
}
