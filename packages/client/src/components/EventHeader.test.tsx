/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import type { ComponentProps } from 'react';
import { EventHeader } from './EventHeader';
import type { EventDetail } from '../services/api';
import { toEventHeaderView } from '../legacy/toView';

// Assertions use roles and visible text only, never DS-internal class names.

const event: EventDetail = {
  eventId: 'e1',
  mainTitle: 'Jarní slalom Troja',
  subTitle: 'Český pohár',
  location: 'Praha',
  facility: 'Kanál Troja',
  startDate: '2026-04-18',
  endDate: null,
  discipline: null,
  status: 'running',
  imageUrl: null,
};

/** Input shape only: the legacy fixture reaches EventHeader as a view type through legacy/toView, as on the page. */
function LegacyEventHeader({ event, ...props }: Omit<ComponentProps<typeof EventHeader>, 'event'> & { event: EventDetail }) {
  return <EventHeader {...props} event={toEventHeaderView(event)} />;
}

function renderHeader(ui: React.ReactElement, now = 60_000) {
  const clock = createTestClock({ now });
  return { clock, ...render(<ClockProvider clock={clock}>{ui}</ClockProvider>) };
}

describe('EventHeader', () => {
  it('shows the event name with the subtitle', () => {
    renderHeader(<LegacyEventHeader event={event} />);
    expect(screen.getByText('Jarní slalom Troja')).toBeInTheDocument();
    expect(screen.getByText('Český pohár · Praha · 18. dubna 2026')).toBeInTheDocument();
  });

  it('links back to the event list', () => {
    renderHeader(<LegacyEventHeader event={event} />);
    expect(screen.getByRole('link', { name: /Závody/ })).toHaveAttribute('href', '#/');
  });

  it('shows the Live badge for a running event', () => {
    renderHeader(<LegacyEventHeader event={event} live connectionState="connected" receivedAt={55_000} />);
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('shows the official badge with its old label', () => {
    renderHeader(<LegacyEventHeader event={{ ...event, status: 'official' }} />);
    expect(screen.getByText('Oficiální výsledky')).toBeInTheDocument();
  });

  it('shows the data age on the injected clock for a live event', () => {
    renderHeader(<LegacyEventHeader event={event} live connectionState="connected" receivedAt={55_000} />);
    expect(screen.getByText(/před 5 s/)).toBeInTheDocument();
  });

  it('shows no data age for an event that is not followed live', () => {
    renderHeader(<LegacyEventHeader event={{ ...event, status: 'official' }} receivedAt={55_000} />);
    expect(screen.queryByText(/před 5 s/)).not.toBeInTheDocument();
  });

  it('marks a running event stale and offline once the connection is lost', () => {
    renderHeader(
      <LegacyEventHeader event={event} live connectionState="disconnected" hasConnected receivedAt={55_000} />
    );
    expect(screen.getByText('Zastaveno')).toBeInTheDocument();
    expect(screen.getByText(/bez spojení/)).toBeInTheDocument();
  });

  it('does not flash stale before the first connection', () => {
    renderHeader(<LegacyEventHeader event={event} live connectionState="disconnected" receivedAt={null} />);
    expect(screen.queryByText('Zastaveno')).not.toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('shows the event poster as the logo when there is an image', () => {
    renderHeader(<LegacyEventHeader event={{ ...event, imageUrl: 'https://example.test/poster.png' }} />);
    // Decorative next to the event's name: alt="" (presentation), not announced twice.
    const logo = document.querySelector('img');
    expect(logo).toHaveAttribute('src', 'https://example.test/poster.png');
    expect(logo).toHaveAttribute('alt', '');
  });

  it('shows the initials as the logo without an image', () => {
    renderHeader(<LegacyEventHeader event={event} />);
    expect(screen.getByText('JS')).toBeInTheDocument();
  });

  it('hides the subtitle when condensed', () => {
    renderHeader(<LegacyEventHeader event={event} condensed />);
    expect(screen.queryByText('Český pohár · Praha · 18. dubna 2026')).not.toBeInTheDocument();
    expect(screen.getByText('Jarní slalom Troja')).toBeInTheDocument();
  });
});
