import { useEffect, useState } from 'react'
import { prefillOf, useRoute } from '../../app/router'
import { ListDetail, NEW, useListSearch } from '../../components/ListDetail'
import { useSession } from '../../session/session'
import type { HistorySearch } from './criteria'
import { ExportDialog } from './ExportDialog'
import { HistoryList } from './HistoryList'
import { NewService } from './NewService'
import { ServiceDetail } from './ServiceDetail'

/** The history beside one service. */
export default function HistoryView() {
  const route = useRoute('history', 'service', 'newService')
  const adding = route.name === 'newService'
  const search = useListSearch<HistorySearch>(route.name, route.search, adding)
  const selected = route.name === 'service' ? route.params.id : null
  const { identity } = useSession()
  // Held here, because the list can disappear when the window narrows.
  const [exporting, setExporting] = useState(false)
  // An export belongs to whoever started it.
  useEffect(() => setExporting(false), [identity])
  return (
    <>
      <ListDetail
        label="History" tab="history" routes={['history', 'service']} selected={adding ? NEW + prefillOf(route) : selected}
        list={<HistoryList search={search} selected={selected} onExport={() => setExporting(true)} />}
      >
        {adding ? <NewService search={route.search} /> : selected !== null && <ServiceDetail id={selected} search={search} />}
      </ListDetail>
      {exporting && <ExportDialog search={search} onClose={() => setExporting(false)} />}
    </>
  )
}
