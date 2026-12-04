/**
 * A fixture in the TEST-ARCHITECTURE §4 format, as this client accepts it:
 * synthetic only, until the admission machinery exists (RULINGS R-27).
 * The contract package ships no schema for the whole file, so the header and
 * the steps are checked here.
 */
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import contractPackage from '@opencanoetiming/c123-contract/package.json';
import type { HydrationBodies } from '../store/eventStore';

/** The `version` of the pinned contract package: a fixture must state exactly this. */
export const PINNED_CONTRACT_VERSION: string = contractPackage.version;

export type HydrationStep = {
  kind: 'hydration';
  observedAt: string;
  asOfSeq: number;
  responses: Record<string, unknown>;
};
export type DeltaStep = { observedAt: string; message: PublicStreamMessage };

export type Fixture = {
  fixtureId: string;
  /** The event of the hydration's event read: the tag of the hydration and of every step. */
  eventId: string;
  reason: string;
  hydrationStep: HydrationStep;
  hydration: HydrationBodies;
  steps: DeltaStep[];
};

export class FixtureError extends Error {}

/** As the wire delivers a body or a message: serialised, then parsed. */
export function overTheWire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Required payload keys per stream message type (CONTRACTS §8.4). */
const PAYLOAD: Record<PublicStreamMessage['type'], string[]> = {
  'attempt.updated': ['seq', 'attemptId', 'fields'],
  'attempt.deleted': ['seq', 'attemptId'],
  'phase.updated': ['seq', 'phaseId', 'fields'],
  'phase.deleted': ['seq', 'phaseId'],
  'entry.updated': ['seq', 'entryId', 'fields'],
  'class.updated': ['seq', 'classId', 'fields'],
  'course.updated': ['seq', 'course'],
  'standing.updated': ['seq', 'standing'],
  'oncourse.updated': ['seq', 'attemptIds', 'featuredByUpstream', 'asOf'],
  'scope.replaced': ['seq', 'scope', 'attempts', 'standings'],
  heartbeat: ['asOfSeq', 'serverTime'],
};

function fail(message: string): never {
  throw new FixtureError(message);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function time(v: unknown, where: string): number {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) fail(`${where}: observedAt is not a timestamp`);
  return t;
}

/** Sorts the hydration step's §8.4 read bodies by their paths; every body is at the step's `asOfSeq`. */
function bodies(responses: Record<string, unknown>, asOfSeq: number): HydrationBodies {
  const out: Partial<HydrationBodies> = { entries: [], standings: [], attempts: [], onCourse: null };
  for (const [path, body] of Object.entries(responses)) {
    if (!isObject(body) || typeof body.asOfSeq !== 'number') fail(`hydration: ${path} has no asOfSeq`);
    if (body.asOfSeq !== asOfSeq)
      fail(`hydration: ${path} is at asOfSeq ${body.asOfSeq}, the step at ${asOfSeq}; the bodies are read at one asOfSeq`);
    if (/^\/public\/events\/[^/]+$/.test(path)) out.event = body as unknown as HydrationBodies['event'];
    else if (/^\/public\/events\/[^/]+\/classes\/[^/]+\/entries$/.test(path))
      out.entries!.push(body as unknown as HydrationBodies['entries'][number]);
    else if (/^\/public\/events\/[^/]+\/classes\/[^/]+\/standings$/.test(path))
      out.standings!.push(body as unknown as HydrationBodies['standings'][number]);
    else if (/^\/public\/events\/[^/]+\/phases\/[^/]+\/attempts$/.test(path))
      out.attempts!.push(body as unknown as HydrationBodies['attempts'][number]);
    else if (/^\/public\/events\/[^/]+\/oncourse$/.test(path))
      out.onCourse = body as unknown as HydrationBodies['onCourse'];
    else fail(`hydration: ${path} is not a public read`);
  }
  if (!out.event) fail('hydration: the event read /public/events/{eventId} is missing');
  return out as HydrationBodies;
}

/** Validates a fixture; throws a `FixtureError` naming what is wrong. */
export function parseFixture(raw: unknown): Fixture {
  if (!isObject(raw) || typeof raw.fixtureId !== 'string') fail('not a fixture: no fixtureId');
  const source = raw.source;
  if (!isObject(source) || source.kind !== 'synthetic')
    fail('only a synthetic fixture is accepted (RULINGS R-27); a recording is refused');
  if (typeof source.reason !== 'string' || source.reason.trim() === '')
    fail('a synthetic fixture needs a reason');
  const version = isObject(raw.domainLayerVersion) ? raw.domainLayerVersion.contract : undefined;
  if (version !== PINNED_CONTRACT_VERSION)
    fail(`domainLayerVersion.contract ${String(version)} differs from the pinned contract package ${PINNED_CONTRACT_VERSION}`);

  const steps = raw.steps;
  if (!Array.isArray(steps) || steps.length === 0) fail('a fixture needs steps');
  const [first, ...rest] = steps as unknown[];
  if (!isObject(first) || first.kind !== 'hydration' || !isObject(first.responses))
    fail('the first step must be kind "hydration" with responses');
  time(first.observedAt, 'step 0');
  if (typeof first.asOfSeq !== 'number') fail('the hydration step needs an asOfSeq');
  const hydration = bodies(first.responses, first.asOfSeq);

  const deltas = rest.map((step, i): DeltaStep => {
    const where = `step ${i + 1}`;
    if (!isObject(step)) fail(`${where}: not an object`);
    time(step.observedAt, where);
    const type = step.type as PublicStreamMessage['type'];
    const keys = PAYLOAD[type];
    if (!keys) fail(`${where}: ${String(step.type)} is not a public stream message`);
    for (const key of keys) if (!(key in step)) fail(`${where}: ${type} needs ${key}`);
    const { observedAt: _observedAt, ...message } = step;
    if (type !== 'heartbeat' && typeof message.seq !== 'number') fail(`${where}: seq is not a number`);
    return { observedAt: step.observedAt as string, message: message as unknown as PublicStreamMessage };
  });

  return {
    fixtureId: raw.fixtureId,
    eventId: hydration.event.event.eventId,
    reason: source.reason,
    hydrationStep: first as unknown as HydrationStep,
    hydration,
    steps: deltas,
  };
}
