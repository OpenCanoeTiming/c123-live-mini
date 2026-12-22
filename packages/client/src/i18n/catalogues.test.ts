import { describe, expect, it } from 'vitest';
import { cs, type Message } from './cs';
import { createI18n } from './createI18n';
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

  it.each(LANGUAGES)('%s has a form of its own for every category of every whole count, and no form its language never picks', (lang) => {
    const rules = new Intl.PluralRules(lang);
    const reached = new Set(Array.from({ length: 1001 }, (_, n) => rules.select(n)));
    const possible = rules.resolvedOptions().pluralCategories as string[];
    for (const key of keys) {
      const message = CATALOGUES[lang][key as keyof typeof cs];
      if (typeof message === 'string') continue;
      expect(message.other, key).toBeTruthy();
      // every category a whole count falls in has its own text, so none is borrowed from `other`
      expect([...reached].filter((form) => !(form in message)), key).toEqual([]);
      expect(Object.keys(message).filter((form) => !possible.includes(form)), key).toEqual([]);
    }
  });

  it('counts 1, 2 and 5 of the calendar in Czech and Polish take three different forms', () => {
    const count = (lang: (typeof LANGUAGES)[number], n: number) => createI18n(lang, CATALOGUES[lang]).t('calendar.races', { count: n });
    expect([1, 2, 5].map((n) => count('cs', n))).toEqual(['1 závod', '2 závody', '5 závodů']);
    expect([1, 2, 5].map((n) => count('pl', n))).toEqual(['1 zawody', '2 zawody', '5 zawodów']);
    expect([1, 2, 5].map((n) => count('en', n))).toEqual(['1 race', '2 races', '5 races']);
  });
});
