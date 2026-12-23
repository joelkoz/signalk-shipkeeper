import { useEffect, useRef, useState } from 'react'
import { currentHash, link, match, navigate, prefillOf, useRoute } from '../../app/router'
import { ListDetail, NEW, useListSearch } from '../../components/ListDetail'
import { useSession } from '../../session/session'
import type { HistorySearch } from './criteria'
import type { ExportChoices } from './export'
import { ExportDialog } from './ExportDialog'
import { HistoryList } from './HistoryList'
import { NewService } from './NewService'
import { startPicking } from './selection'
import { focusAgain } from './SelectionBar'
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
  const opener = useRef<Element | null>(null)
  function open() {
    opener.current = document.activeElement
    setExporting(true)
  }
  function close() {
    setExporting(false)
    focusAgain(opener.current)
  }
  function pick(choices: ExportChoices) {
    // The window can have narrowed to the open service meanwhile. Entries there can keep the page.
    if (route.name !== 'history' && !document.querySelector('[data-list-pane]')) {
      navigate(link('history', search))
      if (match(currentHash())?.name !== 'history') return close()
    }
    setExporting(false)
    startPicking(choices)
  }
  return (
    <>
      <ListDetail
        label="History" tab="history" routes={['history', 'service']} selected={adding ? NEW + prefillOf(route) : selected}
        list={<HistoryList search={search} selected={selected} onExport={open} />}
      >
        {adding ? <NewService search={route.search} /> : selected !== null && <ServiceDetail id={selected} search={search} />}
      </ListDetail>
      {exporting && <ExportDialog search={search} onPick={pick} onClose={close} />}
    </>
  )
}
