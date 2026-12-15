/**
 * @vitest-environment jsdom
 *
 * An error thrown while rendering shows the site's error card instead of a blank page (#364).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

afterEach(cleanup);

function Throws(): never {
  throw new Error('render failed');
}

describe('ErrorBoundary', () => {
  it('shows the error card in place of a component that throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Throws />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Nepodařilo se načíst závod')).toBeInTheDocument();
    expect(screen.getByText('Služba neodpovídá. Zkuste to za chvíli znovu.')).toBeInTheDocument();
  });

  it('renders its children when nothing throws', () => {
    render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});
