import { Anchor } from '@mantine/core'
import type { Meter } from '../../api/types'
import { link } from '../../app/router'
import { toast } from '../../components/toast'

/** For a person who has moved on: the reading they entered changes nothing until it is reviewed (D20). */
export const reportHeld = ({ id, displayName }: Pick<Meter, 'id' | 'displayName'>) =>
  toast.attention('A lower reading needs your review', <Anchor href={link('meter', { id })} inherit>Review {displayName}</Anchor>)
