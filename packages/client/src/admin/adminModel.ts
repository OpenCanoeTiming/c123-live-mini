/**
 * The admin page's view-model: limits and checks made before anything leaves the page, and the
 * mapping between the master routes' shapes and the form's fields (CONTRACTS 8.1, 8.3).
 */
import type { AdminEvent, AdminEventCreate, AdminEventPatch, EventDetails, EventStatus } from '@opencanoetiming/c123-contract';

/** At most 512 KiB (CONTRACTS 8.3); the server checks it again. */
export const IMAGE_LIMIT = 524_288;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const STATES: readonly EventStatus[] = ['upcoming', 'live', 'finished', 'official'];
export const BIRTH_DATE_SETTINGS = ['none', 'year', 'full'] as const;
export type BirthDateSetting = (typeof BIRTH_DATE_SETTINGS)[number];

export type ImageProblem = 'unsupported-type' | 'empty' | 'too-large';

/** Why a picked file must not be sent, or `null`. */
export function checkImage(file: { type: string; size: number }): ImageProblem | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'unsupported-type';
  if (file.size === 0) return 'empty';
  return file.size > IMAGE_LIMIT ? 'too-large' : null;
}

export const imageProblemText: Record<ImageProblem, string> = {
  'unsupported-type': 'The image must be PNG, JPEG or WebP.',
  empty: 'The file is empty.',
  'too-large': 'The image must be at most 512 KiB.',
};

/** The fields of the event form: details as typed, empty = not given. */
export type EventForm = {
  organiserName: string;
  name: string;
  subtitle: string;
  venue: string;
  facility: string;
  startDate: string;
  endDate: string;
  birthDatePublication: BirthDateSetting;
};

export const emptyForm: EventForm = {
  organiserName: '',
  name: '',
  subtitle: '',
  venue: '',
  facility: '',
  startDate: '',
  endDate: '',
  birthDatePublication: 'year',
};

/** The form of an event as the list shows it; details not known yet read as empty. */
export function formOf(event: AdminEvent): EventForm {
  const d = event.details.state === 'known' ? event.details.value : undefined;
  return {
    organiserName: event.organiserName,
    name: event.name,
    subtitle: d?.subtitle ?? '',
    venue: d?.venue ?? '',
    facility: d?.facility ?? '',
    startDate: d?.startDate ?? '',
    endDate: d?.endDate ?? '',
    birthDatePublication: event.birthDatePublication,
  };
}

/** `details` is set whole (CONTRACTS 8.3): both dates, or none at all. */
function detailsOf(form: EventForm): EventDetails | undefined {
  if (!form.startDate || !form.endDate) return undefined;
  const details: EventDetails = { startDate: form.startDate, endDate: form.endDate };
  if (form.subtitle) details.subtitle = form.subtitle;
  if (form.venue) details.venue = form.venue;
  if (form.facility) details.facility = form.facility;
  return details;
}

/** An organiser of an existing event, as the list shows it. */
export type OrganiserChoice = { organiserId: string; name: string };

/** The organisers the list shows, once each, in the order of their first event. */
export function organisersOf(events: readonly AdminEvent[]): OrganiserChoice[] {
  const seen = new Map<string, OrganiserChoice>();
  for (const e of events) if (!seen.has(e.organiserId)) seen.set(e.organiserId, { organiserId: e.organiserId, name: e.organiserName });
  return [...seen.values()];
}

/**
 * With an existing organiser the event joins it by `organiserId`; its name goes along unchanged,
 * since the route takes one (CONTRACTS 8.1). Without one, the typed name makes a new organiser.
 */
export function createBody(form: EventForm, organiser?: OrganiserChoice): AdminEventCreate {
  const details = detailsOf(form);
  return {
    ...(organiser ? { organiserId: organiser.organiserId, organiserName: organiser.name } : { organiserName: form.organiserName.trim() }),
    name: form.name.trim(),
    ...(details ? { details } : {}),
    birthDatePublication: form.birthDatePublication,
  };
}

/**
 * The change of an event: its name and its details (the details only when both dates are there),
 * and the organiser's name and the birth-date setting only when they differ from what was served.
 */
export function patchBody(form: EventForm, served: EventForm): AdminEventPatch {
  const details = detailsOf(form);
  return {
    name: form.name.trim(),
    ...(details ? { details } : {}),
    ...(form.organiserName.trim() !== served.organiserName ? { organiserName: form.organiserName.trim() } : {}),
    ...(form.birthDatePublication !== served.birthDatePublication ? { birthDatePublication: form.birthDatePublication } : {}),
  };
}

/** Whether the create form may be sent: an organiser (existing or typed) and a name. */
export const canCreate = (form: EventForm, organiser?: OrganiserChoice): boolean =>
  (organiser !== undefined || form.organiserName.trim() !== '') && form.name.trim() !== '';

/** Typed details that would not be sent: they need both dates (CONTRACTS 8.3). */
export function detailsNeedDates(form: EventForm, served: EventForm): boolean {
  if (form.startDate && form.endDate) return false;
  return (['subtitle', 'venue', 'facility', 'startDate', 'endDate'] as const).some((f) => form[f] !== served[f]);
}

export const detailsNeedDatesText = 'Subtitle, venue and facility are saved only together with both dates; they are not saved yet.';
