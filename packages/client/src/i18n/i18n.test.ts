/**
 * @vitest-environment node
 *
 * The message catalogue (#372): placeholders, the three Czech plural forms, and the
 * one date helper. The catalogue is data; `t` reads the plural form from `Intl.PluralRules`
 * of the language it was made for.
 */
import { describe, expect, it } from 'vitest';
import { cs, createI18n } from './index';
import { dateRangeLabel, longDayLabel, shortDayLabel } from '../view/labels';

const i18n = createI18n('cs', cs);

describe('t', () => {
  it('gives the three Czech plural forms of a count and fills its placeholder', () => {
    expect([0, 1, 2, 3, 4, 5, 11, 21, 100].map((count) => i18n.t('calendar.races', { count }))).toEqual([
      '0 závodů',
      '1 závod',
      '2 závody',
      '3 závody',
      '4 závody',
      '5 závodů',
      '11 závodů',
      '21 závodů',
      '100 závodů',
    ]);
  });

  it('chooses the plural form by the rules of the language of the catalogue', () => {
    const english = createI18n('en', cs);
    expect(english.t('calendar.races', { count: 2 })).toBe('2 závodů');
    expect(english.t('calendar.races', { count: 1 })).toBe('1 závod');
  });

  it('fills named placeholders, each wherever it stands, and leaves a text without one alone', () => {
    expect(i18n.t('startlist.shown', { shown: 3, total: 24 })).toBe('Zobrazeno 3 z 24');
    expect(i18n.t('results.progress.finished', { done: 8, total: 24 })).toBe('8 z 24 v cíli');
    expect(i18n.t('favourite.alert.start', { name: 'ALFA Adam' })).toBe('ALFA Adam startuje');
    expect(i18n.t('category.all')).toBe('Vše');
  });

  it('fills a count inside another text', () => {
    expect(i18n.t('calendar.live.describe', { races: i18n.t('calendar.races', { count: 2 }) })).toBe('2 závody běží právě teď');
  });
});

describe('dates', () => {
  it('writes the weekday and the day as today', () => {
    expect(shortDayLabel('2026-09-19', i18n)).toBe('So 19.9.');
    expect(shortDayLabel('2026-09-20', i18n)).toBe('Ne 20.9.');
    expect(longDayLabel('2026-09-19', i18n)).toBe('Sobota 19.9.');
    expect(['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18'].map((d) => shortDayLabel(d, i18n))).toEqual([
      'Po 14.9.',
      'Út 15.9.',
      'St 16.9.',
      'Čt 17.9.',
      'Pá 18.9.',
    ]);
    expect(['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18'].map((d) => longDayLabel(d, i18n))).toEqual([
      'Pondělí 14.9.',
      'Úterý 15.9.',
      'Středa 16.9.',
      'Čtvrtek 17.9.',
      'Pátek 18.9.',
    ]);
  });

  it('writes the months in the genitive, with the year once at the end', () => {
    expect(dateRangeLabel('2026-09-19', '2026-09-19', i18n)).toBe('19. září 2026');
    expect(dateRangeLabel('2026-09-19', null, i18n)).toBe('19. září 2026');
    expect(dateRangeLabel('2026-09-19', '2026-09-20', i18n)).toBe('19. září – 20. září 2026');
    expect(dateRangeLabel(null, '2026-09-20', i18n)).toBeNull();
    expect(
      Array.from({ length: 12 }, (_, m) => dateRangeLabel(`2026-${String(m + 1).padStart(2, '0')}-05`, null, i18n)),
    ).toEqual([
      '5. ledna 2026',
      '5. února 2026',
      '5. března 2026',
      '5. dubna 2026',
      '5. května 2026',
      '5. června 2026',
      '5. července 2026',
      '5. srpna 2026',
      '5. září 2026',
      '5. října 2026',
      '5. listopadu 2026',
      '5. prosince 2026',
    ]);
  });
});
