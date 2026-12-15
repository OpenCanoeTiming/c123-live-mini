import { z } from 'zod'
import type {
  AdminEventCreate,
  AdminEventPatch,
  AttemptPut,
  ClassificationPut,
  ClassPut,
  CoursePut,
  EntryPut,
  EventDetails,
  EventPut,
  OnCoursePut,
  PhaseAttemptsPut,
  PhasePut,
} from '@opencanoetiming/c123-contract'
import type { FieldIssue } from './errors.js'

// The §8.3 request bodies (CONTRACTS §8.3, §8.6). Objects are strict: a body is one of the shapes,
// and a key it does not define (a Phase `format`, say) is refused. Closed vocabularies are enums,
// never extended. Each schema is checked against the contract package's `*Put` type below.

const DATE = /^\d{4}-\d{2}-\d{2}$/

const date = z.string().regex(DATE)
const timestamp = z.iso.datetime({ offset: true })
const id = z.string().min(1)

const ageCategory = z.strictObject({ ageCategoryId: id, name: z.string() })

export const classPutSchema = z.strictObject({
  code: z.string(),
  name: z.string(),
  discipline: z.enum(['slalom', 'cross']),
  ageCategories: z.array(ageCategory),
})

const gate = z.strictObject({ number: z.number(), kind: z.enum(['downstream', 'upstream']) })

const slot = z.strictObject({
  slot: z.number(),
  kind: z.enum(['gate', 'start-ramp', 'roll-zone']),
  gateNumber: z.number().optional(),
  caption: z.string().optional(),
})

export const coursePutSchema = z.strictObject({
  gates: z.array(gate),
  sectorEndsAfterGate: z.array(z.number()),
  splitsAfterGate: z.array(z.number()),
  layout: z.string().optional(),
  slots: z.array(slot).optional(),
  captions: z.array(z.string()).optional(),
})

const pairRole = z.strictObject({
  role: z.enum(['first', 'second']),
  siblingPhaseId: id.nullable(),
  combination: z.enum(['best', 'sum']),
})

export const phasePutSchema = z.strictObject({
  classId: id,
  kind: z.enum(['race', 'classification']),
  stage: z.enum(['run', 'time-trial', 'heats', 'quarter-final', 'semi-final', 'final', 'super-final', 'classification']),
  scoringKind: z.enum(['duration', 'ordinal']),
  pair: pairRole.nullable(),
  heats: z.boolean(),
  date,
  courseId: id.nullable(),
  scheduledStart: timestamp.nullable(),
  programmeOrder: z.number().nullable(),
  title: z.string().nullable(),
  status: z.enum(['scheduled', 'running', 'paused', 'unofficial', 'official', 'revised', 'protested', 'postponed', 'cancelled', 'other']),
})

const externalId = z.strictObject({ scheme: z.string(), value: z.string() })

const member = z.strictObject({
  givenName: z.string(),
  familyName: z.string(),
  // Optional, and kept as entered (CONTRACTS §8.3).
  birthDate: date.optional(),
  // A required key, `null` allowed (CONTRACTS §8.3; ADR-006).
  externalId: externalId.nullable(),
})

export const entryPutSchema = z.strictObject({
  classId: id,
  displayName: z.string(),
  isTeam: z.boolean(),
  club: z.string().nullable(),
  nation: z.string().nullable(),
  ageCategoryId: id.nullable(),
  eventBib: z.string().nullable(),
  members: z.array(member),
})

// An Attempt's fields arrive wrapped (CONTRACTS §1.2, §8.3), each value refined for its field.
const observed = <T extends z.ZodType>(value: T) =>
  z.discriminatedUnion('state', [
    z.strictObject({
      state: z.literal('known'),
      value,
      observedAt: timestamp,
      eventTime: timestamp.optional(),
      source: z.enum(['tcp', 'xml', 'operator-write', 'bridge']),
      confidence: z.enum(['authoritative', 'inferred']),
      provisional: z.boolean(),
    }),
    z.strictObject({ state: z.literal('not-yet') }),
    z.strictObject({ state: z.literal('unavailable'), reason: z.enum(['not-configured', 'source-unreachable', 'not-applicable']) }),
  ])

