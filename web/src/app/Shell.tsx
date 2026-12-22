import { AppShell, Button, Loader, Text, UnstyledButton } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { IconDots, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconPlugConnectedX } from '@tabler/icons-react'
import { Component, type ErrorInfo, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PageHeader } from '../components/PageHeader'
import { SignInButton } from '../components/SignInButton'
import { LoadingState } from '../components/states'
import { live, useConnection } from '../session/live'
import { checkSession, useSession } from '../session/session'
import { Account } from './Account'
import { DESTINATIONS, type Destination } from './destinations'
import { formatMoment } from '../lib/dates'
import { useLayout } from './layout'
import { Logo } from './Logo'
import { chooseScreen, chosenInList, currentHash, link, samePage, useLocation } from './router'
import classes from './Shell.module.css'
import { useVessel } from './vessel-day'
import { VIEWS, preloadViews } from './views'

export function Shell() {
  const layout = useLayout()
  const here = useLocation()
  const { identity, canRead } = useSession()
  const [expanded, setExpanded] = useLocalStorage({ key: 'shipkeeper:rail', defaultValue: false, getInitialValueInEffect: false })
  const open = layout === 'wide' || expanded
  const main = useRef<HTMLElement>(null)
  const address = currentHash()
  const shown = useRef(address)

  // A new page starts at its heading, for keyboards and screen readers.
  useEffect(() => {
    const previous = shown.current
    shown.current = address
    if (samePage(previous, address)) return
    // Choosing from a list beside its record keeps the place in the list. Anything else goes to what opened beside it.
    if (chosenInList() && document.activeElement?.closest('[data-list-pane]')) return
    ;(main.current?.querySelector<HTMLElement>('[data-detail-pane]') ?? main.current)?.focus({ preventScroll: true })
  }, [address])

  const started = identity !== null
  useEffect(() => {
    if (started) preloadViews()
  }, [started])

  if (!started) return <Starting />
  const View = here ? VIEWS[here.name] : null
  const isCurrent = (d: Destination) => here !== null && d.routes.includes(here.name)

  return (
    <AppShell
      padding={0}
      navbar={{ width: open ? 216 : 88, breakpoint: 'sm', collapsed: { mobile: true } }}
      footer={{ height: 0 }}
      transitionDuration={0}
    >
      <a className={classes.skip} href="#main" onClick={(event) => (event.preventDefault(), main.current?.focus())}>
        Skip to content
      </a>
      {layout !== 'compact' && <AppShell.Navbar className={classes.navbar} data-open={open || undefined} aria-label="Main">
        <div className={classes.brand}>
          <Logo />
          {open && <Text fw={650}>ShipKeeper</Text>}
        </div>
        <div className={classes.links}>
          {DESTINATIONS.map((d) => (
            <a
              key={d.label} href={d.href} className={classes.link} aria-current={isCurrent(d) ? 'page' : undefined}
              onClick={(event) => chooseScreen(event, d.href, isCurrent(d), true)}
            >
              <d.icon size={22} stroke={1.6} aria-hidden />
              <span>{d.label}</span>
            </a>
          ))}
        </div>
        <div className={classes.foot}>
          <Account open={open} />
          {layout === 'medium' && (
            <UnstyledButton className={classes.link} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
              {expanded ? <IconLayoutSidebarLeftCollapse size={22} stroke={1.6} aria-hidden /> : <IconLayoutSidebarLeftExpand size={22} stroke={1.6} aria-hidden />}
              <span>{expanded ? 'Collapse' : 'Expand'}</span>
            </UnstyledButton>
          )}
        </div>
      </AppShell.Navbar>}

      <AppShell.Main className={classes.main} ref={main} tabIndex={-1} id="main">
        <ConnectionNotice />
        {!canRead && <SignIn />}
        {/* Hidden rather than removed, so a draft survives signing in again. */}
        <div hidden={!canRead}>
          {View ? (
            // One boundary per view, so the last view is gone while the next one loads.
            <Broken key={Object.values(VIEWS).indexOf(View)} path={address.split('?', 1)[0]!}>
              <Suspense fallback={<LoadingState label="Opening page" />}>
                <View />
              </Suspense>
            </Broken>
          ) : (
            <PageHeader title="Page not found" back={{ label: 'Dashboard', href: link('dashboard') }} />
          )}
        </div>
      </AppShell.Main>

      {layout === 'compact' && (
        <nav className={classes.bottom} aria-label="Main">
          {DESTINATIONS.filter((d) => d.primary).map((d) => (
            <a key={d.label} href={d.href} className={classes.tab} aria-current={isCurrent(d) ? 'page' : undefined} onClick={(event) => chooseScreen(event, d.href, isCurrent(d), false)}>
              <d.icon size={24} stroke={1.6} aria-hidden />
              <span>{d.label}</span>
            </a>
          ))}
          <a
            href={link('more')}
            onClick={(event) => chooseScreen(event, link('more'), false, false)}
            className={classes.tab}
            aria-current={here?.name === 'more' || DESTINATIONS.some((d) => !d.primary && isCurrent(d)) ? 'page' : undefined}
          >
            <IconDots size={24} stroke={1.6} aria-hidden />
            <span>More</span>
          </a>
        </nav>
      )}
    </AppShell>
  )
}

