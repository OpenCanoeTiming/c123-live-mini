import { describe, expect, it } from 'vitest';
import { DEFAULT_LABELS } from '@czechcanoe/rvp-design-system';
import { cs } from './cs';
import { createI18n } from './createI18n';
import { CATALOGUES, LANGUAGES } from './language';
import { DESIGN_SYSTEM_GROUPS, designSystemLabels } from './designSystemLabels';
import type { Catalogue } from './messages';

const bracketed = Object.fromEntries(Object.keys(cs).map((key) => [key, `[${key}]`])) as Catalogue;
const labelsOf = (lang: (typeof LANGUAGES)[number]) => designSystemLabels(createI18n(lang, CATALOGUES[lang]));

/** The texts of a label value, functions answered for a few arguments. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (typeof value === 'function') {
    const person = { name: 'Xyz', gate: 3, penalty: 2, upstream: true };
    const calls: unknown[][] = [[0], [1], [2], [5], [90], [7200], [person], [{ ...person, penalty: null, gate: undefined, upstream: false }], [3, 7], [2, 'Xyz']];
    return calls.flatMap((args) => {
      try {
        const r = (value as (...a: unknown[]) => unknown)(...args);
        return typeof r === 'string' ? [r] : [];
      } catch {
        return [];
      }
    });
  }
  if (value && typeof value === 'object') return Object.values(value).flatMap(textsOf);
  return [];
}

describe('the labels the client gives the design system', () => {
  it('cover the groups of the components the client renders, every key of each', () => {
    const labels = designSystemLabels(createI18n('cs', cs)) as Record<string, Record<string, unknown>>;
    expect(Object.keys(labels).sort()).toEqual([...DESIGN_SYSTEM_GROUPS].sort());
    const defaults = DEFAULT_LABELS as unknown as Record<string, Record<string, unknown>>;
    for (const group of DESIGN_SYSTEM_GROUPS) {
      expect(Object.keys(labels[group]!).sort(), group).toEqual(Object.keys(defaults[group]!).sort());
    }
  });

  it('write every text from the catalogue, none of the design system defaults', () => {
    const labels = designSystemLabels(createI18n('cs', bracketed));
    const outside = textsOf(labels).filter((t) => !/\[[\w.-]+\]/.test(t));
    expect(outside).toEqual([]);
  });

  it('say in Czech what the design system says by default, where its default is Czech', () => {
    const czech = labelsOf('cs') as unknown as Record<string, unknown>;
    const defaults = DEFAULT_LABELS as unknown as Record<string, unknown>;
    // these four groups are English by default in the design system; the Czech site says them in Czech
    const englishByDefault = ['table', 'input', 'avatar', 'wizard'];
    for (const group of DESIGN_SYSTEM_GROUPS.filter((g) => !englishByDefault.includes(g))) {
      expect(textsOf(czech[group]), group).toEqual(textsOf(defaults[group]));
    }
  });

  it('count seconds, results and the start columns by the rules of each language', () => {
    expect(labelsOf('en').dataAge.age(5)).toBe('5 s ago');
    expect(labelsOf('en').dataAge.age(0)).toBe('just now');
    expect(labelsOf('cs').dataAge.age(120)).toBe('před 2 min');
    expect(labelsOf('de').dataAge.age(7200)).toBe('vor 2 h');
    expect([1, 2, 5].map(labelsOf('cs').searchInput.results)).toEqual(['1 výsledek', '2 výsledky', '5 výsledků']);
    expect([1, 2, 5].map(labelsOf('pl').searchInput.results)).toEqual(['1 wynik', '2 wyniki', '5 wyników']);
    expect([1, 2].map(labelsOf('en').searchInput.results)).toEqual(['1 result', '2 results']);
    expect(labelsOf('cs').startlistTable.start(2)).toBe('Start 1. / 2.');
    expect(labelsOf('cs').startlistTable.start(1)).toBe('Start');
  });

  it('describe a gate with its penalty, upstream or not judged, in the language of the page', () => {
    const describe = (lang: (typeof LANGUAGES)[number], p: { gate?: number; penalty: number | null; upstream?: boolean }) => labelsOf(lang).penaltyChip.describe(p as never);
    expect(describe('cs', { gate: 3, penalty: 2, upstream: true })).toBe('Branka 3: 2 s, proti proudu');
    expect(describe('en', { gate: 3, penalty: 2, upstream: true })).toBe('Gate 3: 2 s, upstream');
    expect(describe('de', { gate: 3, penalty: null })).toBe('Tor 3: nicht bewertet');
    expect(describe('en', { penalty: 50 })).toBe('Penalty: 50 s');
    expect(describe('pl', { gate: 3, penalty: 2, upstream: true })).toBe('Bramka 3: 2 s, pod prąd');
    expect(describe('it', { gate: 3, penalty: 2, upstream: true })).toBe('Porta 3: 2 s, in risalita');
    expect(describe('de', { gate: 3, penalty: 2, upstream: true })).toBe('Tor 3: 2 s, Aufwärtstor');
    expect(describe('pl', { gate: 4, penalty: null })).toBe('Bramka 4: nieoceniono');
    expect(describe('it', { gate: 4, penalty: null })).toBe('Porta 4: non giudicato');
  });
});
