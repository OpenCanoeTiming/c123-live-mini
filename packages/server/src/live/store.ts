import { sql, type Kysely, type Selectable } from 'kysely'
import type {
  Attempt,
  Class,
  ClassificationPut,
  Course,
  Entry,
  Event,
  EventDetails,
  EventStatus,
  LivePhase,
  OnCoursePutResponse,
  PublicStanding,
  Observed,
  Timestamp,
} from '@opencanoetiming/c123-contract'
import type { Database, LiveEventsTable } from '../db/schema.js'
import type { BirthDatePublication } from './provision.js'
import type { LiveAttemptRecord } from './merge.js'
import { currentSeq, nextSeq } from './seq.js'

/** The Event with the settings provisioned out of band (CONTRACTS §8.4). */
export interface LiveEventRecord {
  event: Event
  organiserName: string
  birthDatePublication: BirthDatePublication
}

/** The event's state (CONTRACTS §8.3) and its last accepted push (§8.4). */
export interface LiveEventState {
  status: EventStatus
  /** The time the state last changed; the creation time before the first change. */
  statusChangedAt: Timestamp
  /** The ingest time of the event's last accepted push, null before the first. */
  lastPushAt: Timestamp | null
}

/** The event's image as stored (CONTRACTS §8.3). */
export interface LiveEventImage {
  contentType: string
  data: Buffer
  version: number
}

/** One of an event's keys as the master routes list it, never the key itself (CONTRACTS §8.1). */
export interface LiveKeyListing {
  keyId: string
  createdAt: Timestamp
  revokedAt: Timestamp | null
}

/** When the event was created and its keys (CONTRACTS §8.1). */
export interface LiveEventProvisioning {
  createdAt: Timestamp
  /** Oldest first. */
  keys: LiveKeyListing[]
}

/** The event's own fields a request sets (CONTRACTS §8.1, §8.3); only those present change. */
export interface LiveEventFields {
  name?: string
  details?: Observed<EventDetails>
  birthDatePublication?: BirthDatePublication
}

/** An event as the calendar lists it (CONTRACTS §8.4). */
export interface LiveEventListing extends LiveEventRecord, LiveEventState {
  /** The version of the event's image, null without one (CONTRACTS §8.3). */
  imageVersion: number | null
}

/** A Course to store; a layout field it leaves out is written `not-yet` on insert and kept on update. */
export type CourseBody = Omit<Course, 'layout' | 'slots' | 'captions'> & Partial<Pick<Course, 'layout' | 'slots' | 'captions'>>
export type OnCourseState = OnCoursePutResponse

/**
 * Reads of the live store. Every read is scoped by `eventId`: no id below
 * the event is unique on its own (CONTRACTS §8.1).
 */
export interface LiveStoreReader {
  getEvent(eventId: string): Promise<LiveEventRecord | undefined>
  getEventState(eventId: string): Promise<LiveEventState | undefined>
  /** The version of the event's image, null without one or without the event. */
  getEventImageVersion(eventId: string): Promise<number | null>
  getEventImage(eventId: string): Promise<LiveEventImage | undefined>
  /** Every provisioned event, across organisers. */
  listEvents(): Promise<LiveEventListing[]>
  getEventProvisioning(eventId: string): Promise<LiveEventProvisioning | undefined>
  getClass(eventId: string, classId: string): Promise<Class | undefined>
  listClasses(eventId: string): Promise<Class[]>
  getCourse(eventId: string, courseId: string): Promise<Course | undefined>
  listCourses(eventId: string): Promise<Course[]>
  getPhase(eventId: string, phaseId: string): Promise<LivePhase | undefined>
  listPhases(eventId: string, classId?: string): Promise<LivePhase[]>
  getEntry(eventId: string, entryId: string): Promise<Entry | undefined>
  listEntries(eventId: string, classId?: string): Promise<Entry[]>
  getAttempt(eventId: string, phaseId: string, bib: string): Promise<Attempt | undefined>
  /** The Attempts of one Phase, or of the whole event without `phaseId`. */
  listAttempts(eventId: string, phaseId?: string): Promise<Attempt[]>
  /** The Attempt with the bridge envelopes its organiser corrections are held against. */
  getAttemptRecord(eventId: string, phaseId: string, bib: string): Promise<LiveAttemptRecord | undefined>
  getOnCourse(eventId: string): Promise<OnCourseState | undefined>
  getClassification(eventId: string, phaseId: string): Promise<ClassificationPut | undefined>
  listStandings(eventId: string, classId?: string): Promise<PublicStanding[]>
  currentSeq(): Promise<number>
}

