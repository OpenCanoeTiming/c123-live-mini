import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify'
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
