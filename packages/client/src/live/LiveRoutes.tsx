import { useEffect, useMemo, useState } from 'react';
import { Route, Switch } from 'wouter';
import { useClock } from '@czechcanoe/rvp-design-system';
import { createEventStore } from '../store/eventStore';
import { createFixtureTransport, fixtureCalendar } from '../fixture/fixtureTransport';
import { LiveEventList } from './LiveEventList';
import { LiveEventDetail } from './LiveEventDetail';
import { loadFixture } from './fixtureMode';

/**
 * The routes of the new path in fixture mode: the named fixture plays through
 * `FixtureSource` on the Clock; the calendar holds its event. The address
 * keeps today's form (`#/events/<id>`, `/race/<id>`).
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
    return { store, transport: createFixtureTransport(raws, { clock, store }), events: fixtureCalendar(raws) };
  }, [raws, clock]);

  const load = useMemo(() => {
    const events = live?.events ?? [];
    return () => Promise.resolve({ kind: 'ok' as const, body: events });
  }, [live]);

  if (!live) return null;
  return (
    <Switch>
      <Route path="/">
        <LiveEventList load={load} />
      </Route>
      <Route path="/events/:eventId/race/:raceId">
        {(p) => <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={live.store} transport={live.transport} />}
      </Route>
      <Route path="/events/:eventId">
        {(p) => <LiveEventDetail eventId={p.eventId} store={live.store} transport={live.transport} />}
      </Route>
    </Switch>
  );
}
