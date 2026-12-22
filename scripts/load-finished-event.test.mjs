import { describe, expect, it } from 'vitest'
import { buildOnsiteArgs, parseArgs, run } from './load-finished-event.mjs'

// The script that turns one final XML into one finished event on the hosted service. Everything here runs on
// fakes: the on-site process, the clock and the two HTTP services. The on-site's own part (XML alone, no TCP, pushes through the
// bridge; admin read `GET /api/sources` with pendingResources 0 as "nothing left to send") is the on-site process's own part (c123-server).

const LIVE = 'https://live.example'
const base = ['--xml', '/data/final.xml', '--live', LIVE, '--key', 'k-secret']

describe('load-finished-event: arguments', () => {
  it('takes the file, the service and the event key; the state is finished unless asked', () => {
    const o = parseArgs(base, {})
    expect(o).toMatchObject({ xml: '/data/final.xml', live: LIVE, key: 'k-secret', status: 'finished' })
    expect(parseArgs([...base, '--status', 'official'], {}).status).toBe('official')
  })
  it('reads the credentials from the environment, so they need not be on the command line', () => {
    expect(parseArgs(['--xml', 'a.xml', '--live', `${LIVE}/`], { LIVE_KEY: 'from-env' })).toMatchObject({ key: 'from-env', live: LIVE })
    expect(parseArgs(['--xml', 'a.xml', '--live', LIVE, '--name', 'N', '--organiser', 'O'], { LIVE_MASTER_KEY: 'm' })).toMatchObject({ master: 'm' })
  })
  it('refuses a missing file, service or credential, a state other than finished or official, and a master without name and organiser', () => {
    expect(() => parseArgs(['--live', LIVE, '--key', 'k'], {})).toThrow(/--xml/)
    expect(() => parseArgs(['--xml', 'a.xml', '--key', 'k'], {})).toThrow(/--live/)
    expect(() => parseArgs(['--xml', 'a.xml', '--live', LIVE], {})).toThrow(/key|master/i)
    expect(() => parseArgs([...base, '--status', 'live'], {})).toThrow(/finished|official/)
    expect(() => parseArgs(['--xml', 'a.xml', '--live', LIVE, '--master', 'm'], {})).toThrow(/--name/)
    expect(() => parseArgs([...base, '--bogus'], {})).toThrow(/--bogus/)
  })
  it('refuses both a key and a master credential', () => {
    expect(() => parseArgs([...base, '--master', 'm', '--name', 'N', '--organiser', 'O'], {})).toThrow(/either/)
  })
  it('starts the on-site on the file alone: no TCP, no discovery, a data directory of its own, the bridge pointed at the service', () => {
    const args = buildOnsiteArgs({ xml: '/data/final.xml', dataDir: '/tmp/d1', liveUrl: LIVE, key: 'k-secret' })
    expect(args).toEqual(expect.arrayContaining(['--xml', '/data/final.xml', '--no-discovery', '--data-dir', '/tmp/d1', '--live-url', LIVE, '--live-key', 'k-secret']))
    expect(args).not.toContain('--tcp-host')
    expect(args[args.indexOf('--port') + 1]).toBe('0')
  })
})