const noResult = z.enum(['dns', 'dnf', 'dsq', 'dsq-r', 'dqb', 'cap', 'ral', 'other'])
const attemptStatus = z.enum(['not-started', 'at-start', 'on-course', 'left-without-finish', 'finished', 'non-ranked', ...noResult.options])

const outcome = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pending') }),
  z.strictObject({ kind: z.literal('running'), elapsedSeconds: z.number(), penaltySeconds: z.number() }),
  z.strictObject({ kind: z.literal('duration'), runSeconds: z.number(), penaltySeconds: z.number(), totalSeconds: z.number() }),
  z.strictObject({ kind: z.literal('ordinal'), order: z.number() }),
  z.strictObject({ kind: z.literal('no-result'), status: noResult }),
])

const attemptGate = z.strictObject({
  number: z.number(),
  penalty: z.number().nullable(),
  memberPenalties: z.array(z.number().nullable()).optional(),
})

const attemptFields = {
  entry: observed(z.strictObject({ entryId: id })),
  run: observed(z.number()),
  startOrder: observed(z.number()),
  scheduledStart: observed(timestamp),
  heat: observed(z.number()),
  startLane: observed(z.number()),
  status: observed(attemptStatus),
  outcome: observed(outcome),
  gates: observed(z.array(attemptGate)),
  splits: observed(z.array(z.strictObject({ number: z.number(), elapsedSeconds: z.number() }))),
  faults: observed(z.strictObject({ count: z.number(), gates: z.array(z.string()), lastCleanSlot: z.number() })),
  courseOrder: observed(z.number()),
  timeToBeat: observed(z.strictObject({ mode: z.enum(['target', 'delta']), seconds: z.number(), holder: z.string().optional() })),
  placement: observed(z.strictObject({ rank: z.number(), order: z.number() })),
  pairTotal: observed(z.number().nullable()),
  countingRun: observed(z.union([z.literal(1), z.literal(2)])),
  underReview: observed(z.boolean()),
  qualified: observed(z.boolean()),
}

/** Any non-empty subset of the Attempt's Observed fields (CONTRACTS §8.3). */
export const attemptPutSchema = z
  .strictObject(attemptFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: 'empty' })

export const phaseAttemptsPutSchema = z.strictObject({
  attempts: z.array(z.strictObject(attemptFields).partial().extend({ bib: id })),
})

const classificationRow = z.strictObject({
  entryId: id,
  bib: z.string(),
  rank: z.number().nullable(),
  order: z.number(),
  decidedIn: z.string().nullable(),
})

/** `rows: []` is refused (CONTRACTS §8.3, §8.6): an emptied classification is never shown. */
export const classificationPutSchema = z.strictObject({
  rows: z.array(classificationRow).min(1),
  asOf: timestamp,
})

/** An `attemptId` is `${phaseId}:${bib}` (CONTRACTS §2): a non-empty phaseId, a ':' and a non-empty bib. */
const attemptId = z.string().refine((value) => {
  const cut = value.lastIndexOf(':')
  return cut > 0 && cut < value.length - 1
}, 'not phaseId:bib')

export const onCoursePutSchema = z.strictObject({
  attemptIds: z.array(attemptId),
  featuredByUpstream: attemptId.nullable(),
})

// The master routes' bodies (CONTRACTS §8.1). `details` is set whole, both dates required (§8.3).

export const eventDetailsSchema = z.strictObject({
  subtitle: z.string().optional(),
  venue: z.string().optional(),
  facility: z.string().optional(),
  startDate: date,
  endDate: date,
})

const birthDatePublication = z.enum(['none', 'year', 'full'])
const eventStatus = z.enum(['upcoming', 'live', 'finished', 'official'])

