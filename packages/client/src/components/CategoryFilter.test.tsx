/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CategoryFilter } from './CategoryFilter';
import type { CategoryInfo } from '../services/api';

// Assertions use roles and visible text only, never DS-internal class names.

const categories: CategoryInfo[] = [
  { catId: 'U23', name: 'U23', firstYear: null, lastYear: null, classIds: [] },
  { catId: 'JUN', name: 'Junior', firstYear: null, lastYear: null, classIds: [] },
] as unknown as CategoryInfo[];

describe('CategoryFilter', () => {
  it('is labelled "Kategorie" without a selection', () => {
    render(<CategoryFilter categories={categories} selectedCatId={null} onCategoryChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Kategorie/ })).toBeInTheDocument();
  });

  it('is labelled with the selected category', () => {
    render(<CategoryFilter categories={categories} selectedCatId="JUN" onCategoryChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Junior/ })).toBeInTheDocument();
  });

  it('offers "Vše" and the categories, and reports the choice', async () => {
    const onCategoryChange = vi.fn();
    render(<CategoryFilter categories={categories} selectedCatId={null} onCategoryChange={onCategoryChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Kategorie/ }));
    expect(screen.getByRole('menuitem', { name: /Vše/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /U23/ }));
    expect(onCategoryChange).toHaveBeenCalledWith('U23');
  });

  it('clears the filter with "Vše"', async () => {
    const onCategoryChange = vi.fn();
    render(<CategoryFilter categories={categories} selectedCatId="U23" onCategoryChange={onCategoryChange} />);
    await userEvent.click(screen.getByRole('button', { name: /U23/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Vše/ }));
    expect(onCategoryChange).toHaveBeenCalledWith(null);
  });

  it('renders nothing without categories', () => {
    const { container } = render(<CategoryFilter categories={[]} selectedCatId={null} onCategoryChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
