import { Group, Select, TextInput } from '@mantine/core'
import type { ReactNode } from 'react'
import { currencies } from '../lib/money'
import { unclear } from '../lib/numbers'
import { byWords } from '../lib/search'
import { session } from '../session/session'

const key = () => `shipkeeper:currency:${session.get().identity}`
/** The currency this account used last in this browser, so it need not be chosen for every invoice. */
export const lastCurrency = () => localStorage.getItem(key())
export const rememberCurrency = (currency: string) => localStorage.setItem(key(), currency)

/** An exact amount and its currency. The amount stays as text and is never rounded. */
export function MoneyField(props: {
  amount: string
  currency: string | null
  onAmount(text: string): void
  onCurrency(currency: string | null): void
  amountError?: ReactNode
  currencyError?: ReactNode
}) {
  return (
    <Group align="flex-start" wrap="nowrap">
      <TextInput
        flex={1}
        miw={0}
        label="Cost"
        inputMode="decimal"
        autoComplete="off"
        value={props.amount}
        onChange={(event) => props.onAmount(event.currentTarget.value)}
        error={unclear(props.amount) ?? props.amountError}
      />
      <Select
        w={120}
        label="Currency"
        searchable
        filter={byWords}
        value={props.currency}
        onChange={props.onCurrency}
        data={currencies()}
        limit={50}
        error={props.currencyError}
      />
    </Group>
  )
}
