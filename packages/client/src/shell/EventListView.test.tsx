/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import { EventListView, type EventListViewModel } from './EventListView';

// Assertions use roles and visible text only, never DS-internal class names.

/** Hand-written: no data source, no mapping, only what the shell draws. */
const view: EventListViewModel = {
  page: 'ready',
  error: null,
  liveCount: 1,
  showHeadings: true,
  sections: [
    {
      key: 'running',
      title: 'Probíhá živě',
      isLive: true,
      description: '1 závod běží právě teď',
      events: [
        {
          id: 'demo-2026',
          href: '#/events/demo-2026',
          title: 'Demo Event',
          subtitle: 'Český pohár',
          location: 'Prague',
          dateLabel: '5. února 2026',
          imageUrl: null,
          state: { live: true, label: 'probíhá' },
        },
      ],
    },
    {
      key: 'finished',
      title: 'Skončené',
      isLive: false,
      description: '1 závod už máme za sebou',
      events: [
        {
          id: 'done',
          href: '#/events/done',
          title: 'Finished Event',
          subtitle: null,
          location: null,
          dateLabel: null,
          imageUrl: null,
          state: { live: false, label: 'dokončeno', variant: 'default' },
        },
      ],
    },
  ],
};

describe('EventListView', () => {
  it('draws the event list from one view object', () => {
    render(
      <ClockProvider clock={createTestClock({ now: 0 })}>
        <EventListView view={view} onRetry={vi.fn()} />
      </ClockProvider>
    );

    expect(screen.getByText('LIVE • 1')).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      expect.stringContaining('Probíhá živě'),
      'Skončené',
    ]);
    const card = screen.getByRole('link', { name: /Demo Event/ });
    expect(card).toHaveAttribute('href', '#/events/demo-2026');
    expect(within(card).getByText('Prague')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Finished Event/ })).toHaveAttribute('href', '#/events/done');
  });
});
