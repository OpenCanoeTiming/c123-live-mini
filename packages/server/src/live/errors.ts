import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ErrorEnvelope } from '@opencanoetiming/c123-contract'

// The error envelope of the live tier (CONTRACTS §1.4): `code` is the contract, `message` is for
// logs. `details` is sent only on `validation-failed`, the one live code that defines it.

type LiveError = ErrorEnvelope['error']
export type ErrorCode = LiveError['code']
export type FieldIssue = { field: string; issue: string }

const STATUS: Record<ErrorCode, number> = {
  'event-not-found': 404,
  'class-not-found': 404,
  'course-not-found': 404,
  'phase-not-found': 404,
  'attempt-not-found': 404,
  'write-not-found': 404,
  'flag-not-found': 404,
  'image-not-found': 404,
  'write-not-possible': 409,
  'validation-failed': 400,
  'vendor-payload-rejected': 400,
  unauthorized: 401,
  forbidden: 403,
  'rate-limited': 429,
  'source-unavailable': 409,
  'payload-too-large': 413,
  'internal-error': 500,
}

type PlainCode = Exclude<ErrorCode, 'validation-failed' | 'write-not-possible' | 'source-unavailable'>

export function sendError(reply: FastifyReply, code: PlainCode, message: string): FastifyReply
export function sendError(reply: FastifyReply, code: 'validation-failed', message: string, details: FieldIssue[]): FastifyReply
export function sendError(reply: FastifyReply, code: PlainCode | 'validation-failed', message: string, details?: FieldIssue[]): FastifyReply {
  const error = (code === 'validation-failed' ? { code, message, details: details ?? [] } : { code, message }) as LiveError
  const body: ErrorEnvelope = { error }
  return reply.code(STATUS[code]).send(body)
}

/**
 * Prepares an encapsulated ingest scope: any non-JSON body is read as text, so that a vendor
 * export reaches the route and is refused there (CONTRACTS §8.6), and a body Fastify cannot parse
 * is `validation-failed` rather than Fastify's own error shape.
 */
export function ingestBodyHandling(scope: FastifyInstance): void {
  scope.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => done(null, body))
  scope.setErrorHandler((error: FastifyError, _request, reply) => {
    if (error.statusCode === 400) {
      return sendError(reply, 'validation-failed', error.message, [{ field: 'body', issue: 'unparseable' }])
    }
    return reply.send(error)
  })
}

/**
 * The error handler for what no route answers itself (CONTRACTS §1.4), on any path served: a body
 * that cannot be read as the route's JSON (malformed, empty or of another type) is
 * `validation-failed` naming `body`, a body larger than the server reads is `payload-too-large`,
 * anything else is `internal-error` with a message that names no internals, in any environment.
 */
export function fallbackErrorHandler(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const status = 'statusCode' in error ? error.statusCode : undefined
  if (status === 413) return sendError(reply, 'payload-too-large', 'the body is larger than the server reads')
  if (status === 400 || status === 415) {
    return sendError(reply, 'validation-failed', 'the body cannot be read as JSON', [
      { field: 'body', issue: status === 415 ? 'unsupported-type' : 'unparseable' },
    ])
  }
  request.log.error(error)
  return sendError(reply, 'internal-error', 'an unexpected error occurred')
}
