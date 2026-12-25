// Work that should finish after the answer has been sent. The Worker hands in ctx.waitUntil so
// Cloudflare keeps the instance alive until it is done.
let keepAlive = () => {}

export function setKeepAlive(next) {
  keepAlive = next
}

export function runInBackground(label, work) {
  keepAlive(Promise.resolve().then(work).catch((error) => console.error(`${label} failed:`, error.message)))
}
