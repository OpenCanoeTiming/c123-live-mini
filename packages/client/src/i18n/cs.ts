/**
 * The Czech message catalogue of the public site (#372): every text it shows, by key. The type of the
 * object is the list of keys. A text with a count has its plural forms (`Intl.PluralRules`
 * picks one by the count); `{name}` is a named placeholder. Texts of the data (names, clubs,
 * race names) are not here.
 */

/** A text, or its plural forms by `Intl.PluralRules` category; `other` is the one every count has. */
export type Message = string | { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };

export const cs = {
  // The site
  'brand.appName': 'ČSK Live',
  'brand.subtitle': 'Živé výsledky kanoistického slalomu',
  'brand.homeLinkLabel': 'Zpět na kanoe.cz',
  'app.footer': 'Powered by c123-live-mini v{version}',
  'lang.switch': 'Jazyk',
  'app.documentTitle': '{event} — {app}',

  // Dates
  'date.shortDay': '{weekday} {day}.{month}.',
  'date.dayMonth': '{day}. {month}',
  'date.dayMonthYear': '{day}. {month} {year}',
  'date.range': '{start} – {end}',

  // Rounds and runs
  'stage.run': 'Jízda',
  'stage.time-trial': 'Časovka',
  'stage.heats': 'Rozjížďky',
  'stage.quarter-final': 'Čtvrtfinále',
  'stage.semi-final': 'Semifinále',
  'stage.final': 'Finále',
  'stage.super-final': 'Superfinále',
  'stage.classification': 'Celkové pořadí',
  'round.best': 'Závod',
  'round.sum': 'Součet jízd',
  'run.first': '1. jízda',
  'run.second': '2. jízda',
  'run.afterFirst': 'po 1. jízdě',
  'run.afterSecond': 'po 2. jízdě',

  // Phase and attempt status
  'status.paused': 'Přerušeno',
  'status.revised': 'Revidováno',
  'status.protested': 'Protest',
  'status.postponed': 'Odloženo',
  'status.cancelled': 'Zrušeno',
  'status.other': 'Jiný stav',
  'eventStatus.finished': 'Dokončeno',
  'eventStatus.official': 'Oficiální výsledky',
  'eventStatus.startlist': 'Startovní listina',

  // Calendar
  'calendar.races': { one: '{count} závod', few: '{count} závody', other: '{count} závodů' },
  'calendar.live.title': 'Probíhá živě',
  'calendar.live.describe': '{races} běží právě teď',
  'calendar.upcoming.title': 'Nadcházející',
  'calendar.upcoming.describe': '{races} v nejbližší době',
  'calendar.finished.title': 'Skončené',
  'calendar.finished.describe': '{races} už máme za sebou',
  'calendar.state.live': 'probíhá',
  'calendar.state.upcoming': 'nadcházející',
  'calendar.state.finished': 'dokončeno',
  'calendar.error.network': 'Chyba připojení',
  'calendar.error.server': 'Chyba serveru ({status})',
  'calendar.error.title': 'Chyba připojení',
  'calendar.error.fallback': 'Nepodařilo se připojit k serveru',
  'calendar.loading': 'Načítám závody',
  'calendar.retry': 'Zkusit znovu',
  'calendar.empty.title': 'Žádné závody nejsou k dispozici',
  'calendar.empty.description': 'Momentálně nejsou vypsány žádné závody.',
  'calendar.liveBadge': 'LIVE • {count}',
  'card.place': 'Místo',
  'card.date': 'Datum',

  // The event page
  'view.results': 'Výsledky',
  'view.startlist': 'Startovka',
  'view.oncourse': 'Na trati',
  'view.schedule': 'Program',
  'nav.viewSwitch': 'Zobrazení dat',
  'nav.class': 'Třída',
  'nav.day': 'Den',
  'nav.round': 'Kolo',
  'detail.error.title': 'Chyba',
  'detail.error.unknown': 'Neznámá chyba',
  'detail.back': 'Zpět na přehled závodů',
  'detail.loadError.title': 'Chyba načítání',
  'detail.loadError.description': 'Nepodařilo se načíst výsledky ani startovní listinu.',
  'detail.noRaces.title': 'Žádné závody',
  'detail.noRaces.description': 'Pro tuto akci nebyly naplánovány žádné závody.',
  'error.notFound.title': 'Závod nenalezen',
  'error.notFound.description': 'Požadovaný závod nebyl nalezen.',
  'error.loadEvent.title': 'Nepodařilo se načíst závod',
  'error.loadEvent.description': 'Služba neodpovídá. Zkuste to za chvíli znovu.',
  'error.reload': 'Načíst znovu',
  'oncourse.empty.title': 'Na trati nikdo není',
  'oncourse.empty.description': 'Jakmile závodník vyjede, objeví se tady.',

  // Results
  'results.caption': 'Výsledky',
  'results.detailed': 'Detailní',
  'results.progress.finished': '{done} z {total} v cíli',
  'results.noRows.title': 'Žádné výsledky',
  'results.noRows.description': 'Zkuste upravit hledání nebo filtry.',
  'results.emptyCategory.title': 'V této kategorii nejsou žádní závodníci v tomto závodě',
  'results.emptyCategory.description': 'Zkuste vybrat jinou kategorii nebo zrušte filtr.',
  'results.none.title': 'Zatím žádné výsledky',
  'results.none.description': 'Výsledky se zobrazí po zahájení závodu.',
  'category.all': 'Vše',
  'category.trigger': 'Kategorie',
  'category.filter': 'Filtr kategorie',

  // Start list
  'startlist.caption': 'Startovní listina',
  'startlist.toolbar': 'Filtry startovní listiny',
  'startlist.col.order': 'Poř.',
  'startlist.col.bib': 'St. č.',
  'startlist.col.name': 'Závodník',
  'startlist.col.start': 'Start',
  'startlist.shown': 'Zobrazeno {shown} z {total}',
  'startlist.empty.title': 'Startovní listina je prázdná',
  'startlist.empty.description': 'Zatím nebyli přiřazeni žádní závodníci.',
  'startlist.unavailable.title': 'Startovní listina není k dispozici',
  'startlist.unavailable.description': 'Startovní listina pro tento závod zatím nebyla zveřejněna.',
  'startlist.noFavourites.title': 'Žádní oblíbení v této startovce',
  'startlist.noMatch.title': 'Žádný závodník neodpovídá hledání',
  'startlist.adjust': 'Zkuste upravit filtry nebo hledání.',

  // Search and favourites
  'search.label': 'Hledat závodníka',
  'search.placeholder': 'Hledat závodníka...',
  'favourites.only': 'Jen oblíbení',
  'favourite.label': 'Oblíbený: {name}',
  'favourite.alert.start': '{name} startuje',
  'favourite.alert.finish': '{name} v cíli',
} as const satisfies Record<string, Message>;
