#!/usr/bin/env node
// Runs a Signal K server with this plugin in a throwaway configuration
// directory, on loopback and its own port. It never touches another server.
//
//   SIGNALK_SERVER_DIR=/path/to/signalk-server npm run sandbox -- [--port 3010] [--dir path] [--secure]
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { prepareConfig, serverBin } from './sandbox-lib.mjs'

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '3010' },
    dir: { type: 'string' },
    secure: { type: 'boolean', default: false }
  }
})
const { configDir, env } = prepareConfig({
  dir: values.dir,
  port: Number(values.port),
  secure: values.secure,
  stopWith: process.pid
})
console.log(`config ${configDir}`)
console.log(`open   http://localhost:${values.port}/signalk-shipkeeper/`)
const child = spawn(process.execPath, [serverBin(), '-c', configDir], { env, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 0))
