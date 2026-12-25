// What the Worker provides to the rest of the code. In tests these do nothing.
let keepAlive = () => {}
let stayAwake = () => {}

export function setWorkerHooks(hooks) {
  keepAlive = hooks.keepAlive
  stayAwake = hooks.stayAwake
}

// Work that should finish after the answer has been sent.
export function runInBackground(label, work) {
  keepAlive(Promise.resolve().then(work).catch((error) => console.error(`${label} failed:`, error.message)))
}

// Asks the Worker to keep running without requests, so the WhatsApp connection stays open.
export const keepWorkerAwake = () => stayAwake()
