/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClubFilter } from './ClubFilter';
import type { CategoryOptionView } from '../view/types';

// Assertions use roles and visible text only, never DS-internal class names.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const categories: CategoryOptionView[] = [
  { id: 'U23', label: 'Do 23 let' },
  { id: 'SEN', label: 'Senioři' },
];
const clubs = ['USK Praha', 'Slavia'];

/** A desktop width: the media query of the desktop band matches. */
function desktop() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function props(over: Partial<Parameters<typeof ClubFilter>[0]> = {}) {
  return {
    clubs,
    club: null,
    onClubChange: vi.fn(),
    categories,
    selectedCatId: null,
    onCategoryChange: vi.fn(),
    ...over,
  };
}

describe('the club filter on a phone', () => {
  it('is one "Filtr" button, counting the active filters', () => {
    const first = render(<ClubFilter {...props()} />);
    expect(screen.getByRole('button', { name: 'Filtr' })).toBeInTheDocument();
    first.unmount();
    render(<ClubFilter {...props({ club: 'Slavia', selectedCatId: 'SEN' })} />);
    expect(screen.getByRole('button', { name: 'Filtr · 2' })).toBeInTheDocument();
  });

  it('is announced as the opener of a dialog, not as a toggle', async () => {
    render(<ClubFilter {...props({ club: 'Slavia' })} />);
    const button = screen.getByRole('button', { name: 'Filtr · 1' });
    expect(button).not.toHaveAttribute('aria-pressed');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens a sheet with the category and the club and reports a choice of the club', async () => {
    const p = props();
    render(<ClubFilter {...p} />);
    await userEvent.click(screen.getByRole('button', { name: 'Filtr' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByLabelText('Kategorie')).toBeInTheDocument();
    await userEvent.selectOptions(within(sheet).getByLabelText('Klub'), 'Slavia');
    expect(p.onClubChange).toHaveBeenCalledWith('Slavia');
    await userEvent.selectOptions(within(sheet).getByLabelText('Kategorie'), 'SEN');
    expect(p.onCategoryChange).toHaveBeenCalledWith('SEN');
  });

  it('clears both filters with "Zrušit filtr" and closes with "Hotovo"', async () => {
    const p = props({ club: 'Slavia', selectedCatId: 'SEN' });
    render(<ClubFilter {...p} />);
    await userEvent.click(screen.getByRole('button', { name: 'Filtr · 2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zrušit filtr' }));
    expect(p.onClubChange).toHaveBeenCalledWith(null);
    expect(p.onCategoryChange).toHaveBeenCalledWith(null);
    await userEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has no category in the sheet where there is no category filter (the start list)', async () => {
    render(<ClubFilter {...props({ categories: undefined, onCategoryChange: undefined })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Filtr' }));
    expect(screen.queryByLabelText('Kategorie')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Klub')).toBeInTheDocument();
  });

  it('renders nothing when there is no club and none chosen, and no category', () => {
    const { container } = render(<ClubFilter {...props({ clubs: [], categories: [] })} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the club filter on a desktop', () => {
  it('is two pills, the club pill named by the chosen club', () => {
    desktop();
    const first = render(<ClubFilter {...props()} />);
    expect(screen.getByRole('button', { name: /Kategorie/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Klub/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Filtr' })).not.toBeInTheDocument();
    first.unmount();
    render(<ClubFilter {...props({ club: 'Slavia' })} />);
    expect(screen.getByRole('button', { name: /Slavia/ })).toBeInTheDocument();
  });

  it('offers "Všechny kluby" and the clubs, and reports the choice', async () => {
    desktop();
    const p = props();
    render(<ClubFilter {...p} />);
    await userEvent.click(screen.getByRole('button', { name: /Klub/ }));
    expect(screen.getByRole('menuitem', { name: /Všechny kluby/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /USK Praha/ }));
    expect(p.onClubChange).toHaveBeenCalledWith('USK Praha');
  });

  it('clears the club with "Všechny kluby"', async () => {
    desktop();
    const p = props({ club: 'Slavia' });
    render(<ClubFilter {...p} />);
    await userEvent.click(screen.getByRole('button', { name: /Slavia/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Všechny kluby/ }));
    expect(p.onClubChange).toHaveBeenCalledWith(null);
  });
});