/** The event resource (§8.3): a non-empty subset; the key is the scope. */
export const eventPutSchema = z
  .strictObject({
    name: z.string().optional(),
    details: eventDetailsSchema.optional(),
    status: eventStatus.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'empty' })

export const adminEventCreateSchema = z.strictObject({
  organiserName: z.string(),
  name: z.string(),
  details: eventDetailsSchema.optional(),
  birthDatePublication: birthDatePublication.optional(),
  organiserId: id.optional(),
})

/** A non-empty subset; `status` is a request of §8.3's state rule. */
export const adminEventPatchSchema = z
  .strictObject({
    organiserName: z.string().optional(),
    name: z.string().optional(),
    details: eventDetailsSchema.optional(),
    birthDatePublication: birthDatePublication.optional(),
    status: eventStatus.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'empty' })

// Compile-time: each schema accepts exactly the package's type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const schemasMatchPackage: [
  Same<z.infer<typeof classPutSchema>, ClassPut>,
  Same<z.infer<typeof coursePutSchema>, CoursePut>,
  Same<z.infer<typeof phasePutSchema>, PhasePut>,
  Same<z.infer<typeof entryPutSchema>, EntryPut>,
  Same<z.infer<typeof attemptPutSchema>, AttemptPut>,
  Same<z.infer<typeof phaseAttemptsPutSchema>, PhaseAttemptsPut>,
  Same<z.infer<typeof classificationPutSchema>, ClassificationPut>,
  Same<z.infer<typeof onCoursePutSchema>, OnCoursePut>,
  Same<z.infer<typeof eventDetailsSchema>, EventDetails>,
  Same<z.infer<typeof adminEventCreateSchema>, AdminEventCreate>,
  Same<z.infer<typeof adminEventPatchSchema>, AdminEventPatch>,
  Same<z.infer<typeof eventPutSchema>, EventPut>,
] = [true, true, true, true, true, true, true, true, true, true, true, true]
void schemasMatchPackage

/** The legacy ingest's top-level keys: a JSON body carrying one is a vendor payload. */
const LEGACY_KEYS = ['xml', 'oncourse', 'results']

export type Parsed<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'vendor-payload-rejected' }
  | { ok: false; code: 'validation-failed'; details: FieldIssue[] }

/** A raw vendor export where a structured resource was required (CONTRACTS §8.6). */
function isVendorPayload(body: unknown): boolean {
  if (typeof body === 'string') return body.trimStart().startsWith('<')
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    return Object.keys(body).some((key) => LEGACY_KEYS.includes(key))
  }
  return false
}

function issues(error: z.ZodError): FieldIssue[] {
  return error.issues.flatMap((issue): FieldIssue[] => {
    const at = issue.path.map(String)
    if (issue.code === 'unrecognized_keys') return issue.keys.map((key) => ({ field: [...at, key].join('.'), issue: 'not-allowed' }))
    const field = at.length > 0 ? at.join('.') : 'body'
    if (issue.code === 'invalid_type' && issue.input === undefined) return [{ field, issue: 'missing' }]
    if (issue.code === 'invalid_value') return [{ field, issue: 'not-in-vocabulary' }]
    if (issue.code === 'custom') return [{ field, issue: issue.message }]
    return [{ field, issue: issue.code }]
  })
}

/** Validates one body: the value, or the refused fields. */
export function validateBody<T>(schema: z.ZodType<T>, body: unknown): { ok: true; value: T } | { ok: false; details: FieldIssue[] } {
  const result = schema.safeParse(body, { reportInput: true })
  if (result.success) return { ok: true, value: result.data }
  return { ok: false, details: issues(result.error) }
}

/** Validates one §8.3 body: the value, or the error code and the refused fields. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): Parsed<T> {
  if (isVendorPayload(body)) return { ok: false, code: 'vendor-payload-rejected' }
  const result = validateBody(schema, body)
  return result.ok ? result : { ok: false, code: 'validation-failed', details: result.details }
}
