/**
 * The language of the page (proposal for #11): which of the three catalogues speaks, how it is
 * chosen, and how the choice is kept. The rules are the maintainer's to confirm.
 */
import { cs } from './cs';
import { de } from './de';
import { en } from './en';
import type { Catalogue } from './messages';

export const LANGUAGES = ['cs', 'en', 'de'] as const;
export type Language = (typeof LANGUAGES)[number];

export const CATALOGUES: Record<Language, Catalogue> = { cs, en, de };

/** The name of each language in itself: never translated, so a visitor can always find their own. */
export const LANGUAGE_NAMES: Record<Language, string> = { cs: 'Čeština', en: 'English', de: 'Deutsch' };

const STORAGE_KEY = 'c123-live-lang';

/** `cs`, `cs-CZ` and `sk` give Czech; `en-GB` English; `de-AT` German; anything else none. */
export function languageOf(tag: string | null | undefined): Language | null {
  const primary = (tag ?? '').toLowerCase().split(/[-_]/)[0];
  if (primary === 'cs' || primary === 'sk') return 'cs';
  if (primary === 'en') return 'en';
  if (primary === 'de') return 'de';
  return null;
}

/**
 * Order of precedence: `?lang=` (this branch only), the choice made with the switcher, the first of
 * the browser's languages that is Czech, Slovak, English or German, else English.
 */
export function chooseLanguage(search: string, stored: string | null, browser: readonly string[]): Language {
  const fromUrl = languageOf(new URLSearchParams(search).get('lang'));
  if (fromUrl) return fromUrl;
  const fromStore = languageOf(stored);
  if (fromStore) return fromStore;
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
  return chooseLanguage(window.location.search, stored, browser);
}

export function keepLanguage(lang: Language): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // storage is not available: the choice is not kept
  }
  // a `?lang=` of the address would win over the choice on the next load
  const url = new URL(window.location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.delete('lang');
    window.history.replaceState(null, '', url);
  }
}
