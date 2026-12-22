import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Route, Switch } from 'wouter';
import { useClock } from '@czechcanoe/rvp-design-system';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { createEventStore, type EventStore } from '../store/eventStore';
import { createTransport, type Transport } from '../transport/handshake';
import { createPublicApi, type FetchLike, type ReadResult } from '../transport/api';
import { browserStream } from '../transport/stream';
import { createFixtureTransport, fixtureCalendar } from '../fixture/fixtureTransport';
import { LiveEventList } from './LiveEventList';
import { LiveEventDetail } from './LiveEventDetail';
import { loadFixture } from './fixtureMode';
import { useCalendarRefresh } from './useCalendarRefresh';
import type { CalendarEntry } from '../view/selectEventView';

type Calendar = () => Promise<ReadResult<PublicEventSummary[]>>;

/**
 * The routes of the site: the calendar, and the event page on one store and
 * one transport. The address keeps today's form (`#/events/<id>`,
 * `/race/<id>`). Both event routes render the same element type at the same
 * place, so a round change keeps the transport and the store.
 *
 * The header's badge and the on-course panel take the `status` and
 * `receiving` of the event's calendar entry: from the calendar the spectator
 * came from, or from one calendar read when the event page is opened
 * directly; both re-read it on the Clock while mounted (`CALENDAR_REFRESH_MS`).
 */
function SiteRoutes({ store, transport, calendar }: { store: EventStore; transport: Transport; calendar: Calendar }) {
  const [events, setEvents] = useState<PublicEventSummary[] | null>(null);
  const requested = useRef(false);

  const load = useCallback<Calendar>(
    () =>
      calendar().then((result) => {
        if (result.kind === 'ok') setEvents(result.body);
        return result;
      }),
    [calendar],
  );

  const readOnce = useCallback(() => {
    if (requested.current) return;
    requested.current = true;
    load().catch(() => {
      requested.current = false;
    });
  }, [load]);

  // A failed re-read keeps the last calendar; the refresh timer reads a `429` from the result.
  const refresh = useCallback(() => load(), [load]);

  const entryOf = (eventId: string) => events?.find((e) => e.eventId === eventId) ?? null;

  return (
    <Switch>
      <Route path="/">
        <LiveEventList
          load={() => {
            requested.current = true;
            return load();
          }}
        />
      </Route>
      <Route path="/events/:eventId/race/:raceId">
        {(p) => (
          <EventRoute
            eventId={p.eventId}
            raceId={p.raceId}
            store={store}
            transport={transport}
            calendarEntry={entryOf(p.eventId)}
            readCalendar={events === null ? readOnce : null}
            refreshCalendar={refresh}
          />
        )}
      </Route>
      <Route path="/events/:eventId">
        {(p) => (
          <EventRoute
            eventId={p.eventId}
            store={store}
            transport={transport}
            calendarEntry={entryOf(p.eventId)}
            readCalendar={events === null ? readOnce : null}
            refreshCalendar={refresh}
          />
        )}
      </Route>
    </Switch>
  );
}

type EventRouteProps = {
  eventId: string;
  raceId?: string;
  store: EventStore;
  transport: Transport;
  calendarEntry: CalendarEntry | null;
  /** Reads the calendar when it is not known yet; `null` = it is. */
  readCalendar: (() => void) | null;
  /** Re-reads the calendar, on the Clock while the page is mounted. */
  refreshCalendar: () => Promise<ReadResult<unknown>>;
};

function EventRoute({ readCalendar, refreshCalendar, ...props }: EventRouteProps) {
  useEffect(() => {
    readCalendar?.();
  }, [readCalendar]);
  useCalendarRefresh(refreshCalendar);
  return <LiveEventDetail {...props} />;
}

/** The browser's `fetch`, looked up at each call. */
const browserFetch: FetchLike = (url, init) => fetch(url, init);

/** The site on the public reads and the stream of CONTRACTS §8.4, same origin. */
export function NetworkRoutes() {
  const clock = useClock();
  const live = useMemo(() => {
    const store = createEventStore();
    const transport = createTransport({ fetch: browserFetch, openStream: browserStream, clock, store });
    const api = createPublicApi({ fetch: browserFetch, clock });
    return { store, transport, calendar: () => api.listEvents() };
  }, [clock]);
  return <SiteRoutes store={live.store} transport={live.transport} calendar={live.calendar} />;
}

/**
 * Fixture mode (`?source=fixture&fixture=<name>`): the named fixture plays
 * through `FixtureSource` on the Clock; the calendar holds its event.
 */
export function LiveRoutes({ fixture }: { fixture: string }) {
  const clock = useClock();
  const [raws, setRaws] = useState<unknown[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadFixture(fixture).then((raw) => {
      if (!cancelled) setRaws(raw === null ? [] : [raw]);
    });
    return () => {
      cancelled = true;
    };
  }, [fixture]);

  const live = useMemo(() => {
    if (raws === null) return null;
    const store = createEventStore();
    const events = fixtureCalendar(raws);
    return {
      store,
      transport: createFixtureTransport(raws, { clock, store }),
      calendar: () => Promise.resolve({ kind: 'ok' as const, body: events }),
    };
  }, [raws, clock]);

  if (!live) return null;
  return <SiteRoutes store={live.store} transport={live.transport} calendar={live.calendar} />;
}
