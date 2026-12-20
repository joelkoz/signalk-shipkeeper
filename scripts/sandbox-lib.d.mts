export const packageRoot: string
export function serverBin(): string
export function prepareConfig(options: {
  dir?: string
  port: number
  secure?: boolean
  security?: unknown
  /** An IANA time zone for the server's calendar. Defaults to this computer's. */
  timeZone?: string
  /** The server exits once the process with this ID is gone. */
  stopWith?: number
}): { configDir: string; env: Record<string, string> }
