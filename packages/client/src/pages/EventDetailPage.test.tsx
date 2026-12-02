/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { ClockProvider, createTestClock, type TestClock } from '@czechcanoe/rvp-design-system';
import type { ConnectionState } from '../hooks/useEventWebSocket';
import type { EventDetail, RaceInfo, ResultsResponse } from '../services/api';
import type { PublicOnCourseEntry, WsMessage } from '@c123-live-mini/shared';

// Assertions use roles and visible text only, never DS-internal class names.

const ws = vi.hoisted(() => ({
  state: 'connected' as ConnectionState,
  onMessage: null as ((message: WsMessage) => void) | null,
}));

vi.mock('../hooks/useEventWebSocket', () => ({
  useEventWebSocket: (_eventId: string | null, onMessage: (message: WsMessage) => void) => {
    ws.onMessage = onMessage;
    return { connectionState: ws.state };
  },
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    getEventDetails: vi.fn(),
    getCategories: vi.fn(),
    getEventResults: vi.fn(),
    getStartlistMaybeBr: vi.fn(),
    getOnCourse: vi.fn(),
  };
});

import * as api from '../services/api';
import { EventDetailPage } from './EventDetailPage';

const NOW = Date.UTC(2026, 3, 18, 10, 0, 0);

function race(raceId: string, classId: string, raceType: RaceInfo['raceType'], raceOrder: number): RaceInfo {
  return { raceId, classId, raceType, raceOrder, startTime: '2026-04-18T09:00:00Z', raceStatus: 3 };
}

const races: RaceInfo[] = [
  race('K1M_Q', 'K1M', 'qualification', 1),
  race('K1M_F', 'K1M', 'final', 3),
  race('C1Z_F', 'C1Z', 'final', 2),
];

function makeEvent(status: EventDetail['status'] = 'running'): EventDetail {
  return {
    eventId: 'e1',
    mainTitle: 'Jarní slalom',
    subTitle: null,
    location: 'Troja',
    facility: null,
    startDate: '2026-04-18',
    endDate: null,
    discipline: null,
    status,
    imageUrl: null,
  };
}

function results(raceId: string): ResultsResponse {
  return {
    race: { raceId, classId: raceId.split('_')[0], raceType: 'final', raceStatus: 3 },
    results: [
      {
        rnk: 1, bib: 7, athleteId: 'a7', name: 'Novák Jan', club: 'USK Praha', noc: null,
        catId: null, catRnk: null, time: 9000, pen: 0, total: 9000,
        totalBehind: null, catTotalBehind: null, status: null,
      },
    ],
  } as ResultsResponse;
}

let clock: TestClock;

function mockApi(status: EventDetail['status'] = 'running') {
  vi.mocked(api.getEventDetails).mockResolvedValue({
    event: makeEvent(status),
    classes: [
      { classId: 'K1M', name: 'K1 muži', longTitle: null, categories: [] },
      { classId: 'C1Z', name: 'C1 ženy', longTitle: null, categories: [] },
    ],
    races,
  } as unknown as Awaited<ReturnType<typeof api.getEventDetails>>);
  vi.mocked(api.getCategories).mockResolvedValue([]);
  vi.mocked(api.getEventResults).mockImplementation(async (_e, raceId) => results(raceId));
  vi.mocked(api.getStartlistMaybeBr).mockResolvedValue([]);
  vi.mocked(api.getOnCourse).mockResolvedValue([]);
}

async function renderPage(raceId?: string) {
  window.location.hash = raceId ? `#/events/e1/race/${raceId}` : '#/events/e1';
  render(
    <ClockProvider clock={clock}>
      <Router hook={useHashLocation}>
        <EventDetailPage eventId="e1" raceId={raceId} />
      </Router>
    </ClockProvider>
  );
  await screen.findByText('Jarní slalom');
  await screen.findByText('Novák Jan');
}

function bottomBar() {
  return screen.getByRole('navigation', { name: 'Zobrazení dat' });
}

