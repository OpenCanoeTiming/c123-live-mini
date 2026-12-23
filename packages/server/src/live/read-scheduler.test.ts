import { describe, expect, it } from 'vitest'
import { createReadScheduler } from './read-scheduler.js'

// Public reads run one at a time in slices of the event loop, so that an ingest request, which is not
// queued, is served between two slices and not behind every read that arrived with it (a storm of
// phones after a restart is thousands of reads in one turn of the loop).

/** A scheduler on a fake clock where every job costs 1 ms, and a loop that records its turns. */
function fakeLoop(sliceMs = 4) {
  let now = 0
  const events: string[] = []
  const turns: (() => void)[] = []
  const scheduler = createReadScheduler({
    sliceMs,
    now: () => now,
    yieldToLoop: (resume) => {
      events.push('loop')
      turns.push(resume)
    },
  })
  const job = (name: string, cost = 1) => async () => {
    now += cost
    events.push(name)
    return name
  }
  /** Lets the loop turn once: whatever waited for it runs. */
  const turn = async () => {
    const next = turns.shift()
    next?.()
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
  }
  return { scheduler, events, job, turn, pending: () => turns.length }
}

describe('the read scheduler', () => {
  it('runs the reads one at a time in the order they came', async () => {
    const { scheduler, job, events, turn } = fakeLoop(1_000)
    const done = ['a', 'b', 'c'].map((n) => scheduler.run(job(n)))
    expect(await Promise.all(done)).toEqual(['a', 'b', 'c'])
    expect(events).toEqual(['a', 'b', 'c'])
    void turn
  })

  it('gives the loop a turn after each slice of work, so what else is waiting (an ingest request) is served within one slice', async () => {
    const { scheduler, job, events, turn, pending } = fakeLoop(4)
    const done = Array.from({ length: 20 }, (_, i) => scheduler.run(job(`r${i}`)))
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
    // 20 reads queued, 1 ms each, 4 ms a slice: the first slice ran 4 and the loop has a turn waiting
    expect(events).toEqual(['r0', 'r1', 'r2', 'r3', 'loop'])
    expect(pending()).toBe(1)
    await turn()
    expect(events.slice(5)).toEqual(['r4', 'r5', 'r6', 'r7', 'loop'])
    while (pending() > 0) await turn()
    await Promise.all(done)
    // never more than a slice of reads between two turns of the loop
    const between = events.join(' ').split('loop').map((s) => s.trim().split(' ').filter(Boolean).length)
    expect(Math.max(...between)).toBeLessThanOrEqual(4)
  })

  it('does not give the loop a turn it does not need: a short queue is served at once', async () => {
    const { scheduler, job, events } = fakeLoop(4)
    await Promise.all([scheduler.run(job('a')), scheduler.run(job('b'))])
    expect(events).toEqual(['a', 'b'])
  })

  it('serves a read that fails to its caller and goes on with the others', async () => {
    const { scheduler, job } = fakeLoop(1_000)
    const failing = scheduler.run(async () => {
      throw new Error('no such thing')
    })
    const after = scheduler.run(job('after'))
    await expect(failing).rejects.toThrow('no such thing')
    await expect(after).resolves.toBe('after')
  })

  it('starts again for a read that comes when the queue has drained', async () => {
    const { scheduler, job, events } = fakeLoop(1_000)
    await scheduler.run(job('first'))
    await scheduler.run(job('second'))
    expect(events).toEqual(['first', 'second'])
  })
})
