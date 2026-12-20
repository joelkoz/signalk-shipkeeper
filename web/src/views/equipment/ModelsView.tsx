import { Button } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useRecord, useRecords } from '../../api/queries'
import type { Model } from '../../api/types'
import { back, link, navigate, useRoute } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ListTotal, Tools } from '../../components/ListTools'
import { modelText } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { useSession } from '../../session/session'
import forms from './Form.module.css'
import { ModelForm } from './pickers'

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export default function ModelsView() {
  const route = useRoute('models', 'newModel')
  return route.name === 'newModel' ? <NewModel like={route.search.like} /> : <ModelList search={route.search.search ?? ''} />
}

function ModelList({ search }: { search: string }) {
  const { canWrite } = useSession()
  const models = useRecords('shipkeeperModels')
  const { data: units } = useRecords('shipkeeperComponents')
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return (
    <>
      <PageHeader
        title="Models"
        subtitle="Manuals and recommended maintenance, shared by every unit of a model."
        back={{ label: 'Equipment', href: link('equipment') }}
        actions={
          canWrite && (
            <Button component="a" href={link('newModel')} leftSection={<IconPlus size={18} aria-hidden />}>
              Add model
            </Button>
          )
        }
      />
      <Panel flush>
        <QueryState query={models} what="models">
          {(all) => {
            if (!all.length) return <EmptyState title="No models yet">Add a model to keep its manuals and recommended maintenance in one place.</EmptyState>
            const found = all
              .filter((m) => words.every((w) => modelText(m).toLocaleLowerCase().includes(w)))
              .sort((a, b) => modelText(a).localeCompare(modelText(b)))
            return (
              <>
                <Tools>
                  <LateInput type="search" aria-label="Search models" value={search} onCommit={(text) => navigate(link('models', { search: text || undefined }), { replace: true })} />
                </Tools>
                <ListTotal>{some(found.length, 'model')}</ListTotal>
                <ul className={rows.list}>
                  {found.map((m) => {
                    const aboard = units?.filter((u) => u.modelId === m.id && u.status === 'installed').length
                    return (
                      <li key={m.id}>
                        <a className={rows.row} href={link('model', { id: m.id })}>
                          <span className={rows.title}>{modelText(m)}</span>
                          <span className={rows.target}>
                            {aboard !== undefined && `${some(aboard, 'unit')} aboard · `}
                            {some(m.templateIds.length, 'recommendation')} · {some(m.manualIds.length, 'manual')}
                          </span>
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </>
            )
          }}
        </QueryState>
      </Panel>
    </>
  )
}

function NewModel({ like }: { like?: string }) {
  const base = useRecord('shipkeeperModels', like)
  if (like) return <QueryState query={base} what="the model to copy">{(m) => <NewModelForm base={m} />}</QueryState>
  return <NewModelForm />
}

function NewModelForm({ base }: { base?: Model }) {
  return (
    <div className={forms.form}>
      <PageHeader title={base ? `Add a variant of ${base.manufacturer} ${base.modelNumber}` : 'Add a model'} back={{ label: 'Models', href: link('models') }} />
      <Panel>
        <ModelForm
          start={base && { manufacturer: base.manufacturer, modelNumber: base.modelNumber, variant: '' }}
          onCancel={() => back(link('models'))}
          onSaved={(id) => navigate(link('model', { id }), { replace: true })}
        />
      </Panel>
    </div>
  )
}
