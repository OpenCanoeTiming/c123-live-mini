import type { Labels } from '@czechcanoe/rvp-design-system';
import type { I18n } from './messages';

/**
 * The groups of design system labels of the components this client renders. A group is given
 * whole: the type below asks for every key of it, so a key the design system adds is a type
 * error here, and the test of the labels compares the keys with its defaults.
 */
export const DESIGN_SYSTEM_GROUPS = [
  'dataAge',
  'runningTime',
  'eventHeader',
  'searchInput',
  'skeleton',
  'input',
  'dropdown',
  'header',
  'cskLogo',
  'bottomBar',
  'subbar',
  'tabs',
  'resultsPanel',
  'timeValue',
  'gateGrid',
  'penaltyChip',
  'statusBadge',
  'markBadge',
  'resultsTable',
  'runDetail',
  'startlistTable',
  'onCoursePanel',
  'onCourseRider',
  'programList',
  'avatar',
  'modal',
  'table',
] as const satisfies readonly (keyof Labels)[];

export type DesignSystemLabels = { [K in (typeof DESIGN_SYSTEM_GROUPS)[number]]: Labels[K] };

/**
 * Every text the design system's components write themselves, from the catalogue of the active
 * language (`ds.*` keys; a text the client writes too is taken from its own key, so the two
 * cannot differ). Texts with a number are functions here: the plural rules are the language's.
 */
