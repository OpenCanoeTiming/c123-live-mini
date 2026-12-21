import { describe, expect, it } from 'vitest';
import { chooseLanguage, languageOf, LANGUAGES, LANGUAGE_NAMES } from './language';

describe('which language a visitor gets', () => {
  it('offers Czech, English, German, Polish and Italian, each named in itself', () => {
    expect(LANGUAGES).toEqual(['cs', 'en', 'de', 'pl', 'it']);
    expect(LANGUAGE_NAMES).toEqual({ cs: 'Čeština', en: 'English', de: 'Deutsch', pl: 'Polski', it: 'Italiano' });
  });

  it('takes the first of the language tags of the browser that the site has', () => {
    expect(chooseLanguage(null, ['fr-FR', 'pl-PL', 'de'])).toBe('pl');
    expect(chooseLanguage(null, ['it-CH', 'cs'])).toBe('it');
    expect(chooseLanguage(null, ['de-AT', 'en'])).toBe('de');
  });

  it('reads a Slovak browser as Czech', () => {
    expect(languageOf('sk')).toBe('cs');
    expect(languageOf('sk-SK')).toBe('cs');
    expect(chooseLanguage(null, ['sk', 'en'])).toBe('cs');
  });

  it('gives English when the browser asks for no language of the site, or for none', () => {
    expect(chooseLanguage(null, ['fr-FR', 'ja'])).toBe('en');
    expect(chooseLanguage(null, [])).toBe('en');
    expect(languageOf('fr')).toBeNull();
    expect(languageOf('')).toBeNull();
    expect(languageOf(null)).toBeNull();
  });

  it('lets the choice kept from the switcher win over the browser', () => {
    expect(chooseLanguage('it', ['cs', 'en'])).toBe('it');
    expect(chooseLanguage('en', ['cs'])).toBe('en');
  });

  it('ignores a kept value that is no language of the site', () => {
    expect(chooseLanguage('xx', ['de'])).toBe('de');
    expect(chooseLanguage('', ['pl'])).toBe('pl');
  });
});
