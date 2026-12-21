/**
 * The language of the page: which of the five catalogues speaks, how it is chosen, and how the
 * choice is kept.
 */
import { cs } from './cs';
import { de } from './de';
import { en } from './en';
import { it } from './it';
import type { Catalogue } from './messages';
import { pl } from './pl';

/** In the order of the switcher's list. */
export const LANGUAGES = ['cs', 'en', 'de', 'pl', 'it'] as const;
export type Language = (typeof LANGUAGES)[number];

export const CATALOGUES: Record<Language, Catalogue> = { cs, en, de, pl, it };

/** The name of each language in itself: never translated, so a visitor can always find their own. */
export const LANGUAGE_NAMES: Record<Language, string> = { cs: 'Čeština', en: 'English', de: 'Deutsch', pl: 'Polski', it: 'Italiano' };

const STORAGE_KEY = 'c123-live-lang';

/** `cs`, `cs-CZ` and `sk` give Czech (a Slovak reader reads Czech more easily than English); `de-AT` German; anything else none. */
export function languageOf(tag: string | null | undefined): Language | null {
  const primary = (tag ?? '').toLowerCase().split(/[-_]/)[0];
  if (primary === 'sk') return 'cs';
  return (LANGUAGES as readonly string[]).includes(primary) ? (primary as Language) : null;
}

/**
 * The choice kept from the switcher wins; else the first of the browser's languages that the
 * site has; else English.
 */
export function chooseLanguage(stored: string | null, browser: readonly string[]): Language {
  const kept = languageOf(stored);
  if (kept) return kept;
  for (const tag of browser) {
    const found = languageOf(tag);
    if (found) return found;
  }
  return 'en';
}

export function initialLanguage(): Language {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage is not available: the choice is not kept
  }
  const browser = window.navigator.languages?.length ? window.navigator.languages : [window.navigator.language];
  return chooseLanguage(stored, browser);
}

export function keepLanguage(lang: Language): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // storage is not available: the choice is not kept
  }
}
