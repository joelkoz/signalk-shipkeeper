import { useEffect, useState } from 'react'
import { link, prefillOf, useRoute } from '../../app/router'
import { FormDialog } from '../../components/FormDialog'
import { ListDetail, NEW, openAdded, useListSearch } from '../../components/ListDetail'
import { useRecord } from '../../api/queries'
import { MeterDetail } from '../meters/MeterDetail'
import { ComponentDetail } from './ComponentDetail'
import { ComponentForm } from './ComponentForm'
import { EquipmentList } from './EquipmentList'
import { PlaceDetail } from './PlaceDetail'
import { PlaceForm } from './places'
import { type EquipmentSearch, type View, rememberView, rowId, viewBefore } from './tree'

/** The equipment tree beside what is selected in it: a unit, a system or a location (D83). */
export default function EquipmentView() {
  const route = useRoute('equipment', 'component', 'editComponent', 'newComponent', 'system', 'location', 'meter')
  const adding = route.name === 'newComponent'
  const search = useListSearch<EquipmentSearch>(route.name, route.search, adding)
  const place = route.name === 'system' || route.name === 'location' ? route.name : null
  const view: View = place ?? route.search.view ?? viewBefore()
  useEffect(() => rememberView(view), [view])
  // Held here, so that a change of width, which can take the list away, leaves it open.
  const [addingPlace, setAddingPlace] = useState<View | null>(null)
  // A meter's page selects the equipment it measures (D17).
  const meter = useRecord('shipkeeperMeters', route.name === 'meter' ? route.params.id : null)
  const selected =
    route.name === 'equipment' ? null : adding ? NEW + prefillOf(route) : place ? rowId(place, route.params.id) : route.name === 'meter' ? (meter.data?.componentId ?? `meter/${route.params.id}`) : route.params.id
  return (
    <>
      <ListDetail
        label="Equipment list" tab={`equipment:${view}`} routes={['equipment', 'component', 'editComponent', 'system', 'location']} selected={selected}
        list={<EquipmentList search={search} view={view} selected={adding ? null : selected} onAddPlace={setAddingPlace} />}
      >
        {adding ? (
          <ComponentForm id={null} search={route.search} />
        ) : route.name === 'editComponent' ? (
          <ComponentForm id={route.params.id} search={route.search} />
        ) : route.name === 'component' ? (
          <ComponentDetail id={route.params.id} search={route.search} />
        ) : route.name === 'meter' ? (
          <MeterDetail id={route.params.id} />
        ) : (
          place && route.name !== 'equipment' && <PlaceDetail kind={place} id={route.params.id} search={search} />
        )}
      </ListDetail>
      <FormDialog opened={addingPlace !== null} onClose={() => setAddingPlace(null)} title={`Add a ${addingPlace}`}>
        {addingPlace && (
          <PlaceForm
            kind={addingPlace} place={null} onCancel={() => setAddingPlace(null)}
            onSaved={(id) => {
              setAddingPlace(null)
              openAdded(link(addingPlace, { id, view: addingPlace, search: search.search, status: search.status }))
            }}
          />
        )}
      </FormDialog>
    </>
  )
}