/** Writes, available only inside `transaction`, so a change and its `seq` commit together. */
export interface LiveStoreWriter extends LiveStoreReader {
  putClass(eventId: string, value: Class): Promise<void>
  putCourse(eventId: string, value: CourseBody): Promise<void>
  putPhase(eventId: string, value: LivePhase): Promise<void>
  deletePhase(eventId: string, phaseId: string): Promise<void>
  putEntry(eventId: string, value: Entry): Promise<void>
  putAttempt(eventId: string, value: Attempt, bridgeHeld?: LiveAttemptRecord['bridgeHeld']): Promise<void>
  deleteAttempt(eventId: string, phaseId: string, bib: string): Promise<void>
  putOnCourse(eventId: string, value: OnCourseState): Promise<void>
  putClassification(eventId: string, phaseId: string, value: ClassificationPut): Promise<void>
  deleteClassification(eventId: string, phaseId: string): Promise<void>
  putStanding(eventId: string, value: PublicStanding): Promise<void>
  deleteStanding(eventId: string, standingKey: string): Promise<void>
  /** Records the event's last accepted push (CONTRACTS §8.4). */
  recordPush(eventId: string, at: Timestamp): Promise<void>
  /**
   * Sets the event's state (CONTRACTS §8.3), by a rule or on request; `at` becomes the time it
   * last changed. Setting the state it already has changes nothing.
   */
  setEventStatus(eventId: string, status: EventStatus, at: Timestamp): Promise<void>
  /** Sets the event's own fields present in `fields` (CONTRACTS §8.1). */
  setEventFields(eventId: string, fields: LiveEventFields): Promise<void>
  /** Stores the event's image, replacing any, under a version that has not been used. */
  setEventImage(eventId: string, contentType: string, data: Buffer): Promise<void>
  /** Removes the event's image; none stored changes nothing. */
  deleteEventImage(eventId: string): Promise<void>
  /** Renames an organiser for all its events (CONTRACTS §8.1). */
  renameOrganiser(organiserId: string, organiserName: string): Promise<void>
  nextSeq(): Promise<number>
}

export interface LiveStore extends LiveStoreReader {
  transaction<T>(fn: (tx: LiveStoreWriter) => Promise<T>): Promise<T>
}

/** Store a body without its identity keys; they come back from the key columns. */
function body<T extends object>(value: T, ...omit: (keyof T)[]): string {
  const copy: Partial<T> = { ...value }
  for (const key of omit) delete copy[key]
  return JSON.stringify(copy)
}

function parse<T>(json: string): T {
  return JSON.parse(json) as T
}

function toClass(row: { event_id: string; class_id: string; data: string }): Class {
  return { classId: row.class_id, eventId: row.event_id, ...parse<Omit<Class, 'classId' | 'eventId'>>(row.data) }
}

function toCourse(row: {
  event_id: string
  course_id: string
  data: string
  layout: string
  slots: string
  captions: string
}): Course {
  return {
    courseId: row.course_id,
    eventId: row.event_id,
    ...parse<Omit<Course, 'courseId' | 'eventId' | 'layout' | 'slots' | 'captions'>>(row.data),
    layout: parse(row.layout),
    slots: parse(row.slots),
    captions: parse(row.captions),
  }
}

function toPhase(row: { phase_id: string; class_id: string; data: string }): LivePhase {
  return { phaseId: row.phase_id, classId: row.class_id, ...parse<Omit<LivePhase, 'phaseId' | 'classId'>>(row.data) }
}

function toEntry(row: { entry_id: string; class_id: string; data: string }): Entry {
  return { entryId: row.entry_id, classId: row.class_id, ...parse<Omit<Entry, 'entryId' | 'classId'>>(row.data) }
}

function toAttempt(row: { phase_id: string; bib: string; data: string }): Attempt {
  return {
    attemptId: `${row.phase_id}:${row.bib}`,
    phaseId: row.phase_id,
    bib: row.bib,
    ...parse<Omit<Attempt, 'attemptId' | 'phaseId' | 'bib'>>(row.data),
  }
}

function toEventRecord(row: Selectable<LiveEventsTable>): LiveEventRecord {
  return {
    event: { eventId: row.event_id, organiserId: row.organiser_id, name: row.name, details: parse(row.details) },
    organiserName: row.organiser_name,
    birthDatePublication: row.birth_date_publication,
  }
}

function toImageVersion(row: Selectable<LiveEventsTable>): number | null {
  return row.image_type === null ? null : row.image_version
}

function toEventState(row: Selectable<LiveEventsTable>): LiveEventState {
  return {
    status: row.status,
    statusChangedAt: row.status_changed_at ?? row.created_at,
    lastPushAt: row.last_push_at,
  }
}

