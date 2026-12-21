import type { cs, Message } from './cs';

/** The keys of the catalogue: the keys of the Czech one. */
export type MessageKey = keyof typeof cs;

/** A catalogue of a language: a text for every key. */
export type Catalogue = Record<MessageKey, Message>;

/** Named placeholders of a text; a number given as `count` chooses the plural form. */
export type Params = Readonly<Record<string, string | number>>;

export type Translate = (key: MessageKey, params?: Params) => string;

/** The language of the page and what it says: handed to the view functions, never read from a global. */
export type I18n = { lang: string; t: Translate };
