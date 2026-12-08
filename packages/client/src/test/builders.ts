/**
 * Builders for tier-3 tests: contract-shaped entities and synthetic fixtures
 * in the TEST-ARCHITECTURE §4 format (RULINGS R-27). Test support only.
 */
import type {
  Attempt,
  Class,
  Course,
  Event,
  LivePhase,
  Observed,
  PublicEntry,
  PublicStanding,
  PublicStreamMessage,
} from '@opencanoetiming/c123-contract';
import contractPackage from '@opencanoetiming/c123-contract/package.json';

export const CONTRACT_VERSION: string = contractPackage.version;
export const EVENT_ID = 'evt_test';
export const AT = '2026-09-19T09:00:00.000Z';

export function known<T>(value: T, observedAt: string = AT): Observed<T> {
  return { state: 'known', value, observedAt, source: 'bridge', confidence: 'authoritative', provisional: false };
}
export const notYet = { state: 'not-yet' } as const;
export const notApplicable = { state: 'unavailable', reason: 'not-applicable' } as const;

export function event(eventId: string = EVENT_ID): Event {
  return {
    eventId,
    organiserId: 'org_test',
    name: 'Test Event',
    details: known({ startDate: '2026-09-19', endDate: '2026-09-19' }),
  };
}

export function klass(classId = 'K1M'): Class {
  return {
    classId,
    eventId: EVENT_ID,
    code: classId,
    name: known(classId),
    discipline: 'slalom',
    ageCategories: known([]),
  };
}

export function phase(phaseId: string, overrides: Partial<LivePhase> = {}): LivePhase {
  return {
    phaseId,
    classId: 'K1M',
    kind: 'race',
    scoringKind: 'duration',
    pair: null,
    heats: false,
    stage: 'run',
    date: '2026-09-19',
    courseId: known('1'),
    scheduledStart: known(AT),
    programmeOrder: known(1),
    title: notYet,
    status: known('scheduled'),
    ...overrides,
  };
}

export function entry(entryId: string, overrides: Partial<PublicEntry> = {}): PublicEntry {
  return {
    entryId,
    classId: 'K1M',
    displayName: known(`Athlete ${entryId}`),
    members: known([{ givenName: 'A', familyName: entryId, birthYear: 2000, externalId: null }]),
    club: known('Club'),
    nation: known('CZE'),
    ageCategoryId: notApplicable,
    eventBib: notApplicable,
    isTeam: known(false),
    ...overrides,
  };
}

export function attempt(phaseId: string, bib: string, overrides: Partial<Attempt> = {}): Attempt {
  return {
    attemptId: `${phaseId}:${bib}`,
    phaseId,
    bib,
    entry: known({ entryId: `e${bib}` }),
    run: known(1),
    startOrder: known(Number(bib)),
    scheduledStart: known(AT),
    heat: notApplicable,
    startLane: notApplicable,
    status: known('not-started'),
    outcome: known({ kind: 'pending' }),
    gates: known([]),
    splits: notApplicable,
    faults: notApplicable,
    courseOrder: notYet,
    timeToBeat: notYet,
    placement: notYet,
    pairTotal: notApplicable,
    countingRun: notApplicable,
    underReview: known(false),
    qualified: notYet,
    ...overrides,
  };
}

export function course(courseId = '1', gateCount = 4): Course {
  const gates = Array.from({ length: gateCount }, (_, i) => ({ number: i + 1, kind: 'downstream' as const }));
  return {
    courseId,
    eventId: EVENT_ID,
    layout: known('S' + 'D'.repeat(gateCount) + 'F'),
    gates: known(gates),
    slots: notYet,
    sectorEndsAfterGate: known([]),
    splitsAfterGate: known([]),
    captions: notYet,
  };
}

export function standing(standingKey: string, phaseId: string, entryIds: string[]): PublicStanding {
  return {
    standingKey,
    classId: 'K1M',
    scope: { kind: 'phase', phaseId },
    ageCategoryId: null,
    asOf: AT,
    entries: entryIds.map((entryId, i) => ({
      entryId,
      bib: entryId.replace(/^e/, ''),
      rank: i + 1,
      order: i + 1,
      result: { kind: 'duration', runSeconds: 90 + i, penaltySeconds: 0, totalSeconds: 90 + i },
      behindSeconds: i,
      provisional: false,
      underReview: false,
    })),
  };
}

/** The §8.4 read bodies of one event, keyed by their paths, as a hydration step holds them. */
export type Reads = {
  eventId?: string;
  asOfSeq?: number;
  classes?: Class[];
  phases?: LivePhase[];
  courses?: Course[];
  entries?: PublicEntry[];
  attempts?: Attempt[];
  standings?: PublicStanding[];
  onCourse?: { attempts: Attempt[]; featuredByUpstream?: string | null; asOf?: string | null };
};

export function reads(r: Reads = {}): Record<string, unknown> {
  const asOfSeq = r.asOfSeq ?? 100;
  const base = `/public/events/${r.eventId ?? EVENT_ID}`;
  const classes = r.classes ?? [klass()];
  const phases = r.phases ?? [];
  const out: Record<string, unknown> = {
    [base]: { asOfSeq, event: event(r.eventId), status: 'live', receiving: true, imageUrl: null, classes, phases, courses: r.courses ?? [] },
  };
  for (const c of classes) {
    out[`${base}/classes/${c.classId}/entries`] = {
      asOfSeq,
      entries: (r.entries ?? []).filter((e) => e.classId === c.classId),
    };
    out[`${base}/classes/${c.classId}/standings`] = {
      asOfSeq,
      standings: (r.standings ?? []).filter((s) => s.classId === c.classId),
    };
  }
  const phaseIds = new Set([...phases.map((p) => p.phaseId), ...(r.attempts ?? []).map((a) => a.phaseId)]);
  for (const phaseId of phaseIds) {
    out[`${base}/phases/${phaseId}/attempts`] = {
      asOfSeq,
      attempts: (r.attempts ?? []).filter((a) => a.phaseId === phaseId),
    };
  }
  out[`${base}/oncourse`] = {
    asOfSeq,
    attempts: r.onCourse?.attempts ?? [],
    featuredByUpstream: r.onCourse?.featuredByUpstream ?? null,
    asOf: r.onCourse?.asOf ?? null,
  };
  return out;
}

type DeltaStep = PublicStreamMessage & { observedAt?: string };

/** A synthetic fixture: one hydration step, then one stream message per step, 1 s apart by default. */
export function fixture(
  hydration: Record<string, unknown>,
  messages: DeltaStep[] = [],
  header: Record<string, unknown> = {},
): Record<string, unknown> {
  const start = Date.parse(AT);
  const eventPath = Object.keys(hydration).find((p) => /^\/public\/events\/[^/]+$/.test(p))!;
  const first = hydration[eventPath] as { asOfSeq: number };
  return {
    fixtureId: 'test-fixture',
    source: { kind: 'synthetic', reason: 'tier-3 test of the client store' },
    domainLayerVersion: { contract: CONTRACT_VERSION, generator: 'hand-authored' },
    asOfSeq: 0,
    ...header,
    steps: [
      { kind: 'hydration', observedAt: AT, asOfSeq: first.asOfSeq, responses: hydration },
      ...messages.map((m, i) => ({ observedAt: new Date(start + (i + 1) * 1000).toISOString(), ...m })),
    ],
  };
}
