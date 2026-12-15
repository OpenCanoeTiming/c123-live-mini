import type { FastifyInstance, FastifyReply } from 'fastify'
import type {
  AdminEvent,
  AdminEventCreateResponse,
  AdminEventResponse,
  AdminEventsResponse,
  AdminKey,
} from '@opencanoetiming/c123-contract'
import { imageUrl } from './image.js'
import { ingestBodyHandling, sendError, type FieldIssue } from './errors.js'
import { masterAuth } from './master-auth.js'
import type { LiveContext } from './plugin.js'
import { deleteEvent, issueKey, operatorDetails, provisionEvent, revokeKeyById, UnknownOrganiserError } from './provision.js'
import { adminEventCreateSchema, adminEventPatchSchema, validateBody } from './schemas.js'
import type { LiveStoreReader } from './store.js'
import { applyBirthDatePublication, endStreams } from './stream.js'

// The master routes (CONTRACTS §8.1) under `/admin/v1`, every one behind the master credential:
// create, list, read, change and delete events, issue and revoke their keys. A key is in clear only
// in the answer that issues it.

type Params = { Params: { eventId: string; keyId: string }; Body: unknown }

function refused(reply: FastifyReply, details: FieldIssue[]): FastifyReply {
  return sendError(reply, 'validation-failed', 'the body does not match the resource', details)
}

const notFound = (reply: FastifyReply): FastifyReply => sendError(reply, 'event-not-found', 'no such event')

/** The event as the master routes answer it; never a key in clear. */
async function adminEvent(store: LiveStoreReader, eventId: string): Promise<AdminEvent | undefined> {
  const record = await store.getEvent(eventId)
  const state = await store.getEventState(eventId)
  const provisioning = await store.getEventProvisioning(eventId)
  if (!record || !state || !provisioning) return undefined
  return {
    eventId,
    organiserId: record.event.organiserId,
    organiserName: record.organiserName,
    name: record.event.name,
    details: record.event.details,
    birthDatePublication: record.birthDatePublication,
    status: state.status,
    statusChangedAt: state.statusChangedAt,
    imageUrl: imageUrl(eventId, await store.getEventImageVersion(eventId)),
    lastPushAt: state.lastPushAt,
    createdAt: provisioning.createdAt,
    keys: provisioning.keys,
  }
}

export function registerAdmin(app: FastifyInstance, ctx: LiveContext, masterPasswords: readonly string[]): void {
  const now = (): string => new Date(ctx.clock.now()).toISOString()

  app.register(async (scope) => {
    ingestBodyHandling(scope)
    scope.addHook('onRequest', masterAuth(masterPasswords))

    scope.post<Params>('/admin/v1/events', async (request, reply) => {
      const parsed = validateBody(adminEventCreateSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed.details)
      let provisioned
      try {
        provisioned = await provisionEvent(ctx.db, { ...parsed.value, at: now() })
      } catch (error) {
        if (error instanceof UnknownOrganiserError) return refused(reply, [{ field: 'organiserId', issue: 'unknown' }])
        throw error
      }
      const event = (await adminEvent(ctx.store, provisioned.eventId)) as AdminEvent
      const answer: AdminEventCreateResponse = { event, key: { keyId: provisioned.keyId, apiKey: provisioned.key } }
      return reply.code(201).send(answer)
    })

    scope.get('/admin/v1/events', async (): Promise<AdminEventsResponse> => {
      const events: AdminEvent[] = []
      for (const listing of await ctx.store.listEvents()) {
        const event = await adminEvent(ctx.store, listing.event.eventId)
        if (event) events.push(event)
      }
      return { events }
    })

    scope.get<Params>('/admin/v1/events/:eventId', async (request, reply) => {
      const event = await adminEvent(ctx.store, request.params.eventId)
      if (!event) return notFound(reply)
      return { event } satisfies AdminEventResponse
    })

    scope.patch<Params>('/admin/v1/events/:eventId', async (request, reply) => {
      const parsed = validateBody(adminEventPatchSchema, request.body)
      if (!parsed.ok) return refused(reply, parsed.details)
      const { organiserName, name, details, birthDatePublication, status } = parsed.value
      const { eventId } = request.params
      const at = now()
      const event = await ctx.store.transaction(async (tx) => {
        const record = await tx.getEvent(eventId)
        if (!record) return undefined
        if (organiserName !== undefined) await tx.renameOrganiser(record.event.organiserId, organiserName)
        await tx.setEventFields(eventId, { name, birthDatePublication, details: details && operatorDetails(details, at) })
        // A request of the state rule (CONTRACTS §8.3): any state, at any time.
        if (status !== undefined) await tx.setEventStatus(eventId, status, at)
        return adminEvent(tx, eventId)
      })
      if (!event) return notFound(reply)
      if (birthDatePublication !== undefined) applyBirthDatePublication(ctx, eventId, event.birthDatePublication)
      return { event } satisfies AdminEventResponse
    })

    scope.delete<Params>('/admin/v1/events/:eventId', async (request, reply) => {
      const { eventId } = request.params
      if (!(await deleteEvent(ctx.db, eventId))) return notFound(reply)
      endStreams(ctx, eventId)
      return reply.code(204).send()
    })

    scope.post<Params>('/admin/v1/events/:eventId/keys', async (request, reply) => {
      const issued = await issueKey(ctx.db, request.params.eventId)
      if (!issued) return notFound(reply)
      const answer: AdminKey = { keyId: issued.keyId, apiKey: issued.key }
      return reply.code(201).send(answer)
    })

    scope.delete<Params>('/admin/v1/events/:eventId/keys/:keyId', async (request, reply) => {
      const { eventId, keyId } = request.params
      // §1.4 has no code for an unknown key of a known event; it reads as the event's own 404.
      if (!(await revokeKeyById(ctx.db, eventId, keyId, now()))) return notFound(reply)
      return reply.code(204).send()
    })
  })
}
