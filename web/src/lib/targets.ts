import type { TaskTarget } from '../api/types'

/** `vessel` or `component:<id>`, as used in addresses and pickers. */
export const targetValue = (t: TaskTarget) => (t.kind === 'vessel' ? 'vessel' : `${t.kind}:${t.id}`)
export function parseTarget(value: string | null | undefined): TaskTarget | null {
  if (value === 'vessel') return { kind: 'vessel' }
  const [, kind, id] = /^(component|system|location):([0-9a-f-]{36})$/.exec(value ?? '') ?? []
  return kind && id ? { kind: kind as TaskTarget['kind'], id } : null
}
