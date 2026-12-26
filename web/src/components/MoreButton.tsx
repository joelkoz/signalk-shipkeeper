import { Button } from '@mantine/core'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'

/** Shows the fields of a form that are seldom needed. */
export const MoreButton = ({ open, onClick }: { open: boolean; onClick(): void }) => (
  <Button variant="subtle" px="xs" onClick={onClick} aria-expanded={open} leftSection={open ? <IconChevronDown size={18} aria-hidden /> : <IconChevronRight size={18} aria-hidden />}>
    More details
  </Button>
)
