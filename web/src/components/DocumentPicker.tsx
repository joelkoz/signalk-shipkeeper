import { MultiSelect, type MultiSelectProps } from '@mantine/core'
import { useRecords } from '../api/queries'
import { byWords } from '../lib/search'

/** Links documents that are already in the index. */
export function DocumentPicker(props: Omit<MultiSelectProps, 'data' | 'value' | 'onChange'> & { value?: string[]; onChange?(ids: string[]): void }) {
  const { data } = useRecords('shipkeeperDocuments')
  return (
    <MultiSelect
      searchable
      filter={byWords}
      clearable
      limit={60}
      nothingFoundMessage={data?.length === 0 ? 'No documents yet' : 'No match'}
      placeholder={props.value?.length ? undefined : 'Search'}
      data={[...(data ?? [])].sort((a, b) => a.title.localeCompare(b.title)).map((d) => ({ value: d.id, label: `${d.title} (${d.type})` }))}
      {...props}
    />
  )
}
