import { Anchor, Button, Text } from '@mantine/core'
import { useRecord, useRecords } from '../../api/queries'
import type { Model } from '../../api/types'
import { link, navigate } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { Tag } from '../../components/labels'
import { modelText } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionAction } from '../../components/SectionAction'
import { QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { useEditInPlace } from '../../components/useEditInPlace'
import { termsText } from '../../lib/procedure'
import { useSession } from '../../session/session'
import { DocumentLinks } from './DocumentLinks'
import classes from './Equipment.module.css'
import { ModelForm } from './pickers'

export function ModelDetail({ id, search }: { id: string; search?: string }) {
  const model = useRecord('shipkeeperModels', id)
  return (
    <QueryState query={model} what="this model" header={<PageHeader title="Equipment type" back={{ label: 'Equipment types', href: link('models', { search }) }} />}>
      {(m) => <Detail model={m} search={search} />}
    </QueryState>
  )
}

function Detail({ model, search }: { model: Model; search?: string }) {
  const { canWrite } = useSession()
  const confirm = useConfirm()
  const save = useSave()
  const edit = useEditInPlace()
  const { data: models } = useRecords('shipkeeperModels')
  const unitList = useRecords('shipkeeperComponents')
  const units = unitList.data
  const recommendations = useRecords('shipkeeperTemplates', { modelId: model.id })
  const name = modelText(model)
  const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()
  const variants = models?.filter((m) => m.id !== model.id && same(m.manufacturer, model.manufacturer) && same(m.modelNumber, model.modelNumber)) ?? []
  const uses = units?.filter((u) => u.modelId === model.id).sort((a, b) => a.status.localeCompare(b.status) || a.displayName.localeCompare(b.displayName))
  async function remove() {
    if (!(await confirm({ title: `Delete ${name}?`, body: 'This works only if no unit uses this model and it has no recommendations. Linked documents stay.', action: 'Delete model', danger: true }))) return
    if (await save.operation('removeRecord', { type: 'models', id: model.id, expectedRevision: model.revision })) {
      toast.success(`${name} was deleted.`)
      navigate(link('models'), { replace: true })
    }
  }
  if (edit.editing) {
    return (
      <div className={classes.form} ref={edit.form}>
        <PageHeader title={`Edit ${name}`} name={name} />
        <Panel>
          <Text mb="md">The new name shows on every unit of this model.</Text>
          <ModelForm model={model} onCancel={edit.stop} onSaved={edit.stop} />
        </Panel>
      </div>
    )
  }
  return (
    <>
      <PageHeader
        title={name}
        subtitle={variants.length > 0 && <>Other variants: {variants.map((v, i) => <span key={v.id}>{i > 0 && ', '}<Anchor inherit href={link('model', { id: v.id })}>{v.variant ?? 'no variant'}</Anchor></span>)}</>}
        back={{ label: 'Equipment types', href: link('models', { search }) }}
        actions={
          canWrite && (
            <>
              <Button variant="default" ref={edit.button} onClick={edit.start}>Edit</Button>
              <Button variant="default" component="a" href={link('newModel', { like: model.id, search })}>Add variant</Button>
              <Button variant="default" color="red" onClick={() => void remove()} loading={save.busy}>Delete</Button>
            </>
          )
        }
      />
      <div className={classes.sections}>
        <SaveNotice save={save} />
        <Panel
          title="Recommended maintenance"
          count={recommendations.data?.length}
          flush
          fold="model/recommendations"
          problem={<QueryProblem query={recommendations} what="recommendations" />}
          actions={canWrite && <SectionAction label="Add recommendation" href={link('newRecommendation', { model: model.id, search })} />}
        >
          <QueryState query={recommendations} what="recommendations">
            {(list) =>
              list.length ? (
                <ul className={rows.list}>
                  {[...list].sort((a, b) => a.procedure.title.localeCompare(b.procedure.title)).map((t) => (
                    <li key={t.id}>
                      <a className={rows.row} href={link('recommendation', { model: model.id, id: t.id, search })}>
                        <span className={rows.title}>{t.procedure.title}</span>
                        <span className={rows.target}>{termsText(t.procedure)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={classes.none}>None yet. Each one you add gives every installed unit of this model its own schedule.</p>
              )
            }
          </QueryState>
        </Panel>
        <DocumentLinks title="Manuals" fold="model/manuals" ownerKind="model" ownerId={model.id} none="No manuals linked." />
        <Panel title="Units" count={uses?.length} flush fold="model/units" problem={<QueryProblem query={unitList} what="the units of this model" />}>
          <QueryState query={unitList} what="the units of this model">
          {() => uses?.length ? (
            <ul className={rows.list}>
              {uses.map((u) => (
                <li key={u.id}>
                  <a className={rows.row} href={link('component', { id: u.id })}>
                    <span className={rows.title}>{u.displayName}</span>
                    <span className={rows.target}>{u.status === 'retired' && <Tag>Retired</Tag>} {u.serialNumber && `S/N ${u.serialNumber}`}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className={classes.none}>No unit uses this model.</p>
          )}
          </QueryState>
        </Panel>
      </div>
    </>
  )
}