beforeEach(() => {
  ws.state = 'connected';
  ws.onMessage = null;
  clock = createTestClock({ now: NOW });
  localStorage.clear();
  mockApi();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('EventDetailPage shell', () => {
  it('shows the event in the header and in the browser title', async () => {
    await renderPage();
    expect(document.title).toBe('Jarní slalom — ČSK Live');
    expect(screen.getByRole('link', { name: /Závody/ })).toHaveAttribute('href', '#/');
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('shows how old the data is, measured from the REST load on the injected clock', async () => {
    await renderPage();
    act(() => clock.advance(5_000));
    // In the header and in the status line of the results panel.
    expect(screen.getAllByText(/před 5 s/)).toHaveLength(2);
  });

  it('shows the state of the results and the progress of the race in the status line', async () => {
    vi.mocked(api.getEventDetails).mockResolvedValue({
      event: makeEvent('running'),
      classes: [{ classId: 'K1M', name: 'K1 muži', longTitle: null, categories: [] }],
      races: [{ ...race('K1M_Q', 'K1M', 'qualification', 1), raceStatus: 3 }],
    } as unknown as Awaited<ReturnType<typeof api.getEventDetails>>);
    await renderPage();
    expect(screen.getByText('Předběžné')).toBeInTheDocument();
    expect(screen.getByText(/Kvalifikace · 1 z 1 v cíli/)).toBeInTheDocument();
  });

  it('keeps the category filter reachable when the category has no athletes in the race', async () => {
    vi.mocked(api.getCategories).mockResolvedValue([
      { catId: 'U23', name: 'U23', firstYear: null, lastYear: null, classIds: [] },
    ] as unknown as Awaited<ReturnType<typeof api.getCategories>>);
    vi.mocked(api.getEventResults).mockImplementation(async (_e, raceId, options) => {
      const all = results(raceId);
      return options?.catId
        ? { ...all, results: [] }
        : { ...all, results: all.results.map((r) => ({ ...r, catId: 'U23' })) };
    });
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /Kategorie/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /U23/ }));
    expect(await screen.findByText('V této kategorii nejsou žádní závodníci v tomto závodě')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /U23/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Vše/ }));
    expect(await screen.findByText('Novák Jan')).toBeInTheDocument();
  });

  it('always offers the four views in the BottomBar, linked to the current race', async () => {
    await renderPage();
    const links = within(bottomBar()).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['Výsledky', 'Startovka', 'Na trati', 'Program']);
    for (const link of links) expect(link).toHaveAttribute('href', '#/events/e1/race/K1M_Q');
  });

  it('switches classes with the class tabs and puts the race into the URL', async () => {
    await renderPage();
    const classes = screen.getByRole('navigation', { name: 'Třída' });
    await userEvent.click(within(classes).getByRole('tab', { name: 'C1 ženy' }));
    expect(window.location.hash).toBe('#/events/e1/race/C1Z_F');
  });

  it('switches rounds of the class and puts the race into the URL', async () => {
    await renderPage();
    const rounds = screen.getByRole('radiogroup', { name: 'Kolo' });
    await userEvent.click(within(rounds).getByRole('radio', { name: 'Finále' }));
    expect(window.location.hash).toBe('#/events/e1/race/K1M_F');
  });

  it('opens a deep-linked race with its class selected', async () => {
    await renderPage('C1Z_F');
    const classes = screen.getByRole('navigation', { name: 'Třída' });
    expect(within(classes).getByRole('tab', { name: 'C1 ženy' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows an empty on-course view when nobody is on the water', async () => {
    await renderPage();
    await userEvent.click(within(bottomBar()).getByRole('link', { name: 'Na trati' }));
    expect(screen.getByText('Na trati nikdo není')).toBeInTheDocument();
    expect(screen.queryByText('Novák Jan')).not.toBeInTheDocument();
    // The on-course view covers the whole event: no class tabs.
    expect(screen.queryByRole('navigation', { name: 'Třída' })).not.toBeInTheDocument();
  });

  it('shows an empty start-list view when there is no start list', async () => {
    await renderPage();
    await userEvent.click(within(bottomBar()).getByRole('link', { name: 'Startovka' }));
    expect(screen.getByText('Startovní listina není k dispozici')).toBeInTheDocument();
  });

  it('shows the start list in a panel with its search, without a Start column when nobody has a time', async () => {
    vi.mocked(api.getStartlistMaybeBr).mockResolvedValue([
      { startOrder: 1, bib: 7, athleteId: 'a7', name: 'Novák Jan', club: 'USK Praha', noc: null, catId: null, startTime: null },
      { startOrder: 2, bib: 8, athleteId: 'a8', name: 'Dvořák Petr', club: null, noc: null, catId: null, startTime: null },
    ]);
    await renderPage();
    await userEvent.click(within(bottomBar()).getByRole('link', { name: 'Startovka' }));
    const table = screen.getByRole('table', { name: 'Startovní listina' });
    expect(within(table).getByText('Dvořák Petr')).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Start' })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Hledat závodníka' })).toBeInTheDocument();
  });

  it('keeps the results view in the desktop view switch in sync with the BottomBar', async () => {
    await renderPage();
    await userEvent.click(within(bottomBar()).getByRole('link', { name: 'Program' }));
    const views = screen.getByRole('radiogroup', { name: 'Zobrazení dat' });
    expect(within(views).getByRole('radio', { name: 'Program' })).toHaveAttribute('aria-checked', 'true');
    expect(within(bottomBar()).getByRole('link', { name: 'Program' })).toHaveAttribute('aria-current', 'page');
  });

  it('switches the view from the desktop view switch, and the BottomBar follows', async () => {
    await renderPage();
    const views = screen.getByRole('radiogroup', { name: 'Zobrazení dat' });
    await userEvent.click(within(views).getByRole('radio', { name: 'Startovka' }));
    expect(screen.getByText('Startovní listina není k dispozici')).toBeInTheDocument();
    expect(screen.queryByText('Novák Jan')).not.toBeInTheDocument();
    expect(within(bottomBar()).getByRole('link', { name: 'Startovka' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the class when switching to another day and opens its race of that day', async () => {
    vi.mocked(api.getEventDetails).mockResolvedValue({
      event: makeEvent('running'),
      classes: [
        { classId: 'K1M', name: 'K1 muži', longTitle: null, categories: [] },
        { classId: 'C1Z', name: 'C1 ženy', longTitle: null, categories: [] },
      ],
      races: [
        race('K1M_Q', 'K1M', 'qualification', 1),
        race('C1Z_F', 'C1Z', 'final', 2),
        { ...race('K1M_F', 'K1M', 'final', 3), startTime: '2026-04-19T09:00:00Z' },
      ],
    } as unknown as Awaited<ReturnType<typeof api.getEventDetails>>);
    await renderPage();
    const daySwitch = screen.getByRole('radiogroup', { name: 'Den' });
    expect(within(daySwitch).getByRole('radio', { name: 'So 18.4.' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(within(daySwitch).getByRole('radio', { name: 'Ne 19.4.' }));
    expect(window.location.hash).toBe('#/events/e1/race/K1M_F');
  });

  it.each(['Na trati', 'Program'])('stays in the event-wide view %s when switching to another day', async (view) => {
    vi.mocked(api.getEventDetails).mockResolvedValue({
      event: makeEvent('running'),
      classes: [
        { classId: 'K1M', name: 'K1 muži', longTitle: null, categories: [] },
        { classId: 'C1Z', name: 'C1 ženy', longTitle: null, categories: [] },
      ],
      races: [
        race('K1M_Q', 'K1M', 'qualification', 1),
        race('C1Z_F', 'C1Z', 'final', 2),
        { ...race('K1M_F', 'K1M', 'final', 3), startTime: '2026-04-19T09:00:00Z' },
      ],
    } as unknown as Awaited<ReturnType<typeof api.getEventDetails>>);
    await renderPage();
    await userEvent.click(within(bottomBar()).getByRole('link', { name: view }));

    const daySwitch = screen.getByRole('radiogroup', { name: 'Den' });
    await userEvent.click(within(daySwitch).getByRole('radio', { name: 'Ne 19.4.' }));
    // The race of the other day loads in the background for the per-race views.
    await waitFor(() => expect(api.getEventResults).toHaveBeenCalledWith('e1', 'K1M_F', expect.anything()));
    await act(async () => {});

    expect(within(bottomBar()).getByRole('link', { name: view })).toHaveAttribute('aria-current', 'page');
    const views = screen.getByRole('radiogroup', { name: 'Zobrazení dat' });
    expect(within(views).getByRole('radio', { name: view })).toHaveAttribute('aria-checked', 'true');
  });

  it('marks the selected race in the programme and opens another race from it in the results', async () => {
    await renderPage();
    await userEvent.click(within(bottomBar()).getByRole('link', { name: 'Program' }));
    const program = screen.getByRole('group', { name: 'Program' });
    const links = within(program).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual(['page', null, null]);
    // The selected race carries its progress.
    expect(within(program).getByText(/1 z 1 v cíli/)).toBeInTheDocument();

    await userEvent.click(within(program).getByRole('link', { name: 'C1 ženy' }));
    expect(window.location.hash).toBe('#/events/e1/race/C1Z_F');
    const views = screen.getByRole('radiogroup', { name: 'Zobrazení dat' });
    expect(within(views).getByRole('radio', { name: 'Výsledky' })).toHaveAttribute('aria-checked', 'true');
    const classes = screen.getByRole('navigation', { name: 'Třída' });
    expect(within(classes).getByRole('tab', { name: 'C1 ženy' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows no results before the start of an event that is still a start list', async () => {
    mockApi('startlist');
    window.location.hash = '#/events/e1';
    render(
      <ClockProvider clock={clock}>
        <Router hook={useHashLocation}>
          <EventDetailPage eventId="e1" />
        </Router>
      </ClockProvider>
    );
    expect(await screen.findByText('Výsledky se zobrazí po zahájení závodu.')).toBeInTheDocument();
    expect(screen.queryByText('Novák Jan')).not.toBeInTheDocument();
    expect(screen.getByText('Startovní listina')).toBeInTheDocument();
  });
});

describe('EventDetailPage on course', () => {
  function onCourse(raceId: string, bib: number, name: string, extra: Partial<PublicOnCourseEntry> = {}): PublicOnCourseEntry {
    return {
      raceId, bib, name, club: 'Dukla Praha', position: 1, gates: [], completed: false,
      dtStart: '2026-04-18T09:59:00Z', dtFinish: null, time: 6412, pen: 200, total: 6612,
      rank: 3, ttbDiff: null, ttbName: null, ...extra,
    };
  }

  function region() {
    return screen.getByRole('region', { name: 'Na trati' });
  }

  it('shows the riders on course between the navigation and the results, labelled by their own race', async () => {
    vi.mocked(api.getOnCourse).mockResolvedValue([onCourse('C1Z_F', 21, 'Svobodová Eva')]);
    await renderPage();
    const panel = await screen.findByRole('region', { name: 'Na trati' });
    // The viewer has K1 muži selected; the rider is from C1 ženy.
    expect(within(panel).getByText('C1 ženy · Finále')).toBeInTheDocument();
    expect(within(panel).getByText('Svobodová Eva')).toBeInTheDocument();
    expect(within(panel).getByText('#3')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Třída' });
    const resultRow = screen.getByText('Novák Jan');
    expect(nav.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.compareDocumentPosition(resultRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ticks the running time from the receipt of the on-course list on the injected clock', async () => {
    vi.mocked(api.getOnCourse).mockResolvedValue([onCourse('K1M_Q', 21, 'Svobodová Eva', { pen: 0, total: 6412 })]);
    await renderPage();
    const panel = await screen.findByRole('region', { name: 'Na trati' });
    expect(within(panel).getByRole('timer')).toHaveTextContent('64.1');
    act(() => {
      clock.advance(1_000);
      clock.flushFrames();
    });
    expect(within(panel).getByRole('timer')).toHaveTextContent('65.1');
  });

  it('opens the panel in the on-course view, even after it was collapsed', async () => {
    vi.mocked(api.getOnCourse).mockResolvedValue([onCourse('K1M_Q', 21, 'Svobodová Eva')]);
    await renderPage();
    await screen.findByRole('region', { name: 'Na trati' });
    await userEvent.click(within(region()).getByRole('button', { name: 'Sbalit panel Na trati' }));
    expect(within(region()).queryByText('Svobodová Eva')).not.toBeInTheDocument();

    await userEvent.click(within(bottomBar()).getByRole('link', { name: 'Na trati' }));
    expect(within(region()).getByText('Svobodová Eva')).toBeInTheDocument();
    expect(screen.queryByText('Na trati nikdo není')).not.toBeInTheDocument();
    expect(screen.queryByText('Novák Jan')).not.toBeInTheDocument();
  });
});

describe('EventDetailPage data age', () => {
  it('measures the data age from the last WebSocket message', async () => {
    await renderPage();
    act(() => clock.advance(20_000));
    expect(screen.getAllByText(/před 20 s/).length).toBeGreaterThan(0);

    act(() => ws.onMessage?.({ type: 'diff', data: { status: 'running' } }));
    act(() => clock.advance(3_000));
    expect(screen.queryByText(/před 20 s/)).not.toBeInTheDocument();
    expect(screen.queryByText(/před 23 s/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/před 3 s/).length).toBeGreaterThan(0);
  });

  it('measures the data age from the last successful REST poll while the socket is down', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      ws.state = 'disconnected';
      await renderPage();
      const loads = vi.mocked(api.getEventResults).mock.calls.length;
      act(() => clock.advance(15_000));
      expect(screen.getAllByText(/před 15 s/).length).toBeGreaterThan(0);

      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      expect(vi.mocked(api.getEventResults).mock.calls.length).toBe(loads + 1);
      act(() => clock.advance(2_000));
      expect(screen.queryByText(/před 17 s/)).not.toBeInTheDocument();
      expect(screen.getAllByText(/před 2 s/).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
