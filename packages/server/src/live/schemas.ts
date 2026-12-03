import { z } from 'zod'
import type { ClassPut, CoursePut, EntryPut, PhasePut } from '@opencanoetiming/c123-contract'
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

export const coursePutSchema = z.strictObject({
  gates: z.array(gate),
  sectorEndsAfterGate: z.array(z.number()),
  splitsAfterGate: z.array(z.number()),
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

// Compile-time: each schema accepts exactly the package's type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const schemasMatchPackage: [
  Same<z.infer<typeof classPutSchema>, ClassPut>,
  Same<z.infer<typeof coursePutSchema>, CoursePut>,
  Same<z.infer<typeof phasePutSchema>, PhasePut>,
  Same<z.infer<typeof entryPutSchema>, EntryPut>,
] = [true, true, true, true]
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
    return [{ field, issue: issue.code }]
  })
}

/** Validates one §8.3 body: the value, or the error code and the refused fields. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): Parsed<T> {
  if (isVendorPayload(body)) return { ok: false, code: 'vendor-payload-rejected' }
  const result = schema.safeParse(body, { reportInput: true })
  if (result.success) return { ok: true, value: result.data }
  return { ok: false, code: 'validation-failed', details: issues(result.error) }
}
