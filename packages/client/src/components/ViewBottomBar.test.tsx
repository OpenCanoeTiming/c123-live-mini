/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ViewBottomBar } from './ViewBottomBar';

// Assertions use roles and visible text only, never DS-internal class names.

function renderBar(view: Parameters<typeof ViewBottomBar>[0]['view'] = 'results') {
  const onViewChange = vi.fn();
  render(<ViewBottomBar view={view} onViewChange={onViewChange} />);
  const nav = screen.getByRole('navigation', { name: 'Zobrazení dat' });
  return { onViewChange, nav };
}

describe('ViewBottomBar', () => {
  it('always shows the same four views in order, as buttons (views are not routes)', () => {
    const { nav } = renderBar('schedule');
    expect(within(nav).queryByRole('link')).toBeNull();
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Výsledky',
      'Startovka',
      'Na trati',
      'Program',
    ]);
  });

  it('marks the current view with aria-current="true", not "page"', () => {
    const { nav } = renderBar('startlist');
    expect(within(nav).getByRole('button', { name: 'Startovka' })).toHaveAttribute('aria-current', 'true');
    expect(within(nav).getByRole('button', { name: 'Výsledky' })).not.toHaveAttribute('aria-current');
  });

  it('switches the view in place on a click', async () => {
    const { nav, onViewChange } = renderBar();
    const before = window.location.hash;
    await userEvent.click(within(nav).getByRole('button', { name: 'Program' }));
    expect(onViewChange).toHaveBeenCalledWith('schedule');
    expect(window.location.hash).toBe(before);
  });

  it('switches to the on-course view', async () => {
    const { nav, onViewChange } = renderBar();
    await userEvent.click(within(nav).getByRole('button', { name: 'Na trati' }));
    expect(onViewChange).toHaveBeenCalledWith('oncourse');
  });
});
