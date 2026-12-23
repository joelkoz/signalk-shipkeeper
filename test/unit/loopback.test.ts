// What is preloaded into sandbox servers, without a server.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

// Windows has no named pipes in the file system. The toolkit is not tested there either.
it.skipIf(process.platform === 'win32')('ends a server whose owner is gone, even while a name lookup hangs in its thread pool', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shipkeeper-loopback-'))
  const pipe = join(dir, 'pipe')
  execFileSync('mkfifo', [pipe])
  // Both end by themselves if this test is cut off.
  const owner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30_000)'], { stdio: 'ignore' })
  // Opening a pipe that nobody writes to occupies a thread, as a name server that does not answer does.
  const server = spawn(process.execPath, ['--require', resolve('toolkit/lib/loopback.cjs'), '-e', "require('node:fs').open(process.argv[1], () => {}); setInterval(() => {}, 1000); console.log('up')", pipe], {
    env: { ...process.env, SHIPKEEPER_STOP_WITH: String(owner.pid) }, stdio: ['ignore', 'pipe', 'inherit']
  })
  try {
    await once(server.stdout!, 'data')
    const gone = once(server, 'exit')
    owner.kill('SIGKILL')
    await Promise.race([gone, new Promise((_, fail) => setTimeout(() => fail(new Error('It outlived its owner')), 8000))])
    expect(server.signalCode).toBe('SIGKILL')
  } finally {
    owner.kill('SIGKILL')
    server.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
})
