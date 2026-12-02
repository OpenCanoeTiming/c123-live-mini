/**
 * Event list mapping (the M5 seam): API events → what the list page renders.
 * Components stay presentational and take these values as they are.
 */

import type { BadgeVariant } from '@czechcanoe/rvp-design-system';
import type { PublicEventStatus } from '@c123-live-mini/shared';
import type { EventListItem } from '../services/api';

export interface EventGroups {
  running: EventListItem[];
  upcoming: EventListItem[];
  finished: EventListItem[];
}

export interface StatusSection {
  key: keyof EventGroups;
  title: string;
  isLive?: boolean;
}

/** Sections in display order; empty ones are not rendered. */
export const STATUS_SECTIONS: StatusSection[] = [
  { key: 'running', title: 'Probíhá živě', isLive: true },
  { key: 'upcoming', title: 'Nadcházející' },
  { key: 'finished', title: 'Skončené' },
];

/** Groups events by status, keeping the server order (start date descending) inside a group. */
export function groupEventsByStatus(events: EventListItem[]): EventGroups {
  const groups: EventGroups = { running: [], upcoming: [], finished: [] };
  for (const event of events) {
    switch (event.status) {
      case 'running':
        groups.running.push(event);
        break;
      case 'startlist':
        groups.upcoming.push(event);
        break;
      case 'finished':
      case 'official':
        groups.finished.push(event);
        break;
    }
  }
  return groups;
}

/** Czech pluralization for "závod" (race). */
export function raceCountLabel(count: number): string {
  if (count === 1) return '1 závod';
  if (count >= 2 && count <= 4) return `${count} závody`;
  return `${count} závodů`;
}

const SECTION_DESCRIPTIONS: Record<keyof EventGroups, (n: number) => string> = {
  running: (n) => `${raceCountLabel(n)} běží právě teď`,
  upcoming: (n) => `${raceCountLabel(n)} v nejbližší době`,
  finished: (n) => `${raceCountLabel(n)} už máme za sebou`,
};

/** The count line under a section heading, e.g. "2 závody v nejbližší době". */
export function sectionDescription(key: keyof EventGroups, count: number): string {
  return SECTION_DESCRIPTIONS[key](count);
}

/** Card state: a running event gets the live mark, the others a plain badge. */
export type EventCardState =
  | { live: true; label: string }
  | { live: false; label: string; variant: BadgeVariant };

export function eventCardState(status: PublicEventStatus): EventCardState {
  switch (status) {
    case 'running':
      return { live: true, label: 'probíhá' };
    case 'finished':
    case 'official':
      return { live: false, label: 'dokončeno', variant: 'info' };
    case 'startlist':
      return { live: false, label: 'startovní listina', variant: 'default' };
  }
}

const dateFormatter = new Intl.DateTimeFormat('cs-CZ', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const dayMonthFormatter = new Intl.DateTimeFormat('cs-CZ', {
  day: 'numeric',
  month: 'long',
});

/**
 * Format an event date or date range in Czech locale.
 *
 * - single day → "5. května 2026"
 * - range → "1. května – 3. května 2026"
 * - returns null when the start date is missing or unparseable
 */
export function formatEventDate(
  startDate: string | null,
  endDate: string | null
): string | null {
  if (!startDate) return null;
  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return null;

  if (!endDate || endDate === startDate) {
    return dateFormatter.format(start);
  }

  const end = new Date(endDate);
  if (Number.isNaN(end.getTime())) {
    return dateFormatter.format(start);
  }

  return `${dayMonthFormatter.format(start)} – ${dateFormatter.format(end)}`;
}
