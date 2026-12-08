import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { EventPutResponse } from '@opencanoetiming/c123-contract'
import { ingestAuth, ingestEventId } from './auth.js'
import { ingestBodyHandling, sendError } from './errors.js'
import type { LiveContext } from './plugin.js'
import { operatorDetails } from './provision.js'
import { eventPutSchema, parseBody } from './schemas.js'

// The event resource (CONTRACTS §8.3): `PUT /ingest/v2/event` under the event's key, which is the
// scope (§8.1). It sets any of `name`, `details` (whole, `known` from an operator write) and the
// state, and answers the event as stored. It is not results data: it is no ingest unit, records
// no push, takes no `seq`, moves the state by no rule and emits nothing.

type Body = { Body: unknown }

export function registerIngestEvent(app: FastifyInstance, ctx: LiveContext): void {
  app.register(async (scope) => {
    ingestBodyHandling(scope)
    scope.addHook('onRequest', ingestAuth(ctx))

    scope.put<Body>('/ingest/v2/event', async (request: FastifyRequest<Body>, reply: FastifyReply) => {
      const parsed = parseBody(eventPutSchema, request.body)
      if (!parsed.ok) {
        return parsed.code === 'vendor-payload-rejected'
          ? sendError(reply, 'vendor-payload-rejected', 'a raw vendor payload where a structured resource was required')
          : sendError(reply, 'validation-failed', 'the body does not match the resource', parsed.details)
      }
      const eventId = ingestEventId(request)
      const { name, details, status } = parsed.value
      const at = new Date(ctx.clock.now()).toISOString()
      const answer = await ctx.store.transaction(async (tx): Promise<EventPutResponse | undefined> => {
        await tx.setEventFields(eventId, { name, details: details && operatorDetails(details, at) })
        // A request of the state rule: any state, at any time.
        if (status !== undefined) await tx.setEventStatus(eventId, status, at)
        const record = await tx.getEvent(eventId)
        const state = await tx.getEventState(eventId)
        return record && state && { event: record.event, status: state.status }
      })
      if (!answer) return sendError(reply, 'event-not-found', 'no such event')
      return answer
    })
  })
}