class Reader implements LiveStoreReader {
  constructor(protected readonly db: Kysely<Database>) {}

  async getEvent(eventId: string): Promise<LiveEventRecord | undefined> {
    const row = await this.db.selectFrom('live_events').selectAll().where('event_id', '=', eventId).executeTakeFirst()
    return row && toEventRecord(row)
  }

  async listEvents(): Promise<LiveEventListing[]> {
    const rows = await this.db.selectFrom('live_events').selectAll().orderBy('event_id').execute()
    return rows.map((row) => ({ ...toEventRecord(row), ...toEventState(row), imageVersion: toImageVersion(row) }))
  }

  async getEventProvisioning(eventId: string): Promise<LiveEventProvisioning | undefined> {
    const event = await this.db.selectFrom('live_events').select('created_at').where('event_id', '=', eventId).executeTakeFirst()
    if (!event) return undefined
    const rows = await this.db
      .selectFrom('live_keys')
      .select(['key_id', 'created_at', 'revoked_at'])
      .where('event_id', '=', eventId)
      .orderBy('created_at')
      .orderBy('key_id')
      .execute()
    return { createdAt: event.created_at, keys: rows.map((row) => ({ keyId: row.key_id, createdAt: row.created_at, revokedAt: row.revoked_at })) }
  }

  async getEventState(eventId: string): Promise<LiveEventState | undefined> {
    const row = await this.db.selectFrom('live_events').selectAll().where('event_id', '=', eventId).executeTakeFirst()
    return row && toEventState(row)
  }

  async getEventImageVersion(eventId: string): Promise<number | null> {
    const row = await this.db.selectFrom('live_events').selectAll().where('event_id', '=', eventId).executeTakeFirst()
    return row ? toImageVersion(row) : null
  }

  async getEventImage(eventId: string): Promise<LiveEventImage | undefined> {
    const row = await this.db
      .selectFrom('live_events')
      .innerJoin('live_event_images', 'live_event_images.event_id', 'live_events.event_id')
      .select(['live_events.image_type', 'live_events.image_version', 'live_event_images.data'])
      .where('live_events.event_id', '=', eventId)
      .executeTakeFirst()
    return row && row.image_type !== null ? { contentType: row.image_type, data: Buffer.from(row.data), version: row.image_version } : undefined
  }

  async getClass(eventId: string, classId: string): Promise<Class | undefined> {
    const row = await this.db
      .selectFrom('live_classes')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('class_id', '=', classId)
      .executeTakeFirst()
    return row && toClass(row)
  }

  async listClasses(eventId: string): Promise<Class[]> {
    const rows = await this.db.selectFrom('live_classes').selectAll().where('event_id', '=', eventId).orderBy('class_id').execute()
    return rows.map(toClass)
  }

  async getCourse(eventId: string, courseId: string): Promise<Course | undefined> {
    const row = await this.db
      .selectFrom('live_courses')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('course_id', '=', courseId)
      .executeTakeFirst()
    return row && toCourse(row)
  }

  async listCourses(eventId: string): Promise<Course[]> {
    const rows = await this.db.selectFrom('live_courses').selectAll().where('event_id', '=', eventId).orderBy('course_id').execute()
    return rows.map(toCourse)
  }

  async getPhase(eventId: string, phaseId: string): Promise<LivePhase | undefined> {
    const row = await this.db
      .selectFrom('live_phases')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('phase_id', '=', phaseId)
      .executeTakeFirst()
    return row && toPhase(row)
  }

  async listPhases(eventId: string, classId?: string): Promise<LivePhase[]> {
    let query = this.db.selectFrom('live_phases').selectAll().where('event_id', '=', eventId)
    if (classId !== undefined) query = query.where('class_id', '=', classId)
    return (await query.orderBy('phase_id').execute()).map(toPhase)
  }

  async getEntry(eventId: string, entryId: string): Promise<Entry | undefined> {
    const row = await this.db
      .selectFrom('live_entries')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('entry_id', '=', entryId)
      .executeTakeFirst()
    return row && toEntry(row)
  }

  async listEntries(eventId: string, classId?: string): Promise<Entry[]> {
    let query = this.db.selectFrom('live_entries').selectAll().where('event_id', '=', eventId)
    if (classId !== undefined) query = query.where('class_id', '=', classId)
    return (await query.orderBy('entry_id').execute()).map(toEntry)
  }

  async getAttempt(eventId: string, phaseId: string, bib: string): Promise<Attempt | undefined> {
    const row = await this.db
      .selectFrom('live_attempts')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('phase_id', '=', phaseId)
      .where('bib', '=', bib)
      .executeTakeFirst()
    return row && toAttempt(row)
  }

