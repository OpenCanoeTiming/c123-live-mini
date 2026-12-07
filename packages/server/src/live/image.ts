import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify'
import type { EventImagePutResponse } from '@opencanoetiming/c123-contract'
import { ingestAuth, ingestEventId } from './auth.js'
import { sendError } from './errors.js'
import { masterAuth } from './master-auth.js'
import type { LiveContext } from './plugin.js'

// The event image (CONTRACTS §8.3, §8.4): the body is the image itself, set with the master
// credential or the event's key, removed with `DELETE`, served without authentication. It is not
// results data: no ingest unit, no push recorded, no `seq`, no state change, nothing emitted.

/** At most 512 KiB (CONTRACTS §8.3). */
export const IMAGE_LIMIT = 524_288

const TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

/** The path of an event's image, versioned; `null` while there is none (CONTRACTS §8.3). */
export function imageUrl(eventId: string, version: number | null): string | null {
  return version === null ? null : `/public/events/${encodeURIComponent(eventId)}/image?v=${version}`
}

/** Whether the first bytes are those of the declared type. */
function startsAs(type: string, bytes: Buffer): boolean {
  switch (type) {
    case 'image/png':
      return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg':
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/webp':
      return bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
    default:
      return false
  }
}

const refused = (reply: FastifyReply, issue: string): FastifyReply =>
  sendError(reply, 'validation-failed', 'the body is not an acceptable image', [{ field: 'image', issue }])

/** The three types read as raw bytes within the limit; any other type, or too many bytes, is refused as `image`. */
function imageBodyHandling(scope: FastifyInstance): void {
  scope.addContentTypeParser([...TYPES], { parseAs: 'buffer', bodyLimit: IMAGE_LIMIT }, (_request, body, done) => done(null, body))
  scope.setErrorHandler((error: FastifyError, _request, reply) => {
    if (error.statusCode === 413) return refused(reply, 'too-large')
    if (error.statusCode === 415) return refused(reply, 'unsupported-type')
    if (error.statusCode === 400) return refused(reply, 'unreadable')
    return reply.send(error)
  })
}

export function registerImage(app: FastifyInstance, ctx: LiveContext, masterPasswords: readonly string[]): void {
  /** Stores the body as the event's image, or answers why not. */
  async function set(eventId: string, contentType: string | undefined, body: unknown, reply: FastifyReply): Promise<FastifyReply> {
    const type = contentType?.split(';')[0]?.trim().toLowerCase()
    if (!type || !(TYPES as readonly string[]).includes(type)) return refused(reply, 'unsupported-type')
    if (!Buffer.isBuffer(body) || body.length === 0) return refused(reply, 'empty')
    if (!startsAs(type, body)) return refused(reply, 'type-mismatch')
    const version = await ctx.store.transaction(async (tx) => {
      if (!(await tx.getEvent(eventId))) return undefined
      await tx.setEventImage(eventId, type, body)
      return tx.getEventImageVersion(eventId)
    })
    if (version === undefined) return sendError(reply, 'event-not-found', 'no such event')
    const answer: EventImagePutResponse = { imageUrl: imageUrl(eventId, version) as string }
    return reply.send(answer)
  }

  async function remove(eventId: string, reply: FastifyReply): Promise<FastifyReply> {
    const found = await ctx.store.transaction(async (tx) => {
      if (!(await tx.getEvent(eventId))) return false
      await tx.deleteEventImage(eventId)
      return true
    })
    return found ? reply.code(204).send() : sendError(reply, 'event-not-found', 'no such event')
  }

  type MasterParams = { Params: { eventId: string }; Body: unknown }

  app.register(async (scope) => {
    imageBodyHandling(scope)
    scope.addHook('onRequest', masterAuth(masterPasswords))
    scope.put<MasterParams>('/admin/v1/events/:eventId/image', (request, reply) =>
      set(request.params.eventId, request.headers['content-type'], request.body, reply),
    )
    scope.delete<MasterParams>('/admin/v1/events/:eventId/image', (request, reply) => remove(request.params.eventId, reply))
  })

  app.register(async (scope) => {
    imageBodyHandling(scope)
    scope.addHook('onRequest', ingestAuth(ctx))
    scope.put<{ Body: unknown }>('/ingest/v2/event/image', (request, reply) =>
      set(ingestEventId(request), request.headers['content-type'], request.body, reply),
    )
    scope.delete('/ingest/v2/event/image', (request, reply) => remove(ingestEventId(request), reply))
  })

  app.get<{ Params: { eventId: string } }>('/public/events/:eventId/image', async (request, reply) => {
    const { eventId } = request.params
    if (!(await ctx.store.getEvent(eventId))) return sendError(reply, 'event-not-found', 'no such event')
    const image = await ctx.store.getEventImage(eventId)
    if (!image) return sendError(reply, 'image-not-found', 'the event has no image')
    return reply
      .header('content-type', image.contentType)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'public, max-age=86400')
      .send(image.data)
  })
}
