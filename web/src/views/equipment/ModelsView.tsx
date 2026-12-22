import { Button } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useRecord, useRecords } from '../../api/queries'
import type { Model } from '../../api/types'
import { back, here, link, navigate, prefillOf, useRoute } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { ListDetail, NEW, useFirstOpen, useListSearch } from '../../components/ListDetail'
import { ListTotal, Tools } from '../../components/ListTools'
import { modelText } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { useSession } from '../../session/session'
import forms from './Form.module.css'
import { ModelDetail } from './ModelDetail'
import { ModelForm } from './pickers'
import { RecommendationPage } from './RecommendationPage'
import { Switcher } from './Switcher'

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Every model beside one of them, or beside one of its recommendations. */
export default function ModelsView() {
  const route = useRoute('models', 'model', 'newModel', 'newRecommendation', 'recommendation')
  const { search } = useListSearch(route.name, route.search, route.name === 'newModel')
  const model = route.name === 'model' ? route.params.id : route.name === 'newRecommendation' || route.name === 'recommendation' ? route.params.model : null
  const part = route.name === 'recommendation' ? `/${route.params.id}` : route.name === 'newRecommendation' ? `/${NEW}` : ''
  return (
    <ListDetail
      label="Model list" tab="models" routes={['models', 'model']} selected={route.name === 'newModel' ? NEW + prefillOf(route) : model && `${model}${part}`} remembered={model}
      list={<ModelList search={search ?? ''} selected={model} />}
    >
      {route.name === 'newModel' ? (
        <NewModel like={route.search.like} />
      ) : route.name === 'model' ? (
        <ModelDetail id={route.params.id} search={search} />
      ) : (
        model && <RecommendationPage model={model} id={route.name === 'recommendation' ? route.params.id : null} search={search} />
      )}
    </ListDetail>
  )
}

function ModelList({ search, selected }: { search: string; selected: string | null }) {
  const { canWrite } = useSession()
  const models = useRecords('shipkeeperModels')
  const { data: units } = useRecords('shipkeeperComponents')
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const found = (models.data ?? [])
    .filter((m) => words.every((w) => modelText(m).toLocaleLowerCase().includes(w)))
    .sort((a, b) => modelText(a).localeCompare(modelText(b)) || (a.id < b.id ? -1 : 1))
  const href = (id: string) => link('model', { id, search: search || undefined })
  useFirstOpen(models.data && found.map((m) => m.id), href)
  return (
    <>
      <PageHeader
        title="Equipment types"
        switcher={<Switcher at="models" />}
        actions={
          canWrite && (
            <Button component="a" href={link('newModel', { search: search || undefined })} aria-label="Add model" leftSection={<IconPlus size={18} aria-hidden />}>
              Add
            </Button>
          )
        }
      />
      <Panel flush fill>
        <QueryState query={models} what="models">
          {(all) => {
            if (!all.length) return <EmptyState title="No models yet">Add a model to keep its manuals and recommended maintenance in one place.</EmptyState>
            return (
              <>
                <Tools>
                  <LateInput type="search" aria-label="Search models" value={search} onCommit={(text) => navigate(here({ search: text || undefined }), { replace: true })} />
                </Tools>
                <ListTotal>{some(found.length, 'model')}</ListTotal>
                <ListBody listed={search}>
                  <ul className={rows.list}>
                    {found.map((m) => {
                      const aboard = units?.filter((u) => u.modelId === m.id && u.status === 'installed').length
                      return (
                        <li key={m.id}>
                          <a className={rows.row} href={href(m.id)} data-selected={m.id === selected || undefined} aria-current={m.id === selected ? 'true' : undefined}>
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
                </ListBody>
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
  if (like) return <QueryState query={base} what="the model to copy" header={<PageHeader title="Add a variant" back={{ label: 'Equipment types', href: link('models') }} />}>{(m) => <NewModelForm base={m} />}</QueryState>
  return <NewModelForm />
}

function NewModelForm({ base }: { base?: Model }) {
  return (
    <div className={forms.form}>
      <PageHeader title={base ? `Add a variant of ${base.manufacturer} ${base.modelNumber}` : 'Add equipment model'} back={{ label: 'Equipment types', href: link('models') }} />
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
