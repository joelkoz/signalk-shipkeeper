import icon from '../../../assets/icon.svg?inline'

/** The icon of the App Store and the browser tab. Built in, so it also shows while the server is out of reach. */
export function Logo({ size = 32 }: { size?: number }) {
  return <img src={icon} width={size} height={size} alt="" />
}
