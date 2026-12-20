// Preloaded into sandbox servers so they accept connections from this computer
// only. A sandbox may hold real vessel data and run without sign-in.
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
