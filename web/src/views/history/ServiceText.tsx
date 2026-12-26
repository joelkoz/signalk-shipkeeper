// Short texts about one service, the same in lists and in the record.
import { Anchor } from '@mantine/core'
import type { Completion, HistoryItem } from '../../api/types'
import { link } from '../../app/router'
import { Tag } from '../../components/labels'
import { ReadingText } from '../../components/ReadingField'
import { type MeterInfo, useMeters } from '../../components/useMeters'
import { formatDate } from '../../lib/dates'
import { formatMoney } from '../../lib/money'
import { formatAmount } from '../../lib/units'
import { QUALITY } from '../../lib/words'

/** Null when no cost was recorded. Zero means it was free (D28). */
export function costText({ cost, currency }: Pick<Completion, 'cost' | 'currency'>): string | null {
  if (cost === null || currency === null) return null
  return /^0+(\.0*)?$/.test(cost) ? 'No cost' : formatMoney(cost, currency)
}

/** The reading at service with its quality, or nothing for work without a meter. */
export function ServiceReading({ reading }: { reading: Completion['reading'] }) {
  const info = useMeters()?.get(reading?.meterId ?? '')
  if (!reading || !info) return null
  if (reading.quality === 'unknown') return <>Unknown</>
  return (
    <>
      <ReadingText info={info} physical={reading.physicalReading} cumulative={reading.cumulativeReading} />
      {/* The reading is waiting for review or was discarded, so its counter is not settled. */}
      {reading.physicalReading !== null && reading.cumulativeReading === null && <> <Tag>Total unknown</Tag></>}
      {reading.quality === 'estimated' && (
        <>
          {' '}
          <Tag>Estimated</Tag>
        </>
      )}
    </>
  )
}

/** The other meter that the task asked to have read, as that meter has it now (D86). */
export function SecondReading({ reading }: { reading: NonNullable<Completion['secondReading']> }) {
  const info = useMeters()?.get(reading.meterId)
  if (!info) return null
  return (
    <>
      <Anchor href={link('meter', { id: reading.meterId })} inherit>{info.meter.displayName}</Anchor>{': '}
      <ReadingText info={info} physical={reading.physicalReading} cumulative={reading.cumulativeReading} />
      {reading.status !== 'accepted' && <> <Tag>{reading.status === 'held' ? 'Needs review' : 'Discarded'}</Tag></>}
    </>
  )
}

/** The same as plain text, for saying what changed. */
export const readingWords = ({ physicalReading, cumulativeReading, quality }: NonNullable<Completion['reading']>, { unit }: MeterInfo) =>
  physicalReading === null ? 'Unknown' : `${formatAmount(physicalReading, unit)}, ${QUALITY[quality].toLowerCase()}${cumulativeReading === null ? ', total unknown' : ''}`

export const dateWords = (date: string | null) => (date ? formatDate(date) : 'date unknown')
/** "Change oil, Port Engine, 3 Jan 2026", to tell services apart out of context. */
export const serviceName = ({ task, targetName }: HistoryItem) => `${task.title}, ${targetName}, ${dateWords(task.completion!.serviceDate)}`
export const services = (n: number) => `${n} ${n === 1 ? 'service' : 'services'}`

/** "$600.00 and €40.00", never added across currencies. */
export const totalText = (costs: Record<string, string>) =>
  new Intl.ListFormat(undefined, { type: 'conjunction' }).format(Object.entries(costs).map(([currency, amount]) => formatMoney(amount, currency)))
/** Jobs that these services are part of, without being among them. Their cost is in no total, as it can cover other work too (D121). */
export const sharedText = ({ total, services: n, costs }: { total: number; services: number; costs: Record<string, string> }) =>
  `Not included: ${totalText(costs)} for ${total === 1 ? '1 job' : `${total} jobs`} that ${n} of these services ${n === 1 ? 'is' : 'are'} part of`
export const missingText = (n: number) => `${n} without a recorded cost`
