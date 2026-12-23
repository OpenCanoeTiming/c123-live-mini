import { performance } from 'node:perf_hooks'

/**
 * Runs the public reads one at a time, in slices of the event loop. A storm of phones behind one
 * address (after a restart of the service, every one repeats its handshake) puts thousands of reads
 * into one turn of the loop; each is a synchronous call into SQLite of about a millisecond, and the
 * timing data coming in, which is not queued here, waited behind all of them. After a slice the
 * scheduler gives the loop a turn, so a socket with an ingest request is read and served between two
 * slices. A read keeps its answer: it still runs in its own transaction and takes its `asOfSeq` there
 * (CONTRACTS section 1.6), only later.
 */
export interface ReadScheduler {
  run<T>(read: () => Promise<T>): Promise<T>
}

export interface ReadSchedulerOptions {
  /** How much work (milliseconds) a slice does before the loop has a turn. */
  sliceMs?: number
  now?: () => number
  /** Gives the loop a turn and then calls `resume`. */
  yieldToLoop?: (resume: () => void) => void
}

/** A few reads a slice: an ingest request waits for one slice at most. */
export const READ_SLICE_MS = 4

export function createReadScheduler(options: ReadSchedulerOptions = {}): ReadScheduler {
  const { sliceMs = READ_SLICE_MS, now = () => performance.now(), yieldToLoop = (resume) => setImmediate(resume) } = options
  const queue: (() => Promise<void>)[] = []
  let running = false

  async function pump(): Promise<void> {
    running = true
    let started = now()
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      await job()
      if (queue.length > 0 && now() - started >= sliceMs) {
        await new Promise<void>((resume) => yieldToLoop(resume))
        started = now()
      }
    }
    running = false
  }

  return {
    run<T>(read: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        queue.push(() => read().then(resolve, reject))
        if (!running) void pump()
      })
    },
  }
}