/** The margin below the notice. */
const GAP = 16

/** Says when the boat cannot be reached, at every width and on every page. */
function ConnectionNotice() {
  const vessel = useVessel()
  const connection = useConnection()
  const { canRead } = useSession()
  const notice = useRef<HTMLDivElement>(null)
  const shown = canRead && (connection === 'limited' || connection === 'lost')
  // What stays in view while the page scrolls stays below it.
  useLayoutEffect(() => {
    if (!shown) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--notice-space', `${notice.current!.offsetHeight + GAP}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(notice.current!)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--notice-space')
    }
  }, [shown, connection])
  if (!shown) return null
  if (connection === 'limited') {
    return (
      <div ref={notice} className={classes.offline} role="status">
        <IconPlugConnectedX size={22} stroke={1.8} aria-hidden />
        <div>
          <strong>Live updates are blocked.</strong> You can work as usual. This page refreshes about every half minute.
        </div>
      </div>
    )
  }
  const since = live().heardAt
  return (
    <div ref={notice} className={classes.offline} role="status">
      <IconPlugConnectedX size={22} stroke={1.8} aria-hidden />
      <div>
        <strong>Not connected to the boat.</strong> What you see may be out of date
        {since && vessel ? ` (last updated ${formatMoment(since.toISOString(), vessel)})` : ''}. Saving is off until the
        connection returns.
      </div>
      <Button variant="default" onClick={live().retry}>
        Try now
      </Button>
    </div>
  )
}

function SignIn() {
  return (
    <div className={classes.signIn}>
      <Logo size={56} />
      <Text component="h1" fz="h1" fw={650}>
        Sign in to ShipKeeper
      </Text>
      <Text>ShipKeeper uses your Signal K account.</Text>
      <SignInButton />
    </div>
  )
}

/** Before the server has said who is signed in. */
function Starting() {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const check = () => void checkSession().catch(() => setFailed(true))
    check()
    const timer = setInterval(check, 3000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className={classes.signIn} role="status">
      <Logo size={56} />
      {failed ? <Text>Cannot reach the boat. Trying again…</Text> : <Loader aria-label="Starting" />}
    </div>
  )
}

/**
 * Keeps one failed page from taking down navigation. Moving on clears it. The
 * view stays mounted between addresses it serves, so its state survives.
 */
class Broken extends Component<{ path: string; children: ReactNode }, { failed: boolean; path: string }> {
  override state = { failed: false, path: this.props.path }
  static getDerivedStateFromError = () => ({ failed: true })
  static getDerivedStateFromProps = (props: { path: string }, state: { path: string }) =>
    props.path === state.path ? null : { path: props.path, failed: false }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack)
  }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className={classes.signIn} role="alert">
        <Text>This page could not be shown.</Text>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    )
  }
}
