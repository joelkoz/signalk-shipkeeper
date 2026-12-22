import { ViewOnly } from '../../components/ViewOnly'
import { Lookups } from '../../components/Lookups'
import { useRecord } from '../../api/queries'
import { type Search, back, link } from '../../app/router'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import classes from './Schedules.module.css'
import { TermsEditor } from './TermsEditor'

/** Changes what an owner's own schedule asks for, and how often. */
export function EditSchedule({ id, search }: { id: string; search: Search<'schedules'> }) {
  const schedule = useRecord('shipkeeperDefinitions', id)
  const home = link('schedule', { ...search, id })
  return (
    <div className={classes.form}>
      <PageHeader title="Change a schedule" subtitle={schedule.data?.procedure.title} back={{ label: 'Schedule', href: home }} />
      <ViewOnly />
      <QueryState query={schedule} what="this schedule">
        {(s) => (
          <Lookups>
            {(meters) => <Panel>
              {s.templateId ? (
                'These terms come from the model. Change them there.'
              ) : (
                <TermsEditor
                  owner={{ definitionId: s.id }} revision={s.revision} procedure={s.procedure} meter={s.meterId ? meters.get(s.meterId) : null} reminder={s.completedByReading}
                  onCancel={() => back(home)} onSaved={() => (toast.success('Schedule saved.'), back(home))}
                />
              )}
            </Panel>}
          </Lookups>
        )}
      </QueryState>
    </div>
  )
}
