/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClockProvider, createTestClock, type TestClock } from '@czechcanoe/rvp-design-system';
import { OnCoursePanel } from './OnCoursePanel';
import type { OnCourseRiderView } from '../view/types';

// Assertions use roles and visible text only, never DS-internal class names.

const NOW = Date.UTC(2027, 3, 10, 10, 25, 0);

function rider(overrides: Partial<OnCourseRiderView> = {}): OnCourseRiderView {
  return {
    key: `K1M-${overrides.bib ?? 12}`,
    bib: 12,
    name: 'NOVÁK Jan',
    club: 'USK Praha',
    running: true,
    time: 64.12,
    total: 64.12,
    ...overrides,
  };
}

let clock: TestClock;

function renderPanel(props: Partial<Parameters<typeof OnCoursePanel>[0]> = {}) {
  const onToggle = vi.fn();
  render(
    <ClockProvider clock={clock}>
      <OnCoursePanel
        riders={[rider()]}
        isOpen
        onToggle={onToggle}
        receivedAt={NOW}
        {...props}
      />
    </ClockProvider>
  );
  return onToggle;
}

function panel() {
  return screen.getByRole('region', { name: 'Na trati' });
}

function riderItem(name: string) {
  return within(panel())
    .getAllByRole('listitem')
    .find((li) => within(li).queryByText(name)) as HTMLElement;
}

beforeEach(() => {
  clock = createTestClock({ now: NOW });
});

