import { createHash, timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest, onRequestAsyncHookHandler } from 'fastify'
import { sendError } from './errors.js'

// The master credential (CONTRACTS §8.1): a secret of the service, sent as `X-Master-Key`, no
// event's key. A master route answers `401 unauthorized` when it is missing or wrong, and on every
// request when the service has no master secret: the master routes are never open.

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest()

/** Whether `candidate` is one of the secrets, compared in constant time against every one. */
function matches(secrets: readonly Buffer[], candidate: string): boolean {
  const given = digest(candidate)
  let found = false
  for (const secret of secrets) found = timingSafeEqual(secret, given) || found
  return found
}

/** The `onRequest` hook of the master scope. */
export function masterAuth(passwords: readonly string[]): onRequestAsyncHookHandler {
  const secrets = passwords.filter((p) => p.length > 0).map(digest)
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers['x-master-key']
    const given = typeof header === 'string' ? header : undefined
    if (secrets.length === 0 || !given || !matches(secrets, given)) {
      return sendError(reply, 'unauthorized', 'missing or wrong X-Master-Key')
    }
  }
}
