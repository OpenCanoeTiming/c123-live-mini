/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppShell } from './AppShell';
import { LanguageProvider, useI18n } from '../i18n';

const KEY = 'c123-live-lang';

function Page() {
  const { t } = useI18n();
  return <p>{t('brand.subtitle')}</p>;
}

function mount() {
  return render(
    <LanguageProvider>
      <AppShell>
        <Page />
      </AppShell>
    </LanguageProvider>,
  );
}

function browserAsks(...tags: string[]) {
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(tags);
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(tags[0] ?? '');
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = '';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the language of the page', () => {
  it('is English for a browser that asks for none of the site languages', () => {
    browserAsks('fr-FR');
    mount();
    expect(screen.getByText('Live results of canoe slalom')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
  });

  it('follows the first language the browser asks for that the site has', () => {
    browserAsks('fr-FR', 'pl-PL', 'de');
    mount();
    expect(screen.getByText('Wyniki slalomu kajakowego na żywo')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('pl');
  });

  it('shows the current code in one pill and, once opened, the five languages by their names', async () => {
    browserAsks('de');
    mount();
    const pill = screen.getByRole('button', { name: 'DE, Sprache: Deutsch' });
    await userEvent.click(pill);
    const names = within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent);
    expect(names).toEqual(['Čeština', 'English', 'Deutsch', 'Polski', 'Italiano']);
  });

  it('names itself for a screen reader by its visible code, the page language and the current language', () => {
    browserAsks('pl');
    mount();
    expect(screen.getByRole('button', { name: 'PL, Język: Polski' })).toBeInTheDocument();
  });

  it('writes each language of the list in its own language, so a screen reader reads it right', async () => {
    browserAsks('en');
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'EN, Language: English' }));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((i) => i.querySelector('[lang]')?.getAttribute('lang'))).toEqual(['cs', 'en', 'de', 'pl', 'it']);
  });

  it('changes on a choice from the list, keeps it, and sets the language of the document', async () => {
    browserAsks('en');
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'EN, Language: English' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Italiano/ }));
    expect(screen.getByText('Risultati in diretta della canoa slalom')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('it');
    expect(localStorage.getItem(KEY)).toBe('it');
    expect(screen.getByRole('button', { name: 'IT, Lingua: Italiano' })).toBeInTheDocument();
  });

  it('is the kept choice on the next visit, over what the browser asks for', () => {
    browserAsks('de');
    localStorage.setItem(KEY, 'cs');
    mount();
    expect(screen.getByText('Živé výsledky kanoistického slalomu')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('cs');
  });

  it('is the browser language when storage cannot be read', () => {
    browserAsks('pl');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    mount();
    expect(document.documentElement.lang).toBe('pl');
  });
});