export function designSystemLabels({ t }: I18n): DesignSystemLabels {
  const person = (who: { name: string }) => t('favourite.label', { name: who.name });
  return {
    dataAge: {
      updated: t('ds.dataAge.updated'),
      stateAt: t('ds.dataAge.stateAt'),
      empty: t('ds.dataAge.empty'),
      ok: t('ds.dataAge.ok'),
      reconnecting: t('ds.dataAge.reconnecting'),
      offline: t('ds.dataAge.offline'),
      age: (seconds) => {
        const s = Math.max(0, Math.floor(seconds));
        if (s < 1) return t('ds.dataAge.now');
        if (s < 60) return t('ds.dataAge.seconds', { count: s });
        if (s < 3600) return t('ds.dataAge.minutes', { count: Math.floor(s / 60) });
        return t('ds.dataAge.hours', { count: Math.floor(s / 3600) });
      },
    },
    runningTime: { stale: t('ds.runningTime.stale') },
    eventHeader: { back: t('ds.eventHeader.back') },
    searchInput: {
      clear: t('ds.searchInput.clear'),
      noResults: t('results.noRows.title'),
      results: (count) => t('ds.searchInput.results', { count }),
    },
    skeleton: { loading: t('ds.skeleton.loading') },
    input: { clear: t('ds.input.clear') },
    dropdown: { menu: t('ds.dropdown.menu') },
    header: {
      home: t('brand.homeLinkLabel'),
      toggle: t('ds.header.toggle'),
      drawer: t('ds.header.drawer'),
      navigation: t('ds.header.navigation'),
      mobileNavigation: t('ds.header.mobileNavigation'),
    },
    cskLogo: { alt: t('ds.cskLogo.alt') },
    bottomBar: { navigation: t('ds.bottomBar.navigation') },
    subbar: { navigation: t('ds.subbar.navigation') },
    tabs: { previous: t('ds.tabs.previous'), next: t('ds.tabs.next') },
    resultsPanel: { toolbar: t('ds.resultsPanel.toolbar') },
    timeValue: { unknown: t('ds.timeValue.unknown') },
    gateGrid: { group: t('ds.gateGrid.group'), unavailable: t('ds.gateGrid.unavailable') },
    penaltyChip: {
      describe: ({ gate, penalty, upstream }) =>
        t('ds.penaltyChip.describe', {
          head: gate !== undefined ? t('ds.penaltyChip.gate', { gate }) : t('ds.penaltyChip.noGate'),
          value: penalty === null ? t('ds.notJudged') : t('ds.penaltyChip.seconds', { penalty }),
          upstream: upstream ? t('ds.penaltyChip.upstream') : '',
        }),
    },
    statusBadge: {
      official: t('ds.statusBadge.official'),
      provisional: t('ds.statusBadge.provisional'),
      review: t('ds.statusBadge.review'),
      unknown: t('ds.statusBadge.unknown'),
      live: t('ds.statusBadge.live'),
      stale: t('ds.statusBadge.stale'),
    },
    markBadge: {
      DNS: t('ds.markBadge.DNS'),
      'DNS-A': t('ds.markBadge.DNS-A'),
      'DNS-B': t('ds.markBadge.DNS-B'),
      DNF: t('ds.markBadge.DNF'),
      DSQ: t('ds.markBadge.DSQ'),
      'DSQ-R': t('ds.markBadge.DSQ-R'),
      DQB: t('ds.markBadge.DQB'),
      CAP: t('ds.markBadge.CAP'),
      RAL: t('ds.markBadge.RAL'),
      NR: t('ds.markBadge.NR'),
    },
    resultsTable: {
      rank: t('ds.resultsTable.rank'),
      bib: t('startlist.col.bib'),
      athlete: t('startlist.col.name'),
      club: t('ds.club'),
      runs: t('ds.resultsTable.runs'),
      runLabels: [t('run.first'), t('run.second')],
      singleRun: t('ds.resultsTable.singleRun'),
      result: t('ds.resultsTable.result'),
      diff: t('ds.resultsTable.diff'),
      start: t('startlist.col.start'),
      detailColumn: t('ds.resultsTable.detailColumn'),
      favoriteColumn: t('ds.favoriteColumn'),
      onCourse: t('ds.resultsTable.onCourse'),
      waiting: t('ds.resultsTable.waiting'),
      nonRanked: t('ds.resultsTable.nonRanked'),
      noRank: t('ds.resultsTable.noRank'),
      notJudged: t('ds.notJudged'),
      overall: (rank) => t('ds.resultsTable.overall', { rank }),
      toggle: (who) => t('ds.resultsTable.toggle', { name: who.name }),
      favorite: person,
      empty: t('results.noRows.title'),
    },
    runDetail: {
      bib: t('startlist.col.bib'),
      time: t('ds.runDetail.time'),
      penalty: t('ds.runDetail.penalty'),
      total: t('ds.runDetail.total'),
      counts: t('ds.runDetail.counts'),
      notJudged: t('ds.notJudged'),
      empty: t('ds.runDetail.empty'),
      loading: t('ds.runDetail.loading'),
    },
    startlistTable: {
      bib: t('startlist.col.bib'),
      athlete: t('startlist.col.name'),
      club: t('ds.club'),
      start: (runs) =>
        runs > 1
          ? `${t('startlist.col.start')} ${Array.from({ length: runs }, (_, i) => t('ds.startlistTable.startRun', { n: i + 1 })).join(' / ')}`
          : t('startlist.col.start'),
      favoriteColumn: t('ds.favoriteColumn'),
      favorite: person,
      empty: t('ds.startlistTable.empty'),
    },
    onCoursePanel: {
      title: t('view.oncourse'),
      collapse: t('ds.onCoursePanel.collapse'),
      expand: t('ds.onCoursePanel.expand'),
      leader: t('ds.onCoursePanel.leader'),
    },
    onCourseRider: {
      atStart: t('ds.onCourseRider.atStart'),
      finishedPending: t('ds.onCourseRider.finishedPending'),
      toLeader: t('ds.onCourseRider.toLeader'),
      stopped: t('ds.onCourseRider.stopped'),
      target: t('ds.onCourseRider.target'),
      deltaTo: t('ds.onCourseRider.deltaTo'),
      split: t('ds.onCourseRider.split'),
      penalty: t('ds.onCourseRider.penalty'),
      rank: t('ds.onCourseRider.rank'),
    },
    programList: {
      live: t('ds.programList.live'),
      progress: (done, total) => t('results.progress.finished', { done, total }),
      list: t('view.schedule'),
      current: t('ds.programList.current'),
    },
    avatar: { image: t('ds.avatar.image'), group: t('ds.avatar.group') },
    modal: { close: t('ds.modal.close') },
    table: {
      selectAll: t('ds.table.selectAll'),
      selectRow: (row) => t('ds.table.selectRow', { row }),
      loading: t('ds.table.loading'),
      empty: t('ds.table.empty'),
    },
  };
}
