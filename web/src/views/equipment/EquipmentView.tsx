import { useRoute } from '../../app/router'
import { ListDetail } from '../../components/ListDetail'
import { ComponentDetail } from './ComponentDetail'
import { Explorer } from './Explorer'

/** The equipment explorer, one component, or both when there is room. */
export default function EquipmentView() {
  const route = useRoute('equipment', 'component')
  const selected = route.name === 'component' ? route.params.id : null
  return (
    <ListDetail label="Equipment list" selected={selected} list={(beside) => <Explorer search={route.search} selected={selected} beside={beside} />}>
      {selected && <ComponentDetail key={selected} id={selected} />}
    </ListDetail>
  )
}
