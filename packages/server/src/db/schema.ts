import type { Generated, ColumnType, RawBuilder } from 'kysely';
import type { EventStatus } from '@opencanoetiming/c123-contract';

export interface EventsTable {
  id: Generated<number>;
  event_id: string;
  main_title: string;
  sub_title: string | null;
  location: string | null;
  facility: string | null;
  start_date: string | null;
  end_date: string | null;
  discipline: string | null;
  status: string;
  api_key: string | null;
  config: string | null;
  has_xml_data: number;
  image: Buffer | null;
  image_content_type: string | null;
  created_at: ColumnType<string, string | undefined, string | undefined>;
  status_changed_at: ColumnType<string, string | undefined, string | undefined>;
}

export interface ClassesTable {
  id: Generated<number>;
  event_id: number;
  class_id: string;
  name: string;
  long_title: string | null;
}

export interface CategoriesTable {
  id: Generated<number>;
  class_id: number;
  cat_id: string;
  name: string;
  first_year: number | null;
  last_year: number | null;
}

export interface ParticipantsTable {
  id: Generated<number>;
  event_id: number;
  participant_id: string;
  class_id: number | null;
  event_bib: number | null;
  /** Technology-transparent athlete identifier */
  athlete_id: string | null;
  family_name: string;
  given_name: string | null;
  noc: string | null;
  club: string | null;
  cat_id: string | null;
  is_team: number;
  member1: string | null;
  member2: string | null;
  member3: string | null;
}

export interface RacesTable {
  id: Generated<number>;
  event_id: number;
  race_id: string;
  class_id: number | null;
  /** Human-readable race type (e.g., best-run-1, qualification, final) */
  race_type: string | null;
  race_order: number | null;
  start_time: string | null;
  start_interval: string | null;
  course_nr: number | null;
  race_status: number;
}

export interface ResultsTable {
  id: Generated<number>;
  event_id: number;
  race_id: number;
  participant_id: number;
  start_order: number | null;
  bib: number | null;
  start_time: string | null;
  status: string | null;
  dt_start: string | null;
  dt_finish: string | null;
  time: number | null;
  gates: string | null;
  pen: number | null;
  total: number | null;
  rnk: number | null;
  rnk_order: number | null;
  cat_rnk: number | null;
  cat_rnk_order: number | null;
  total_behind: string | null;
  cat_total_behind: string | null;
  prev_time: number | null;
  prev_pen: number | null;
  prev_total: number | null;
  prev_rnk: number | null;
  total_total: number | null;
  better_run_nr: number | null;
  heat_nr: number | null;
  round_nr: number | null;
  qualified: string | null;
}

export interface CoursesTable {
  id: Generated<number>;
  event_id: number;
  course_nr: number;
  nr_gates: number | null;
  gate_config: string | null;
}

export interface IngestRecordsTable {
  id: Generated<number>;
  event_id: number;
  source_type: 'xml' | 'json_oncourse' | 'json_results' | 'config';
  status: 'success' | 'error';
  error_message: string | null;
  payload_size: number;
  items_processed: number;
  created_at: ColumnType<string, string | undefined, string | undefined>;
}

export interface Database {
  events: EventsTable;
  classes: ClassesTable;
  categories: CategoriesTable;
  participants: ParticipantsTable;
  races: RacesTable;
  results: ResultsTable;
  courses: CoursesTable;
  ingest_records: IngestRecordsTable;
  live_events: LiveEventsTable;
  live_event_images: LiveEventImagesTable;
  live_keys: LiveKeysTable;
  live_classes: LiveClassesTable;
  live_courses: LiveCoursesTable;
  live_phases: LivePhasesTable;
  live_entries: LiveEntriesTable;
  live_attempts: LiveAttemptsTable;
  live_oncourse: LiveOnCourseTable;
  live_classification_rows: LiveClassificationRowsTable;
  live_standings: LiveStandingsTable;
  live_seq: LiveSeqTable;
}

// Live tier (CONTRACTS §8). JSON columns hold serialised contract values.

type DefaultedText = ColumnType<string, string | undefined, string>;

export interface LiveEventsTable {
  event_id: string;
  organiser_id: string;
  organiser_name: string;
  name: string;
  /** JSON Observed<EventDetails>, not-yet by default */
  details: DefaultedText;
  birth_date_publication: ColumnType<'none' | 'year' | 'full', 'none' | 'year' | 'full' | undefined>;
  created_at: DefaultedText;
  /** ISO time of the last accepted push, null before the first */
  last_push_at: ColumnType<string | null, string | null | undefined, string | null>;
  /** CONTRACTS §8.3: the event's state, `upcoming` by default */
  status: ColumnType<EventStatus, EventStatus | undefined, EventStatus>;
  /** ISO time the state last changed; null before the first change (then `created_at`) */
  status_changed_at: ColumnType<string | null, string | null | undefined, string | null>;
  /** CONTRACTS §8.3: the image's media type, null without an image */
  image_type: ColumnType<string | null, string | null | undefined, string | null>;
  /** Counts the uploads; never falls, so `imageUrl`'s version is new on every upload */
  image_version: ColumnType<number, number | undefined, number | RawBuilder<number>>;
}

export interface LiveEventImagesTable {
  event_id: string;
  data: Buffer;
}

export interface LiveKeysTable {
  /** sha256 of the key, hex; the key itself is never stored */
  key_hash: string;
  /** CONTRACTS §8.1: the key's opaque name in the master routes */
  key_id: string;
  event_id: string;
  revoked_at: string | null;
  created_at: DefaultedText;
}

export interface LiveClassesTable {
  event_id: string;
  class_id: string;
  data: string;
}

export interface LiveCoursesTable {
  event_id: string;
  course_id: string;
  data: string;
  /** JSON Observed values, not-yet by default */
  layout: DefaultedText;
  slots: DefaultedText;
  captions: DefaultedText;
}

export interface LivePhasesTable {
  event_id: string;
  phase_id: string;
  class_id: string;
  data: string;
}

export interface LiveEntriesTable {
  event_id: string;
  entry_id: string;
  class_id: string;
  data: string;
}

export interface LiveAttemptsTable {
  event_id: string;
  phase_id: string;
  bib: string;
  data: string;
  /** JSON: per field, the bridge envelope an organiser correction is held against */
  bridge_held: DefaultedText;
}

export interface LiveOnCourseTable {
  event_id: string;
  /** JSON string[] in course order */
  attempt_ids: string;
  featured_by_upstream: string | null;
  as_of: string;
}

export interface LiveClassificationRowsTable {
  event_id: string;
  phase_id: string;
  /** JSON ClassificationRow[] */
  rows: string;
  as_of: string;
}

export interface LiveStandingsTable {
  event_id: string;
  standing_key: string;
  class_id: string;
  /** JSON PublicStanding, the last published form */
  data: string;
}

export interface LiveSeqTable {
  id: number;
  value: number;
}
