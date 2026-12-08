/**
 * @vitest-environment jsdom
 *
 * The new path is mounted only behind `?source=fixture&fixture=<name>` (#293).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import App from '../App';
import { fixtureName, loadFixture } from './fixtureMode';

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
});

describe('fixture mode', () => {
  it('reads the fixture name only with source=fixture', () => {
    expect(fixtureName('?source=fixture&fixture=slalom-two-day-two-classes')).toBe('slalom-two-day-two-classes');
    expect(fixtureName('?fixture=slalom-two-day-two-classes')).toBeNull();
    expect(fixtureName('?source=fixture')).toBeNull();
    expect(fixtureName('')).toBeNull();
  });

  it("mounts the new calendar holding the fixture's event", async () => {
    window.history.replaceState({}, '', '/?source=fixture&fixture=slalom-two-day-two-classes#/');
    // The calendar waits for the fixture's content, then for its entry to render.
    expect(await loadFixture('slalom-two-day-two-classes')).not.toBeNull();
    render(<App />);
    expect(await screen.findByRole('link', { name: /Synthetic two-day slalom/ })).toHaveAttribute(
      'href',
      '#/events/evt_twoday',
    );
  });

  it('mounts the new event page from the fixture', async () => {
    window.history.replaceState({}, '', '/?source=fixture&fixture=slalom-two-day-two-classes#/events/evt_twoday');
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Synthetic two-day slalom' })).toBeInTheDocument();
  });
});
