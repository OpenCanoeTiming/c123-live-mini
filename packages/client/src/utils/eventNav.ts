/**
 * Navigation band mapping (the M5 seam): days, classes and rounds → the items
 * of the DS SegmentedControl and Tabs, and which of them the band shows.
 */
import type { SegmentedControlItem, TabItem } from '@czechcanoe/rvp-design-system';
import type { RaceInfo } from '../services/api';
import type { ClassGroup, DayInfo } from './groupRaces';
import type { DataView } from './dataView';
import { getRaceTypeLabel, isBestRunRace } from './raceTypeLabels';

export function dayItems(days: DayInfo[]): SegmentedControlItem[] {
  return days.map((d) => ({ value: d.date, label: d.label }));
}

/** Class tabs in schedule order, labelled by class name (fallback: the class id). */
export function classTabItems(groups: ClassGroup[], classNames: Record<string, string>): TabItem[] {
  return groups.map((g) => ({ id: g.classId, label: classNames[g.classId] ?? g.classId }));
}

/** Round segments of a class; a merged BR2 (both runs) reads "Závod". */
export function roundItems(displayRaces: RaceInfo[], hasMergedBR: boolean): SegmentedControlItem[] {
  return displayRaces.map((r) => ({
    value: r.raceId,
    label: getRaceTypeLabel(r.raceType, hasMergedBR && isBestRunRace(r.raceType)),
  }));
}

/**
 * Many or long class names get a row of their own on desktop instead of sitting
 * between the day switch and the view switch (below 1024 px they always do).
 */
export function isClassTabsStandalone(groups: ClassGroup[], classNames: Record<string, string>): boolean {
  if (groups.length > 3) return true;
  const total = groups.reduce((sum, g) => sum + (classNames[g.classId] ?? g.classId).length, 0);
  return total > 12;
}

/** The classes racing on the selected day (all of them without a day). */
export function classGroupsForDay(groups: ClassGroup[], days: DayInfo[], selectedDay: string | null): ClassGroup[] {
  if (!selectedDay) return groups;
  const day = days.find((d) => d.date === selectedDay);
  if (!day) return groups;
  return groups.filter((g) => g.races.some((r) => day.raceIds.has(r.raceId)));
}

export interface NavVisibility {
  days: boolean;
  classes: boolean;
  rounds: boolean;
}

/**
 * What the band shows. Days in every view of a multi-day event; classes only in
 * the per-race views (results, start list), not in the event-wide on-course and
 * programme views; rounds only with the results.
 */
export function navVisibility(
  view: DataView,
  counts: { days: number; classes: number; rounds: number }
): NavVisibility {
  const perRace = view === 'results' || view === 'startlist';
  return {
    days: counts.days > 1,
    classes: perRace && counts.classes > 1,
    rounds: view === 'results' && counts.rounds > 1,
  };
}
