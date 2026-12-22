/**
 * The names of weekdays and months, from `Intl` for the language: the one place dates are
 * spelt. The order and punctuation of a date are texts of the catalogue.
 */

/** A Sunday, and the days after it, in UTC: a day of a calendar date has no time zone. */
const SUNDAY = Date.UTC(2023, 0, 1);

function capital(text: string, lang: string): string {
  return text.charAt(0).toLocaleUpperCase(lang) + text.slice(1);
}

/** `Intl` formatters are dear to make and a page asks for the same few on every frame. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(lang: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${lang}|${JSON.stringify(options)}`;
  let held = formatters.get(key);
  if (!held) {
    held = new Intl.DateTimeFormat(lang, options);
    formatters.set(key, held);
  }
  return held;
}

/** The name of a weekday (0 = Sunday), capitalised: "Ne", "Sobota". */
export function weekdayName(lang: string, weekday: number, width: 'short' | 'long'): string {
  const name = formatter(lang, { weekday: width, timeZone: 'UTC' }).format(new Date(SUNDAY + weekday * 86_400_000));
  return capital(name, lang);
}

/** The name of a month (1 to 12) as it stands beside a day: "září" in Czech. */
export function monthName(lang: string, month: number): string {
  const parts = formatter(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(Date.UTC(2023, month - 1, 15));
  return parts.find((p) => p.type === 'month')?.value ?? String(month);
}
