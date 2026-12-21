import type { Catalogue, I18n, Params } from './messages';
import type { Message } from './cs';

function fill(text: string, params: Params | undefined): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

function pick(message: Message, rules: Intl.PluralRules, params: Params | undefined): string {
  if (typeof message === 'string') return message;
  const count = params?.count;
  const form = typeof count === 'number' ? rules.select(count) : 'other';
  return message[form] ?? message.other;
}

/** The translator of one language over its catalogue; plural forms by the rules of that language. */
export function createI18n(lang: string, catalogue: Catalogue): I18n {
  const rules = new Intl.PluralRules(lang);
  return { lang, t: (key, params) => fill(pick(catalogue[key], rules, params), params) };
}
