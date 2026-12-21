import { describe, expect, it } from 'vitest';
import { cs, type Message } from './cs';
import { CATALOGUES, LANGUAGES } from './language';

const texts = (m: Message): string[] => (typeof m === 'string' ? [m] : Object.values(m));
const placeholders = (m: Message): string[] =>
  [...new Set(texts(m).flatMap((t) => [...t.matchAll(/\{(\w+)\}/g)].map((x) => x[1])))].sort();

describe('the catalogues of the five languages', () => {
  const keys = Object.keys(cs).sort();

  it.each(LANGUAGES)('%s has every key of the Czech catalogue and no other', (lang) => {
    expect(Object.keys(CATALOGUES[lang]).sort()).toEqual(keys);
  });

  it.each(LANGUAGES)('%s fills every placeholder the Czech text has, and none more', (lang) => {
    const differing = keys.filter((k) => placeholders(CATALOGUES[lang][k as keyof typeof cs]).join() !== placeholders(cs[k as keyof typeof cs]).join());
    expect(differing).toEqual([]);
  });

  it.each(LANGUAGES)('%s writes no empty text', (lang) => {
    const empty = keys.filter((k) => texts(CATALOGUES[lang][k as keyof typeof cs]).some((t) => t.trim() === ''));
    expect(empty).toEqual([]);
  });

  it.each(LANGUAGES)('%s has plural forms its language uses, and the form every count falls back to', (lang) => {
    const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories as string[];
    for (const key of keys) {
      const message = CATALOGUES[lang][key as keyof typeof cs];
      if (typeof message === 'string') continue;
      expect(message.other, key).toBeTruthy();
      expect(Object.keys(message).filter((form) => !categories.includes(form)), key).toEqual([]);
    }
  });

  it('a count text of every language has a form for each count the language tells apart', () => {
    for (const lang of LANGUAGES) {
      const rules = new Intl.PluralRules(lang);
      const races = CATALOGUES[lang]['calendar.races'];
      expect(typeof races, lang).toBe('object');
      for (const n of [0, 1, 2, 5, 22, 25]) {
        const form = rules.select(n);
        expect((races as Record<string, string>)[form] ?? (races as { other: string }).other, `${lang} ${n}`).toContain('{count}');
      }
    }
  });
});
