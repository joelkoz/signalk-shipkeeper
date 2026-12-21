// The first working maintenance cycle: two engines of one model, from setup
// through service, generation, a lost response and a restart.
import { expect, it } from 'vitest'
import { createServices, hours } from './harness.js'

it('runs the two-engine cycle from setup to the next forecast', () => {
  const s = createServices()
  const me = { principal: 'ann' }
  const ids = Object.fromEntries(
    ['propulsion', 'room', 'model', 'oil', 'port', 'starboard', 'portHours', 'starboardHours', 'invoice'].map((k) => [k, s.id()])
  ) as Record<string, string>
  s.catalog.systems.put(ids.propulsion!, { name: 'Propulsion' })
  s.catalog.locations.put(ids.room!, { name: 'Engine Room' })
  s.catalog.models.put(ids.model!, { manufacturer: 'Acme', modelNumber: 'D100' })
  s.lifecycle.putTemplate(ids.oil!, {
    modelId: ids.model!,
    procedure: { title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: hours(100) } }
  })
  s.catalog.documents.put(ids.invoice!, { title: 'Invoice 7', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
  const schedule: Record<string, string> = {}
  for (const side of ['port', 'starboard']) {
    s.catalog.components.put(ids[side]!, {
      displayName: side, modelId: ids.model!, locationId: ids.room!, systemIds: [ids.propulsion!]
    })
    s.meters.put(ids[`${side}Hours`]!, { componentId: ids[side]!, displayName: side, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    // The engine's own meter, found without binding it by hand (D84).
    const [definition] = s.schedules.list({ componentId: ids[side]! })
    expect(definition!.meterId).toBe(ids[`${side}Hours`])
    schedule[side] = definition!.id
    s.tasks.backfill(me, {
      definitionId: definition!.id,
      completion: {
        serviceDate: '2026-06-01', dateQuality: 'actual', documentIds: [ids.invoice!],
        reading: { meterId: ids[`${side}Hours`]!, quality: 'actual', physicalReading: hours(side === 'port' ? 920 : 960) }
      }
    })
    s.meters.observeManually(me, ids[`${side}Hours`]!, { physicalReading: hours(1025), observedAt: '2027-01-15T16:00:00Z' })
  }
  const due = (side: string) => s.schedules.forecast(schedule[side]!).due.usage! / 3600
  expect([due('port'), due('starboard')]).toEqual([1020, 1060])
  expect(s.db.get("SELECT count(*) AS n FROM tasks WHERE state = 'pending'")!.n).toBe(0)

  s.enable()
  s.enable()
  const pending = s.db.all<{ id: string }>("SELECT id FROM tasks WHERE state = 'pending'")
  expect(pending).toHaveLength(1)
  const task = s.tasks.get(pending[0]!.id)
  expect(task.target).toEqual({ kind: 'component', id: ids.port })

  s.tasks.complete(me, task.id, task.revision, {
    serviceDate: '2027-01-15', dateQuality: 'actual', observationId: s.meters.get(ids.portHours!).currentObservationId
  })
  expect([due('port'), due('starboard')]).toEqual([1125, 1060])
  expect(s.tasks.get(task.id)).toMatchObject({ state: 'completed', completion: { recorderId: 'ann' } })
  expect(s.db.get('SELECT count(*) AS n FROM completions')!.n).toBe(3)
  expect(s.catalog.linksFor('task', task.id)).toEqual([])
  expect(s.errors).toEqual([])
  s.close()
})
