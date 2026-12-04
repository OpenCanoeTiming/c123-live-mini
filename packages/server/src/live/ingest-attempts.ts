import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type {
  AttemptPutResponse,
  ClassificationPutResponse,
  OnCoursePutResponse,
  PhaseAttemptsPutResponse,
} from '@opencanoetiming/c123-contract'
import { ingestAuth, ingestEventId } from './auth.js'
import { ingestBodyHandling, sendError } from './errors.js'
import type { LiveContext } from './plugin.js'
import {
  attemptPutSchema,
  classificationPutSchema,
  onCoursePutSchema,
  parseBody,
  phaseAttemptsPutSchema,
  type Parsed,
} from './schemas.js'
import { ownerPhaseId } from './standings.js'
import { ingest, type LiveChange } from './unit.js'

// The Attempt-level resources of ingest v2 (CONTRACTS §8.3, §8.5, §8.6): partial Attempt PUTs,
// the Attempt and Phase DELETEs, the Phase replace, the on-course set and a classification
// Phase's rows, each request one ingest unit.
//
// An organiser's correction is an Attempt PUT carrying `source: 'operator-write'` (§8.5); the
// merge presents it whether or not a bridge is pushing. An on-course `attemptId` not yet pushed
// is kept in the set as given: the reference is the stub.

type Request = { Params: Record<string, string>; Body: unknown }

function refused(reply: FastifyReply, parsed: Exclude<Parsed<unknown>, { ok: true }>): FastifyReply {
  return parsed.code === 'vendor-payload-rejected'
    ? sendError(reply, 'vendor-payload-rejected', 'a raw vendor payload where a structured resource was required')
    : sendError(reply, 'validation-failed', 'the body does not match the resource', parsed.details)
}

export function registerIngestAttempts(app: FastifyInstance, ctx: LiveContext): void {
  const deps = { store: ctx.store, bus: ctx.bus, clock: ctx.clock }

  /** Attempts are refused on a classification Phase, and a classification on any other (§8.6). */
  async function isClassification(eventId: string, phaseId: string): Promise<boolean | undefined> {
    const phase = await ctx.store.getPhase(eventId, phaseId)
    return phase === undefined ? undefined : phase.kind === 'classification'
  }

  function phaseKindRefused(reply: FastifyReply, issue: string): FastifyReply {
    return sendError(reply, 'validation-failed', 'the Phase does not take this resource', [{ field: 'phaseId', issue }])
  }

  app.register(async (scope) => {
    ingestBodyHandling(scope)
    scope.addHook('onRequest', ingestAuth(ctx))

    scope.put<Request>('/ingest/v2/attempts/:phaseId/:bib', async (request: FastifyRequest<Request>, reply) => {
      const parsed = parseBody(attemptPutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { phaseId, bib } = request.params
      if (await isClassification(eventId, phaseId)) return phaseKindRefused(reply, 'classification-phase')
      await ingest(deps, eventId, { kind: 'attempt', phaseId, bib, body: parsed.value } satisfies LiveChange)
      const attempt = await ctx.store.getAttempt(eventId, phaseId, bib)
      return { attempt } as AttemptPutResponse
    })

    scope.delete<Request>('/ingest/v2/attempts/:phaseId/:bib', async (request: FastifyRequest<Request>, reply) => {
      const { phaseId, bib } = request.params
      await ingest(deps, ingestEventId(request), { kind: 'attempt-delete', phaseId, bib } satisfies LiveChange)
      return reply.code(204).send()
    })

    scope.delete<Request>('/ingest/v2/phases/:phaseId', async (request: FastifyRequest<Request>, reply) => {
      const { phaseId } = request.params
      await ingest(deps, ingestEventId(request), { kind: 'phase-delete', phaseId } satisfies LiveChange)
      return reply.code(204).send()
    })

    scope.put<Request>('/ingest/v2/phases/:phaseId/attempts', async (request: FastifyRequest<Request>, reply) => {
      const parsed = parseBody(phaseAttemptsPutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { phaseId } = request.params
      if (await isClassification(eventId, phaseId)) return phaseKindRefused(reply, 'classification-phase')
      await ingest(deps, eventId, { kind: 'phase-replace', phaseId, body: parsed.value } satisfies LiveChange)
      const attempts = await ctx.store.listAttempts(eventId, phaseId)
      return { attempts } as PhaseAttemptsPutResponse
    })

    scope.put<Request>('/ingest/v2/phases/:phaseId/classification', async (request: FastifyRequest<Request>, reply) => {
      const parsed = parseBody(classificationPutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      const { phaseId } = request.params
      // "The Phase must have kind: 'classification'" (§8.3): a Phase not pushed has no kind yet.
      if ((await isClassification(eventId, phaseId)) !== true) return phaseKindRefused(reply, 'not-classification-phase')
      await ingest(deps, eventId, { kind: 'classification', phaseId, body: parsed.value } satisfies LiveChange)
      const standing = (await ctx.store.listStandings(eventId)).find(
        (s) => s.scope.kind === 'classification' && ownerPhaseId(s.scope) === phaseId,
      )
      return { standing } as ClassificationPutResponse
    })

    scope.put<Request>('/ingest/v2/oncourse', async (request: FastifyRequest<Request>, reply) => {
      const parsed = parseBody(onCoursePutSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed)
      const eventId = ingestEventId(request)
      await ingest(deps, eventId, { kind: 'oncourse', body: parsed.value } satisfies LiveChange)
      return (await ctx.store.getOnCourse(eventId)) as OnCoursePutResponse
    })
  })
}
