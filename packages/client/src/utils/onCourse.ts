import type { PublicOnCourseEntry } from '@c123-live-mini/shared';

/** Entries that have actually started (#139); the on-course panel lists only these. */
export function startedOnCourse(oncourse: PublicOnCourseEntry[]): PublicOnCourseEntry[] {
  return oncourse.filter((e) => e.dtStart != null && e.dtStart !== '');
}