/** A world of fakes. `sources` is the sequence of answers of the on-site's admin read (the last repeats); `refusals` appear on stderr when the first is read. */
function world({ sources, refusals = [], liveFails = false, startFails = false, stateStatus = 200 } = {}) {
  const w = { t: 0, log: [], stopped: 0, started: 0, alive: false, reads: 0, pending: null, stateWhilePending: false, calls: [], childKey: null }
  const handle = {
    port: 4321,
    refusals: () => (w.reads > 0 ? refusals : []),
    stop: async () => { w.stopped++; w.alive = false; w.log.push('stop') },
  }
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    w.calls.push({ url, method, headers: init.headers ?? {}, body: init.body })
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body })
    if (url === 'http://127.0.0.1:4321/api/sources') {
      const s = sources[Math.min(w.reads++, sources.length - 1)]
      w.pending = s.live.pendingResources
      return json(200, s)
    }
    if (liveFails && url.startsWith(LIVE)) throw new Error('connect ECONNREFUSED')
    if (method === 'POST' && url === `${LIVE}/admin/v1/events`) return json(201, { event: { eventId: 'evt_1' }, key: { keyId: 'key_1', apiKey: 'k-minted' } })
    if (method === 'PUT' && url === `${LIVE}/ingest/v2/event`) {
      if (w.pending !== 0) w.stateWhilePending = true
      w.log.push(`state ${JSON.parse(init.body).status}`)
      return json(stateStatus, { event: {}, status: JSON.parse(init.body).status })
    }
    if (url === `${LIVE}/public/events/evt_1`) return json(200, { classes: [{ classId: 'K1M' }, { classId: 'C1M' }], phases: [{ phaseId: 'K1M_BR1_19' }, { phaseId: 'K1M_BR2_19' }, { phaseId: 'C1M_BR1_19' }] })
    const a = /\/public\/events\/evt_1\/phases\/([^/]+)\/attempts$/.exec(url)
    if (a) return json(200, { attempts: a[1] === 'K1M_BR1_19' ? [{}, {}, {}] : [{}, {}] })
    return json(404, {})
  }
  const deps = {
    fetch,
    sleep: async (ms) => { w.t += ms },
    now: () => w.t,
    makeDataDir: async () => '/tmp/fresh',
    start: async (o) => {
      if (startFails) throw new Error('spawn failed')
      w.started++; w.alive = true; w.childKey = o.key
      return handle
    },
  }
  return { w, deps }
}
const src = (pending, extra = {}) => ({ live: { state: 'connected', pendingResources: pending, lastAcceptedAt: '2026-12-21T10:00:00Z', lastError: null, ...extra } })
const opts = (more = []) => parseArgs([...base, '--settle', '2', '--timeout', '1', '--event', 'evt_1', ...more], {})
const out = (r) => r.lines.join('\n')

describe('load-finished-event: waits for the delivery', () => {
  it('sets the state and stops the process only when the bridge has nothing left to send, then prints the address and the counts', async () => {
    const { w, deps } = world({ sources: [src(40), src(12), src(1), src(0), src(0), src(0), src(0), src(0)] })
    const r = await run(opts(), deps)
    expect(r.code).toBe(0)
    expect(w.stateWhilePending).toBe(false)
    expect(w.log).toEqual(['state finished', 'stop'])
    expect(w.reads).toBeGreaterThanOrEqual(5)
    expect(out(r)).toContain(`${LIVE}/#/events/evt_1`)
    expect(out(r)).toMatch(/2 classes/)
    expect(out(r)).toMatch(/3 phases/)
    expect(out(r)).toMatch(/7 attempts/)
  })
  it('does not take a first quiet read for the end: nothing is accepted yet', async () => {
    const { w, deps } = world({ sources: [src(0, { lastAcceptedAt: null }), src(0, { lastAcceptedAt: null }), src(30), src(0), src(0), src(0), src(0)] })
    const r = await run(opts(), deps)
    expect(r.code).toBe(0)
    expect(w.stateWhilePending).toBe(false)
    expect(w.reads).toBeGreaterThanOrEqual(5)
  })
  it('does not take a brief zero for the end: a push accepted since the last read restarts the settling', async () => {
    const at = (n) => ({ lastAcceptedAt: `2026-12-21T10:00:0${n}Z` })
    const { w, deps } = world({ sources: [src(0, at(1)), src(0, at(2)), src(0, at(3)), src(0, at(3)), src(0, at(3)), src(0, at(3))] })
    const r = await run(opts(), deps)
    expect(r.code).toBe(0)
    expect(w.reads).toBeGreaterThanOrEqual(5)
  })
  it('gives up after the named time with a non-zero exit and the reason, without setting the state, and stops the process', async () => {
    const { w, deps } = world({ sources: [src(7)] })
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(out(r)).toMatch(/not delivered after 1 min/)
    expect(out(r)).toMatch(/pendingResources 7/)
    expect(w.log).toEqual(['stop'])
    expect(w.t).toBeLessThanOrEqual(75_000)
  })
  it('stops at once when the service rejects the key, with the reason', async () => {
    const { w, deps } = world({ sources: [{ live: { state: 'rejected', pendingResources: 12, lastAcceptedAt: null, lastError: { code: 'forbidden' } } }] })
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(out(r)).toMatch(/rejected/)
    expect(out(r)).toMatch(/forbidden/)
    expect(w.log).toEqual(['stop'])
    expect(w.t).toBeLessThan(10_000)
  })
})

