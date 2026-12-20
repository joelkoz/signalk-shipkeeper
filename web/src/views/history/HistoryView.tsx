import { useEffect, useState } from 'react'
import { useRoute } from '../../app/router'
import { ListDetail } from '../../components/ListDetail'
import { useSession } from '../../session/session'
import { ExportDialog } from './ExportDialog'
import { HistoryList } from './HistoryList'
import { ServiceDetail } from './ServiceDetail'

/** The history, one service, or both side by side when there is room. */
export default function HistoryView() {
  const route = useRoute('history', 'service')
  const selected = route.name === 'service' ? route.params.id : null
  const { identity } = useSession()
  // Held here, because the list can disappear when the window narrows.
  const [exporting, setExporting] = useState(false)
  // An export belongs to whoever started it.
  useEffect(() => setExporting(false), [identity])
  return (
    <>
      <ListDetail label="History" selected={selected} list={(beside) => <HistoryList search={route.search} selected={selected} beside={beside} onExport={() => setExporting(true)} />}>
        {selected !== null && <ServiceDetail id={selected} search={route.search} />}
      </ListDetail>
      {exporting && <ExportDialog search={route.search} onClose={() => setExporting(false)} />}
    </>
  )
}
