import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type {
  ClassPutResponse,
  CoursePutResponse,
  EntryPutResponse,
  PhasePutResponse,
} from '@opencanoetiming/c123-contract'
import { ingestAuth, ingestEventId } from './auth.js'
import { ingestBodyHandling, sendError } from './errors.js'
import type { LiveContext } from './plugin.js'
import { classPutSchema, coursePutSchema, entryPutSchema, parseBody, phasePutSchema } from './schemas.js'
import { ingest, type LiveChange } from './unit.js'

// The entity resources of ingest v2 (CONTRACTS §8.3): idempotent PUTs of a Class, Course, Phase
// and Entry, each one ingest unit, answering 200 with the stored resource under its noun.
//
// Forward references: a Phase or an Entry naming a `classId`, or a Phase naming a `courseId`, not
// yet pushed is stored as pushed. The reference is the stub; the later push of that Class or
// Course fills it and, being the first message for that id, carries the whole resource.

type Body = { Params: Record<string, string>; Body: unknown }

function refused(reply: FastifyReply, parsed: { code: 'vendor-payload-rejected' } | { code: 'validation-failed'; details: { field: string; issue: string }[] }): FastifyReply {
  return parsed.code === 'vendor-payload-rejected'
    ? sendError(reply, 'vendor-payload-rejected', 'a raw vendor payload where a structured resource was required')
    : sendError(reply, 'validation-failed', 'the body does not match the resource', parsed.details)
}

export function registerIngestEntities(app: FastifyInstance, ctx: LiveContext): void {
  const deps = { store: ctx.store, bus: ctx.bus, clock: ctx.clock }

  app.register(async (scope) => {
    ingestBodyHandling(scope)
    scope.addHook('onRequest', ingestAuth(ctx))

    scope.put<Body>('/ingest/v2/classes/:classId', async (request: FastifyRequest<Body>, reply) => {
      const parsed = parseBody(classPutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { classId } = request.params
      await ingest(deps, eventId, { kind: 'class', classId, body: parsed.value } satisfies LiveChange)
      const stored = await ctx.store.getClass(eventId, classId)
      return { class: stored } as ClassPutResponse
    })

    scope.put<Body>('/ingest/v2/courses/:courseId', async (request: FastifyRequest<Body>, reply) => {
      const parsed = parseBody(coursePutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { courseId } = request.params
      await ingest(deps, eventId, { kind: 'course', courseId, body: parsed.value } satisfies LiveChange)
      const stored = await ctx.store.getCourse(eventId, courseId)
      return { course: stored } as CoursePutResponse
    })

    scope.put<Body>('/ingest/v2/phases/:phaseId', async (request: FastifyRequest<Body>, reply) => {
      const parsed = parseBody(phasePutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { phaseId } = request.params
      await ingest(deps, eventId, { kind: 'phase', phaseId, body: parsed.value } satisfies LiveChange)
      const stored = await ctx.store.getPhase(eventId, phaseId)
      return { phase: stored } as PhasePutResponse
    })

    scope.put<Body>('/ingest/v2/entries/:entryId', async (request: FastifyRequest<Body>, reply) => {
      const parsed = parseBody(entryPutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { entryId } = request.params
      await ingest(deps, eventId, { kind: 'entry', entryId, body: parsed.value } satisfies LiveChange)
      const stored = await ctx.store.getEntry(eventId, entryId)
      return { entry: stored } as EntryPutResponse
    })
  })
}