describe('load-finished-event: what the service refused', () => {
  const refusal = { kind: 'live-push-refused', method: 'PUT', path: '/ingest/v2/attempts/K1M_BR1_19/12', status: 400, code: 'validation-failed' }
  it('lists a refused push in the summary and exits non-zero, although the rest was delivered', async () => {
    const { w, deps } = world({ sources: [src(0), src(0), src(0), src(0)], refusals: [refusal] })
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(out(r)).toContain('/ingest/v2/attempts/K1M_BR1_19/12')
    expect(out(r)).toMatch(/400/)
    expect(out(r)).toMatch(/validation-failed/)
    expect(out(r)).not.toMatch(/\bdone\b/i)
    expect(w.stopped).toBe(1)
  })
  it('says nothing was refused when nothing was', async () => {
    const { deps } = world({ sources: [src(0), src(0), src(0), src(0)] })
    expect(out(await run(opts(), deps))).toMatch(/0 refused/)
  })
  it('fails when the service refuses the state', async () => {
    const { deps } = world({ sources: [src(0), src(0), src(0), src(0)], stateStatus: 400 })
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(out(r)).toMatch(/state/)
  })
})

describe('load-finished-event: leaves nothing behind', () => {
  it('stops the process after a good run', async () => {
    const { w, deps } = world({ sources: [src(0), src(0), src(0), src(0)] })
    await run(opts(), deps)
    expect(w.alive).toBe(false)
    expect(w.stopped).toBe(1)
  })
  it('stops the process when the service cannot be reached, and reports it', async () => {
    const { w, deps } = world({ sources: [src(0), src(0), src(0), src(0)], liveFails: true })
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(out(r)).toMatch(/ECONNREFUSED/)
    expect(w.alive).toBe(false)
    expect(w.stopped).toBe(1)
  })
  it('reports a process that does not start, with nothing to stop', async () => {
    const { w, deps } = world({ sources: [src(0)], startFails: true })
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(out(r)).toMatch(/spawn failed/)
    expect(w.stopped).toBe(0)
  })
  it('stops the process when the on-site stops answering', async () => {
    const { w, deps } = world({ sources: [src(0)] })
    const inner = deps.fetch
    deps.fetch = async (url, init) => { if (url.includes('/api/sources')) throw new Error('fetch failed'); return inner(url, init) }
    const r = await run(opts(), deps)
    expect(r.code).not.toBe(0)
    expect(w.alive).toBe(false)
  })
})

describe('load-finished-event: provisioning with the master credential', () => {
  it('creates the event with the name, dates and organiser given, feeds the bridge the key it got, and never prints a credential', async () => {
    const { w, deps } = world({ sources: [src(0), src(0), src(0), src(0)] })
    const o = parseArgs(['--xml', 'a.xml', '--live', LIVE, '--master', 'm-secret', '--name', 'Spring slalom', '--organiser', 'TJ Example', '--start', '2026-09-19', '--end', '2026-09-20', '--settle', '2', '--timeout', '1'], {})
    const r = await run(o, deps)
    expect(r.code).toBe(0)
    const post = w.calls.find((c) => c.method === 'POST')
    expect(post.headers['X-Master-Key']).toBe('m-secret')
    expect(JSON.parse(post.body)).toMatchObject({ organiserName: 'TJ Example', name: 'Spring slalom', details: { startDate: '2026-09-19', endDate: '2026-09-20' } })
    expect(w.childKey).toBe('k-minted')
    expect(out(r)).toContain(`${LIVE}/#/events/evt_1`)
    expect(out(r)).not.toContain('m-secret')
    expect(out(r)).not.toContain('k-minted')
  })
})