describe('OnCoursePanel', () => {
  it('renders nothing when nobody is on course', () => {
    renderPanel({ riders: [] });
    expect(screen.queryByRole('region', { name: 'Na trati' })).not.toBeInTheDocument();
  });

  it('heads the panel with the number of riders and the phase of their race', () => {
    renderPanel({ riders: [rider(), rider({ bib: 14, name: 'SVOBODA Petr' })], phaseLabel: 'K1 muži · 2. jízda' });
    expect(within(panel()).getByText('2')).toBeInTheDocument();
    expect(within(panel()).getByText('K1 muži · 2. jízda')).toBeInTheDocument();
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(2);
  });

  it('collapses and expands from the header button', async () => {
    const onToggle = renderPanel();
    const button = within(panel()).getByRole('button', { name: 'Sbalit panel Na trati' });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('keeps only the header when collapsed', () => {
    renderPanel({ isOpen: false });
    const button = within(panel()).getByRole('button', { name: 'Rozbalit panel Na trati' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(within(panel()).queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('shows the bib, the name and the club of a rider', () => {
    renderPanel();
    const item = riderItem('NOVÁK Jan');
    expect(within(item).getByText('12')).toBeInTheDocument();
    expect(within(item).getByText('USK Praha')).toBeInTheDocument();
  });

  it('tags a rider with its class when the panel has no single phase', () => {
    renderPanel({ riders: [rider({ tag: 'K1 muži' })] });
    expect(within(riderItem('NOVÁK Jan')).getByText('K1 muži')).toBeInTheDocument();
  });

  it('shows just the running total without a penalty (G1)', () => {
    renderPanel();
    const item = riderItem('NOVÁK Jan');
    expect(within(item).getAllByRole('timer')).toHaveLength(1);
    expect(within(item).getByRole('timer')).toHaveTextContent('64.1');
    expect(within(item).queryByText(/=/)).not.toBeInTheDocument();
  });

  it('shows "time +pen = total" when there is a penalty, the penalty only once (G1)', () => {
    renderPanel({ riders: [rider({ time: 64.12, penalty: 2, total: 66.12 })] });
    const item = riderItem('NOVÁK Jan');
    const [time, total] = within(item).getAllByRole('timer');
    expect(time).toHaveTextContent('64.1');
    expect(total).toHaveTextContent('66.1');
    expect(within(item).getAllByText(/\+2/)).toHaveLength(1);
    expect(within(item).getByText(/=/)).toBeInTheDocument();
  });

  it('ticks the time and the total in step on the injected clock', () => {
    renderPanel({ riders: [rider({ time: 64.12, penalty: 2, total: 66.12 })] });
    act(() => {
      clock.advance(1_500);
      clock.flushFrames();
    });
    const [time, total] = within(riderItem('NOVÁK Jan')).getAllByRole('timer');
    expect(time).toHaveTextContent('65.6');
    expect(total).toHaveTextContent('67.6');
  });

  it('freezes the running time without new data and says how old it is, once per rider', () => {
    renderPanel({ riders: [rider({ time: 64.12, penalty: 2, total: 66.12 })] });
    act(() => {
      clock.advance(4_000);
      clock.flushFrames();
    });
    const item = riderItem('NOVÁK Jan');
    expect(within(item).getAllByText(/před 4 s/)).toHaveLength(1);
    const [, total] = within(item).getAllByRole('timer');
    expect(total).toHaveTextContent('69.1');
  });

  it('shows a running value from a read frozen and stale without an age (R-31)', () => {
    renderPanel({
      riders: [
        rider({
          receivedAt: null,
          shown: { seconds: 64.12, ticking: false, stale: true, ageMs: null },
        }),
      ],
    });
    act(() => {
      clock.advance(5_000);
      clock.flushFrames();
    });
    const item = riderItem('NOVÁK Jan');
    expect(within(item).getByRole('timer')).toHaveTextContent('64.1');
    expect(within(item).queryByText(/před/)).not.toBeInTheDocument();
  });

  it('shows the finished time standing, with two decimals, while the result is pending', () => {
    renderPanel({ riders: [rider({ running: false, time: 95.23, penalty: 2, total: 97.23 })] });
    const item = riderItem('NOVÁK Jan');
    expect(within(item).queryByRole('timer')).not.toBeInTheDocument();
    expect(within(item).getByText('95.23')).toBeInTheDocument();
    expect(within(item).getByText('97.23')).toBeInTheDocument();
    expect(within(item).getByText('v cíli · čeká na výsledek')).toBeInTheDocument();
  });

  it('falls back to the running time when no total is delivered', () => {
    renderPanel({ riders: [rider({ total: null })] });
    expect(within(riderItem('NOVÁK Jan')).getByRole('timer')).toHaveTextContent('64.1');
  });

  it('shows a dash when neither a time nor a total is delivered', () => {
    renderPanel({ riders: [rider({ time: null, total: null })] });
    const item = riderItem('NOVÁK Jan');
    expect(within(item).queryByRole('timer')).not.toBeInTheDocument();
    expect(within(item).getByText('—')).toBeInTheDocument();
  });

  it('keeps riders of two races with the same bib apart', () => {
    renderPanel({
      riders: [rider({ key: 'K1M-12' }), rider({ key: 'C1M-12', name: 'DVOŘÁK Jiří' })],
    });
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows the live rank as #N when it is delivered (G2)', () => {
    renderPanel({ riders: [rider({ rank: 3 }), rider({ bib: 14, name: 'SVOBODA Petr', key: 'b' })] });
    expect(within(riderItem('NOVÁK Jan')).getByText('#3')).toBeInTheDocument();
    expect(within(riderItem('SVOBODA Petr')).queryByText(/^#/)).not.toBeInTheDocument();
  });

  it('shows the gate penalties, reverse gates as upstream', () => {
    renderPanel({
      riders: [
        rider({
          gates: [
            { gate: 1, penalty: 0, upstream: false },
            { gate: 2, penalty: 2, upstream: true },
            { gate: 3, penalty: null, upstream: false },
          ],
        }),
      ],
    });
    const item = riderItem('NOVÁK Jan');
    expect(within(item).getByLabelText('Branka 1: 0 s')).toBeInTheDocument();
    expect(within(item).getByLabelText('Branka 2: 2 s, proti proudu')).toBeInTheDocument();
    expect(within(item).getByLabelText('Branka 3: neposouzeno')).toBeInTheDocument();
  });

  it('turns stale without live data: the riders stay, the header says since when', () => {
    renderPanel({ stale: true, phaseLabel: 'K1 muži · 2. jízda' });
    expect(within(panel()).getByText('Zastaveno')).toBeInTheDocument();
    expect(within(panel()).getByText(/stav ze/)).toBeInTheDocument();
    expect(within(panel()).getByText('K1 muži · 2. jízda')).toBeInTheDocument();
    expect(riderItem('NOVÁK Jan')).toBeInTheDocument();
  });
});
