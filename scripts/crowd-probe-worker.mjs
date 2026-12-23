// The ingest probe of crowd-check.mjs, on a thread of its own: its delays are the service's, not those of the busy process that
// simulates the crowd. Sends one idempotent PUT every 200 ms until the parent says stop; each answer is posted back as [sentAt, ms, status].
import { parentPort, workerData } from 'node:worker_threads'

const { base, key } = workerData
const body = JSON.stringify({ code: 'C0', name: 'Class 0', discipline: 'slalom', ageCategories: [] })
const stop = new AbortController()
parentPort.on('message', (m) => m === 'stop' && stop.abort())
while (!stop.signal.aborted) {
  const at = Date.now()
  try {
    const res = await fetch(`${base}/ingest/v2/classes/C0`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-api-key': key }, body, signal: stop.signal })
    await res.arrayBuffer()
    parentPort.postMessage([at, Date.now() - at, res.status])
  } catch {
    // the service is down, or the run is over: no sample
  }
  await new Promise((r) => setTimeout(r, 200))
}
