export const packageRoot: string
export function serverBin(): string
export function prepareConfig(options: {
  dir?: string
  port: number
  secure?: boolean
  security?: unknown
}): { configDir: string; env: Record<string, string> }
