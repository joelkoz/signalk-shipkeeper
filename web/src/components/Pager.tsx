import { Button, Text } from '@mantine/core'
import classes from './Pager.module.css'

/** Moves between pages with links, so Back and reload keep the page. Hidden when there is only one. */
export function Pager({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href(page: number): string }) {
  const pages = Math.ceil(total / pageSize)
  if (pages <= 1) return null
  return (
    <nav className={classes.pager} aria-label="Pages">
      {page > 1 ? <Button variant="default" component="a" href={href(page - 1)} rel="prev">Previous</Button> : <span />}
      <Text>
        Page {page} of {pages}
      </Text>
      {page < pages ? <Button variant="default" component="a" href={href(page + 1)} rel="next">Next</Button> : <span />}
    </nav>
  )
}
