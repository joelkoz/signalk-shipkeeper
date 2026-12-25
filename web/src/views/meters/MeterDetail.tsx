import { ageText } from './age'
import { Lookups } from '../../components/Lookups'
import { FormDialog } from '../../components/FormDialog'
import { call } from '../../api/client'
import { ApiError, explain } from '../../api/errors'
import { Button, Menu, Text } from '@mantine/core'
import { IconAlertTriangle, IconChevronDown } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { refreshAll, useOperation, useRecord, useRecords } from '../../api/queries'
import type { Meter, Result } from '../../api/types'
import { link, navigate } from '../../app/router'
import { type Vessel, useVessel } from '../../app/vessel-day'
import { useConfirm } from '../../components/confirm'
import { Facts } from '../../components/Facts'
import { Tag } from '../../components/labels'
import { targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { ReadingText } from '../../components/ReadingField'
import rows from '../../components/Row.module.css'
import { SaveNotice } from '../../components/SaveNotice'
import { ErrorState, LoadingState, PendingState, QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { type MeterInfo, useMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { MeterForm } from './MeterForm'
import { formatInstant, formatMoment } from '../../lib/dates'
import { termsText } from '../../lib/procedure'
import { formatAmount } from '../../lib/units'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { ReminderForm, ReminderPanel, useReminders } from './Reminder'
import { AdjustOffset, EnterReading, ResetCounter } from './dialogs'
import classes from './Meters.module.css'

export type Reading = Result<'listReadings'>[number]
type Dialog = 'reading' | 'offset' | 'reset' | 'edit' | 'remind'
export const MODES: Record<Meter['sourceMode'], { label: string; description: string }> = {
  manual: { label: 'Entered by hand', description: 'You type in each reading.' },
  signalk: { label: 'Signal K only', description: 'Read from the boat’s network once a day. Readings cannot be typed in.' },
  signalkWithFallback: { label: 'Signal K, or by hand', description: 'Read from the boat’s network once a day. You can also type one in when it is down.' }
}
const DAY = 86_400
const sourceText = (source: 'manual' | 'signalk') => (source === 'signalk' ? 'Signal K' : 'entered by hand')

/** A meter's own page, within the equipment it measures (D17). */
export function MeterDetail({ id }: { id: string }) {
  const record = useRecord('shipkeeperMeters', id)
  const status = useOperation('getGenerationStatus', {})
  const vessel = useVessel()
  // The page follows a changed unit preference. Its dialogs keep the unit they opened with.
  const live = useMeters()?.get(id)
  const header = <PageHeader title="Meter" back={{ label: 'Equipment', href: link('equipment') }} />
  return (
    <QueryState query={record} what="this meter" header={header}>
      {(meter) =>
        vessel ? (
          <Lookups header={header}>
            {/* The list can be a moment behind a meter that was just added. */}
            {() => (live ? <Detail info={{ meter, unit: live.unit }} vessel={vessel} /> : <>{header}<LoadingState /></>)}
          </Lookups>
        ) : (
          <>{header}<PendingState queries={[status]} what="this meter" /></>
        )
      }
    </QueryState>
  )
}

type Review = Result<'previewMeterReview'>
/** "49 h and 50 h". */
const listed = (readings: { physicalReading: number }[], unit: MeterInfo['unit']) => ({
  count: readings.length, text: new Intl.ListFormat('en').format(readings.map((r) => formatAmount(r.physicalReading, unit)))
})
const isAre = (n: number) => (n === 1 ? 'is' : 'are')
const wasWere = (n: number) => (n === 1 ? 'was' : 'were')

function Detail({ info, vessel }: { info: MeterInfo; vessel: Vessel }) {
  const { meter, unit } = info
  const { canWrite } = useSession()
  const offline = useOffline()
  const confirm = useConfirm()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [checking, setChecking] = useState(false)
  const readings = useOperation('listReadings', { meterId: meter.id, limit: 100 })
  const offsets = useOperation('listMeterOffsets', { meterId: meter.id })
  const scheduleList = useRecords('shipkeeperDefinitions')
  const schedules = scheduleList.data
  const targets = useTargets()
  const discarding = useSave()
  const client = useQueryClient()
  async function discard(which: { discard: 'held' } | { discard: 'lastAccepted'; observationId: string }, review?: Review) {
    // Only what was on screen counts as seen. The server refuses if someone entered another reading since.
    const seen = new Set(held.filter((r) => !review || review.readings.some((o) => o.observationId === r.id)).map((r) => r.id))
    if (!(await discarding.operation('dismissHeldReadings', { meterId: meter.id, expectedRevision: meter.revision, ...which, reviewedIds: [...seen] }))) {
      return void refreshAll(client)
    }
    const after = (await readings.refetch()).data?.filter((r) => seen.has(r.id)) ?? []
    const gone = listed(after.filter((r) => r.status === 'dismissed').reverse(), unit)
    const kept = listed(after.filter((r) => r.status === 'accepted').reverse(), unit)
    toast.success(
      [
        which.discard === 'lastAccepted' && 'The last reading was taken back.',
        gone.count > 0 && `${gone.text} ${wasWere(gone.count)} discarded.`,
        kept.count > 0 && `${kept.text} ${wasWere(kept.count)} accepted.`
      ].filter(Boolean).join(' ') || 'The readings were reviewed.'
    )
  }
  const removal = useSave()
  const uses = schedules?.filter((s) => s.meterId === meter.id && s.status !== 'retired')
  const reminders = useReminders(meter.id)
  /** Work that asks for a reading of it, for another reason than to remind you (D86). */
  const asking = schedules?.filter((s) => s.readingMeterId === meter.id && !s.completedByReading && s.status !== 'retired')
  const accepted = readings.data?.find((r) => r.id === meter.currentObservationId)
  const held = readings.data?.filter((r) => r.status === 'held').reverse() ?? []
  const manual = meter.sourceMode !== 'signalk'
  const current = useRef(meter.currentObservationId)
  current.current = meter.currentObservationId

  async function takeBack() {
    if (!accepted) return
    const refused = (problem: unknown) => toast.failure('Nothing was taken back.', problem)
    // The server can refuse, as when the reading before it no longer fits the offset. That is said before anything is promised.
    const which = { discard: 'lastAccepted', observationId: accepted.id } as const
    setChecking(true)
    try {
      await call('previewMeterReview', { meterId: meter.id, expectedRevision: meter.revision, ...which })
    } catch (problem) {
      return refused(problem)
    } finally {
      setChecking(false)
    }
    const sure = await confirm({
      title: 'Take back the last reading?',
      body: `${formatAmount(accepted.physicalReading, unit)} from ${formatMoment(accepted.observedAt, vessel)} is discarded, and the reading before it counts again. A service recorded with it will need correcting.`,
      action: 'Take it back', danger: true
    })
    if (!sure) return
    if (current.current !== accepted.id) return refused(new ApiError(409, { code: 'changed', message: 'A newer reading came in while you were deciding. Look at it first.' }))
    await discard(which)
  }
  async function remove() {
    const sure = await confirm({
      title: `Delete ${meter.displayName}?`,
      body: 'Its readings and counter changes are deleted too. This works only if no service, due point, starting point or reminder uses them. Schedules that use it lose it, and take another meter of its kind on the equipment if there is one.',
      action: 'Delete meter', danger: true
    })
    if (sure && (await removal.operation('removeRecord', { type: 'meters', id: meter.id, expectedRevision: meter.revision }))) {
      toast.success(`${meter.displayName} was deleted.`)
      navigate(link('component', { id: meter.componentId }), { replace: true })
    }
  }
  return (
    <>
      <PageHeader
        title={meter.displayName}
        subtitle={MODES[meter.sourceMode].label}
        // Up to its equipment, also beside the tree, where the meter is a page within that unit (D17).
        back={{ label: targets?.find((t) => t.value === `component:${meter.componentId}`)?.name ?? 'Equipment', href: link('component', { id: meter.componentId }), within: true }}
        actions={
          canWrite && (
            <>
              {manual && <Button onClick={() => setDialog('reading')}>Enter reading</Button>}
              <Menu position="bottom-end" width={260}>
                <Menu.Target>
                  <Button variant="default" rightSection={<IconChevronDown size={16} aria-hidden />}>More</Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item mih={44} onClick={() => setDialog('edit')}>Edit meter</Menu.Item>
                  <Menu.Item mih={44} onClick={() => setDialog('offset')}>Adjust offset</Menu.Item>
                  <Menu.Item mih={44} onClick={() => setDialog('reset')}>Counter reset or replaced</Menu.Item>
                  {accepted && !meter.reviewPending && (
                    <Menu.Item mih={44} disabled={offline || checking} onClick={() => void takeBack()}>Take back the last reading</Menu.Item>
                  )}
                  <Menu.Divider />
                  <Menu.Item mih={44} color="red" disabled={offline} onClick={() => void remove()}>Delete…</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </>
          )
        }
      />
      <div className={classes.sections}>
        <SaveNotice save={removal} />
        <SaveNotice save={discarding} />
        {meter.reviewPending && readings.error && !readings.data && <ErrorState error={readings.error} what="the readings to review" retry={() => void readings.refetch()} />}
        {meter.reviewPending && readings.data && (
          <HeldReview info={info} vessel={vessel} accepted={accepted} held={held} busy={discarding.busy} onDiscard={(which, review) => void discard(which, review)} onReset={() => setDialog('reset')} />
        )}
        <Panel title="Now">
          {meter.physicalReading === null ? (
            <Text>{manual ? 'No reading yet. Enter what the counter shows.' : 'No reading has arrived from Signal K yet.'}</Text>
          ) : (
            <>
              <dl className={classes.reading}>
                <div>
                  <dt>On the counter</dt>
                  <dd>{formatAmount(meter.physicalReading, unit)}</dd>
                </div>
                <div>
                  <dt>Cumulative usage</dt>
                  <dd>{formatAmount(meter.cumulativeReading!, unit)}</dd>
                </div>
              </dl>
              {meter.observedAt && meter.source && (
                <Text mt="sm">
                  Read {formatMoment(meter.observedAt, vessel)}, {sourceText(meter.source)}. {meter.freshness === 'stale' && <Tag>Old reading</Tag>}
                </Text>
              )}
            </>
          )}
          {meter.freshness === 'stale' && (
            <Text c="dimmed">It is older than {ageText(meter.maxAgeSeconds!)}, so what is left before the next service is uncertain.{meter.path !== null && (meter.maxAgeSeconds! <= DAY ? ' ShipKeeper reads Signal K once a day, so choose a limit of more than a day.' : ' ShipKeeper reads Signal K once a day, and equipment that has not run reports nothing.')}</Text>
          )}
          {!manual && <Text c="dimmed" mt="xs">This meter is read only from Signal K. If its total is wrong, adjust the offset.</Text>}
        </Panel>
        {reminders && <ReminderPanel reminders={reminders} onAdd={canWrite && meter.sourceMode === 'manual' ? () => setDialog('remind') : undefined} />}
        <Panel title="Schedules that use it" count={uses?.length} flush fold="meter/schedules" problem={<QueryProblem query={scheduleList} what="its schedules" />}>
          <QueryState query={scheduleList} what="its schedules">
          {() => uses?.length ? (
            <ul className={rows.list}>
              {uses.map((s) => (
                <li key={s.id}>
                  <a className={rows.row} href={link('schedule', { id: s.id })}>
                    <span className={rows.title}>{s.procedure.title}</span>
                    <span className={rows.target}>{targets?.find((t) => t.value === targetValue(s.target))?.name} · {termsText(s.procedure, unit)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className={classes.none}>None.</p>
          )}
          </QueryState>
        </Panel>
        {!!asking?.length && (
          <Panel title="Schedules that ask for a reading" count={asking.length} flush fold="meter/asking">
            <ul className={rows.list}>
              {asking.map((s) => (
                <li key={s.id}>
                  <a className={rows.row} href={link('schedule', { id: s.id })}>
                    <span className={rows.title}>{s.procedure.title}</span>
                    <span className={rows.target}>{targets?.find((t) => t.value === targetValue(s.target))?.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Panel title="Settings">
          <Facts
            items={[
              [
                'Measures',
                <a href={link('component', { id: meter.componentId })}>{targets?.find((t) => t.value === `component:${meter.componentId}`)?.name ?? 'Equipment'}</a>
              ],
              ['Readings', MODES[meter.sourceMode].label],
              ['Signal K path', meter.path],
              ['Offset', formatAmount(meter.currentOffset, unit)],
              ['Reading counts as old after', meter.maxAgeSeconds === null ? 'Never' : ageText(meter.maxAgeSeconds)]
            ]}
          />
        </Panel>
        <Panel title="Recent readings" flush fold="meter/readings" problem={<QueryProblem query={readings} what="readings" />}>
          <QueryState query={readings} what="readings">
            {(list) => {
              const shown = list.filter((r) => r.status !== 'held').slice(0, 10)
              return shown.length ? (
                <ul className={rows.list} aria-label="Recent readings">
                  {shown.map((r) => (
                    <li key={r.id} className={classes.entry}>
                      <span>{r.status === 'dismissed' ? <s>{formatAmount(r.physicalReading, unit)}</s> : <ReadingText info={info} physical={r.physicalReading} cumulative={r.cumulativeReading} />}</span>
                      <span>
                        {formatInstant(r.observedAt, vessel.timeZone)}, {r.recorderId ? `entered by ${r.recorderId}` : sourceText(r.source)}{r.confirmedAt && `, still the same ${formatInstant(r.confirmedAt, vessel.timeZone)}`} {r.status === 'dismissed' && <Tag>Discarded</Tag>}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={classes.none}>None.</p>
              )
            }}
          </QueryState>
        </Panel>
        {(offsets.data ? offsets.data.length > 0 : offsets.error) && (
          <Panel title="Counter changes" count={offsets.data?.length} flush fold="meter/changes" problem={<QueryProblem query={offsets} what="counter changes" />}>
            <QueryState query={offsets} what="counter changes">
              {(changes) => (
                <ul className={rows.list} aria-label="Counter changes">
                  {[...changes].reverse().map((o) => (
                    <li key={o.id} className={classes.entry}>
                      <span>{{ adjustment: 'Offset adjusted', reset: 'Counter reset', replacement: 'Counter replaced' }[o.kind]}</span>
                      <span>
                        {formatInstant(o.effectiveAt, vessel.timeZone)}. Offset {formatAmount(o.previousOffset, unit)} → {formatAmount(o.offset, unit)}. {o.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
          </Panel>
        )}
      </div>
      <FormDialog
        opened={dialog !== null} onClose={() => setDialog(null)}
        title={{ reading: 'Enter reading', offset: 'Adjust offset', reset: 'Counter reset or replaced', edit: `Edit ${meter.displayName}`, remind: 'Remind me to read it' }[dialog ?? 'reading']}
      >
        {dialog === 'edit' && <MeterForm meter={meter} onSaved={() => setDialog(null)} onCancel={() => setDialog(null)} />}
        {dialog === 'reading' && <EnterReading info={info} vessel={vessel} uses={uses?.length ?? 0} onClose={() => setDialog(null)} />}
        {dialog === 'remind' && <ReminderForm meter={meter} onSaved={() => setDialog(null)} onCancel={() => setDialog(null)} />}
        {dialog === 'offset' && <AdjustOffset info={info} uses={uses?.length ?? 0} onClose={() => setDialog(null)} />}
        {dialog === 'reset' && <ResetCounter info={info} vessel={vessel} held={held} onClose={() => setDialog(null)} />}
      </FormDialog>
    </>
  )
}

/** A lower reading never changes anything by itself. The owner says what happened (D20). */
function HeldReview({ info: { meter, unit }, vessel, accepted, held, busy, onDiscard, onReset }: {
  info: MeterInfo
  vessel: Vessel
  accepted: Reading | undefined
  held: Reading[]
  busy: boolean
  onDiscard(which: { discard: 'held' } | { discard: 'lastAccepted'; observationId: string }, review: Review): void
  onReset(): void
}) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const off = busy || offline
  const asks = { meterId: meter.id, expectedRevision: meter.revision }
  const ifHeld = useOperation('previewMeterReview', { ...asks, discard: 'held' }, { enabled: held.length > 0 && !busy })
  const ifAccepted = useOperation('previewMeterReview', { ...asks, discard: 'lastAccepted', observationId: accepted?.id }, { enabled: accepted !== undefined && !busy })
  /** What a choice does to each waiting reading, as the server will apply it. */
  const effect = (query: typeof ifHeld) => {
    if (query.error && !query.data) return explain(query.error)
    if (!query.data) return 'Working out what happens…'
    const ending = (outcome: 'accepted' | 'dismissed') => listed(query.data!.readings.filter((r) => r.outcome === outcome), unit)
    const [gone, kept] = [ending('dismissed'), ending('accepted')]
    return [gone.count > 0 && `${gone.text} ${isAre(gone.count)} discarded.`, kept.count > 0 && `${kept.text} ${kept.count === 1 ? 'fits' : 'fit'} and ${isAre(kept.count)} accepted.`].filter(Boolean).join(' ')
  }
  const line = (label: string, r: Reading) => (
    <li key={r.id}>
      <span>{label}</span>
      <span>
        <strong>{formatAmount(r.physicalReading, unit)}</strong>, {formatInstant(r.observedAt, vessel.timeZone)}, {sourceText(r.source)}
      </span>
    </li>
  )
  return (
    <Panel
      title={
        <span className={classes.warning}>
          <IconAlertTriangle size={20} aria-hidden /> A lower reading needs your review
        </span>
      }
    >
      <Text mb="xs">The counter shows less than before. Until you say why, the last accepted reading stays in use and newer ones wait here.</Text>
      <ul className={classes.compare} aria-label="Readings to compare">
        {accepted && line('Last accepted', accepted)}
        {held.map((r) => line('Waiting', r))}
      </ul>
      {canWrite && (
        <div className={classes.choices}>
          <div className={classes.choice}>
            <Text>The counter was reset or replaced. Total usage carries on from where it was.</Text>
            <Button variant="default" onClick={onReset} disabled={off}>Reset or replaced</Button>
          </div>
          <div className={classes.choice}>
            <Text>{held.length === 1 ? 'The lower reading is wrong.' : 'The lower readings are wrong.'} {effect(ifHeld)}</Text>
            <Button variant="default" onClick={() => onDiscard({ discard: 'held' }, ifHeld.data!)} disabled={off || !ifHeld.data || ifHeld.isError}>
              Discard lower reading{held.length === 1 ? '' : 's'}
            </Button>
          </div>
          {accepted && (
            <div className={classes.choice}>
              <Text>
                The last accepted reading was wrong, such as a typing mistake. {!ifAccepted.isError && `${formatAmount(accepted.physicalReading, unit)} is discarded.`} {effect(ifAccepted)}
              </Text>
              <Button
                variant="default" disabled={off || !ifAccepted.data || ifAccepted.isError}
                onClick={() => onDiscard({ discard: 'lastAccepted', observationId: accepted.id }, ifAccepted.data!)}
              >
                Discard {formatAmount(accepted.physicalReading, unit)}
              </Button>
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}
