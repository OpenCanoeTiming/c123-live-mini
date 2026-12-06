/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AppShell } from './AppShell';

// Assertions use roles and visible text only, never DS-internal class names.

describe('AppShell', () => {
  it('puts the footer above the phone BottomBar, so the bar closes the page', () => {
    render(
      <AppShell bottomBar={<nav aria-label="Zobrazení dat">bar</nav>}>
        <p>obsah</p>
      </AppShell>
    );
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(/^Powered by c123-live-mini v\d+\.\d+\.\d+/);
    const bar = screen.getByRole('navigation', { name: 'Zobrazení dat' });
    expect(footer.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the footer after the content on a page without a BottomBar', () => {
    render(
      <AppShell>
        <p>obsah</p>
      </AppShell>
    );
    const footer = screen.getByRole('contentinfo');
    expect(screen.getByText('obsah').compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