  async getAttemptRecord(eventId: string, phaseId: string, bib: string): Promise<LiveAttemptRecord | undefined> {
    const row = await this.db
      .selectFrom('live_attempts')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('phase_id', '=', phaseId)
      .where('bib', '=', bib)
      .executeTakeFirst()
    return row && { attempt: toAttempt(row), bridgeHeld: parse(row.bridge_held) }
  }

  async listAttempts(eventId: string, phaseId?: string): Promise<Attempt[]> {
    let query = this.db.selectFrom('live_attempts').selectAll().where('event_id', '=', eventId)
    if (phaseId !== undefined) query = query.where('phase_id', '=', phaseId)
    return (await query.orderBy('phase_id').orderBy('bib').execute()).map(toAttempt)
  }

  async getOnCourse(eventId: string): Promise<OnCourseState | undefined> {
    const row = await this.db.selectFrom('live_oncourse').selectAll().where('event_id', '=', eventId).executeTakeFirst()
    if (!row) return undefined
    return { attemptIds: parse(row.attempt_ids), featuredByUpstream: row.featured_by_upstream, asOf: row.as_of }
  }

  async getClassification(eventId: string, phaseId: string): Promise<ClassificationPut | undefined> {
    const row = await this.db
      .selectFrom('live_classification_rows')
      .selectAll()
      .where('event_id', '=', eventId)
      .where('phase_id', '=', phaseId)
      .executeTakeFirst()
    return row && { rows: parse(row.rows), asOf: row.as_of }
  }

  async listStandings(eventId: string, classId?: string): Promise<PublicStanding[]> {
    let query = this.db.selectFrom('live_standings').select('data').where('event_id', '=', eventId)
    if (classId !== undefined) query = query.where('class_id', '=', classId)
    return (await query.orderBy('standing_key').execute()).map((row) => parse<PublicStanding>(row.data))
  }

  currentSeq(): Promise<number> {
    return currentSeq(this.db)
  }
}

class Writer extends Reader implements LiveStoreWriter {
  async putClass(eventId: string, value: Class): Promise<void> {
    const data = body(value, 'classId', 'eventId')
    await this.db
      .insertInto('live_classes')
      .values({ event_id: eventId, class_id: value.classId, data })
      .onConflict((oc) => oc.columns(['event_id', 'class_id']).doUpdateSet({ data }))
      .execute()
  }

  async putCourse(eventId: string, value: CourseBody): Promise<void> {
    const row = {
      data: body(value, 'courseId', 'eventId', 'layout', 'slots', 'captions'),
      ...(value.layout !== undefined ? { layout: JSON.stringify(value.layout) } : {}),
      ...(value.slots !== undefined ? { slots: JSON.stringify(value.slots) } : {}),
      ...(value.captions !== undefined ? { captions: JSON.stringify(value.captions) } : {}),
    }
    await this.db
      .insertInto('live_courses')
      .values({ event_id: eventId, course_id: value.courseId, ...row })
      .onConflict((oc) => oc.columns(['event_id', 'course_id']).doUpdateSet(row))
      .execute()
  }

  async putPhase(eventId: string, value: LivePhase): Promise<void> {
    const data = body(value, 'phaseId', 'classId')
    await this.db
      .insertInto('live_phases')
      .values({ event_id: eventId, phase_id: value.phaseId, class_id: value.classId, data })
      .onConflict((oc) => oc.columns(['event_id', 'phase_id']).doUpdateSet({ class_id: value.classId, data }))
      .execute()
  }

  async deletePhase(eventId: string, phaseId: string): Promise<void> {
    await this.db.deleteFrom('live_phases').where('event_id', '=', eventId).where('phase_id', '=', phaseId).execute()
  }

  async putEntry(eventId: string, value: Entry): Promise<void> {
    const data = body(value, 'entryId', 'classId')
    await this.db
      .insertInto('live_entries')
      .values({ event_id: eventId, entry_id: value.entryId, class_id: value.classId, data })
      .onConflict((oc) => oc.columns(['event_id', 'entry_id']).doUpdateSet({ class_id: value.classId, data }))
      .execute()
  }

  async putAttempt(eventId: string, value: Attempt, bridgeHeld: LiveAttemptRecord['bridgeHeld'] = {}): Promise<void> {
    const row = { data: body(value, 'attemptId', 'phaseId', 'bib'), bridge_held: JSON.stringify(bridgeHeld) }
    await this.db
      .insertInto('live_attempts')
      .values({ event_id: eventId, phase_id: value.phaseId, bib: value.bib, ...row })
      .onConflict((oc) => oc.columns(['event_id', 'phase_id', 'bib']).doUpdateSet(row))
      .execute()
  }

