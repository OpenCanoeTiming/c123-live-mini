import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import type { ReadResult } from '../transport/api';
import { EventListView } from '../shell/EventListView';
import { useI18n } from '../i18n';
import { selectCalendar } from '../view/calendar';
import { useCalendarRefresh } from './useCalendarRefresh';

type LiveEventListProps = {
  /** Reads the calendar: every page of `GET /public/events` (transport/api `listEvents`), or a fixture's. */
  load: () => Promise<ReadResult<PublicEventSummary[]>>;
};

/**
 * The calendar on the new path: the read mapped to the shell
 * (shell/EventListView), re-read on the Clock while mounted; a failed re-read
 * keeps the list on screen.
 */
export function LiveEventList({ load }: LiveEventListProps) {
  const i18n = useI18n();
  const [result, setResult] = useState<ReadResult<PublicEventSummary[]> | null>(null);
  const loadRef = useRef(load);
  const mounted = useRef(true);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const read = useCallback(() => {
    setResult(null);
    const failed: ReadResult<PublicEventSummary[]> = { kind: 'network' };
    loadRef.current().then(
      (r) => {
        if (mounted.current) setResult(r);
      },
      () => {
        if (mounted.current) setResult(failed);
      },
    );
  }, []);

  useCalendarRefresh(
    useCallback(
      () =>
        loadRef.current().then((r) => {
          if (mounted.current && r.kind === 'ok') setResult(r);
          return r; // the refresh timer reads a `429` and its `Retry-After` from it
        }),
      [],
    ),
  );

  useEffect(() => {
    mounted.current = true;
    read();
    return () => {
      mounted.current = false;
    };
  }, [read]);

  return <EventListView view={selectCalendar(result, i18n)} onRetry={read} />;
}
