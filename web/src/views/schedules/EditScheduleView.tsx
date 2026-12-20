import { ViewOnly } from '../../components/ViewOnly'
import { Lookups } from '../../components/Lookups'
import { useRecord } from '../../api/queries'
import { back, link, useRoute } from '../../app/router'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import classes from './Schedules.module.css'
import { TermsEditor } from './TermsEditor'

/** Changes what an owner's own schedule asks for, and how often. */
export default function EditScheduleView() {
  const { params } = useRoute('editSchedule')
  const schedule = useRecord('shipkeeperDefinitions', params.id)
  const home = link('schedule', { id: params.id })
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
                  owner={{ definitionId: s.id }} revision={s.revision} procedure={s.procedure} meter={s.meterId ? meters.get(s.meterId) : null}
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