  async deleteAttempt(eventId: string, phaseId: string, bib: string): Promise<void> {
    await this.db
      .deleteFrom('live_attempts')
      .where('event_id', '=', eventId)
      .where('phase_id', '=', phaseId)
      .where('bib', '=', bib)
      .execute()
  }

  async putOnCourse(eventId: string, value: OnCourseState): Promise<void> {
    const row = {
      attempt_ids: JSON.stringify(value.attemptIds),
      featured_by_upstream: value.featuredByUpstream,
      as_of: value.asOf,
    }
    await this.db
      .insertInto('live_oncourse')
      .values({ event_id: eventId, ...row })
      .onConflict((oc) => oc.column('event_id').doUpdateSet(row))
      .execute()
  }

  async putClassification(eventId: string, phaseId: string, value: ClassificationPut): Promise<void> {
    const row = { rows: JSON.stringify(value.rows), as_of: value.asOf }
    await this.db
      .insertInto('live_classification_rows')
      .values({ event_id: eventId, phase_id: phaseId, ...row })
      .onConflict((oc) => oc.columns(['event_id', 'phase_id']).doUpdateSet(row))
      .execute()
  }

  async deleteClassification(eventId: string, phaseId: string): Promise<void> {
    await this.db
      .deleteFrom('live_classification_rows')
      .where('event_id', '=', eventId)
      .where('phase_id', '=', phaseId)
      .execute()
  }

  async putStanding(eventId: string, value: PublicStanding): Promise<void> {
    const row = { class_id: value.classId, data: JSON.stringify(value) }
    await this.db
      .insertInto('live_standings')
      .values({ event_id: eventId, standing_key: value.standingKey, ...row })
      .onConflict((oc) => oc.columns(['event_id', 'standing_key']).doUpdateSet(row))
      .execute()
  }

  async deleteStanding(eventId: string, standingKey: string): Promise<void> {
    await this.db
      .deleteFrom('live_standings')
      .where('event_id', '=', eventId)
      .where('standing_key', '=', standingKey)
      .execute()
  }

  async recordPush(eventId: string, at: Timestamp): Promise<void> {
    await this.db.updateTable('live_events').set({ last_push_at: at }).where('event_id', '=', eventId).execute()
  }

  async setEventStatus(eventId: string, status: EventStatus, at: Timestamp): Promise<void> {
    await this.db
      .updateTable('live_events')
      .set({ status, status_changed_at: at })
      .where('event_id', '=', eventId)
      .where('status', '!=', status)
      .execute()
  }

  async setEventFields(eventId: string, fields: LiveEventFields): Promise<void> {
    const set = {
      ...(fields.name !== undefined ? { name: fields.name } : {}),
      ...(fields.details !== undefined ? { details: JSON.stringify(fields.details) } : {}),
      ...(fields.birthDatePublication !== undefined ? { birth_date_publication: fields.birthDatePublication } : {}),
    }
    if (Object.keys(set).length === 0) return
    await this.db.updateTable('live_events').set(set).where('event_id', '=', eventId).execute()
  }

  async setEventImage(eventId: string, contentType: string, data: Buffer): Promise<void> {
    await this.db
      .insertInto('live_event_images')
      .values({ event_id: eventId, data })
      .onConflict((oc) => oc.column('event_id').doUpdateSet({ data }))
      .execute()
    await this.db
      .updateTable('live_events')
      .set({ image_type: contentType, image_version: sql<number>`image_version + 1` })
      .where('event_id', '=', eventId)
      .execute()
  }

  async deleteEventImage(eventId: string): Promise<void> {
    await this.db.deleteFrom('live_event_images').where('event_id', '=', eventId).execute()
    await this.db.updateTable('live_events').set({ image_type: null }).where('event_id', '=', eventId).execute()
  }

  async renameOrganiser(organiserId: string, organiserName: string): Promise<void> {
    await this.db.updateTable('live_events').set({ organiser_name: organiserName }).where('organiser_id', '=', organiserId).execute()
  }

  nextSeq(): Promise<number> {
    return nextSeq(this.db)
  }
}

class Store extends Reader implements LiveStore {
  transaction<T>(fn: (tx: LiveStoreWriter) => Promise<T>): Promise<T> {
    return this.db.transaction().execute((trx) => fn(new Writer(trx)))
  }
}

/** The live tier's durable, per-tenant store (CONTRACTS §8.1; ARCHITECTURE §3). */
export function createLiveStore(db: Kysely<Database>): LiveStore {
  return new Store(db)
}
