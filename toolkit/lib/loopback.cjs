// Preloaded into sandbox servers. They accept connections from this computer
// only, because a sandbox may hold real vessel data and run without sign-in.
const { Server } = require('node:net')

const listen = Server.prototype.listen
Server.prototype.listen = function (...args) {
  const [first, ...rest] = args
  if (typeof first === 'number' || typeof first === 'string') {
    const callback = rest.find((a) => typeof a === 'function')
    return listen.call(this, { port: Number(first), host: '127.0.0.1' }, callback)
  }
  if (first && typeof first === 'object' && 'port' in first) {
    return listen.call(this, { ...first, host: '127.0.0.1' }, ...rest)
  }
  return listen.apply(this, args)
}

// A server started for one run goes with it, however that run ends. Checking
// works even when the owner was killed and could not say goodbye. The server kills
// itself, because an ordinary exit first waits for whatever is in Node's thread pool.
// Signal K looks up a web address soon after it starts, and without an answer from
// the name server that can take much longer than anyone waits for this.
const owner = Number(process.env.SHIPKEEPER_STOP_WITH)
if (owner) {
  setInterval(() => {
    try {
      process.kill(owner, 0)
    } catch (error) {
      if (error.code === 'ESRCH') process.kill(process.pid, 'SIGKILL')
    }
  }, 1000).unref()
}
