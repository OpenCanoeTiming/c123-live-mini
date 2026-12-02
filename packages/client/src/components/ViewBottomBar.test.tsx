/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ViewBottomBar } from './ViewBottomBar';

// Assertions use roles and visible text only, never DS-internal class names.

const RACE_HREF = '#/events/e1/race/K1M_BR2_6';

function renderBar(view: Parameters<typeof ViewBottomBar>[0]['view'] = 'results') {
  const onViewChange = vi.fn();
  render(<ViewBottomBar view={view} href={RACE_HREF} onViewChange={onViewChange} />);
  const nav = screen.getByRole('navigation', { name: 'Zobrazení dat' });
  return { onViewChange, nav };
}

describe('ViewBottomBar', () => {
  it('always shows the same four views in order', () => {
    const { nav } = renderBar('schedule');
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Výsledky',
      'Startovka',
      'Na trati',
      'Program',
    ]);
  });

  it('marks the current view', () => {
    const { nav } = renderBar('startlist');
    expect(within(nav).getByRole('link', { name: 'Startovka' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Výsledky' })).not.toHaveAttribute('aria-current');
  });

  it('points every item at the real race deep link, so a new tab lands on the same race', () => {
    const { nav } = renderBar();
    for (const link of within(nav).getAllByRole('link')) {
      expect(link).toHaveAttribute('href', RACE_HREF);
    }
  });

  it('switches the view in place on a click, without following the link', async () => {
    const { nav, onViewChange } = renderBar();
    const before = window.location.hash;
    await userEvent.click(within(nav).getByRole('link', { name: 'Program' }));
    expect(onViewChange).toHaveBeenCalledWith('schedule');
    expect(window.location.hash).toBe(before);
  });

  it('switches to the on-course view', async () => {
    const { nav, onViewChange } = renderBar();
    await userEvent.click(within(nav).getByRole('link', { name: 'Na trati' }));
    expect(onViewChange).toHaveBeenCalledWith('oncourse');
  });

  it('leaves a modified click (open in a new tab) to the browser', () => {
    const { nav, onViewChange } = renderBar();
    const link = within(nav).getByRole('link', { name: 'Startovka' });
    const notPrevented = fireEvent.click(link, { ctrlKey: true });
    expect(notPrevented).toBe(true);
    expect(onViewChange).not.toHaveBeenCalled();
  });
});
