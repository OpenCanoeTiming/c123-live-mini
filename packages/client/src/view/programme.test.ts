/**
 * @vitest-environment node
 *
 * Tier 3: the programme of an event page from the store (CO L42, L44, L45, L47;
 * CONTRACTS §2.2, §3.1), on synthetic fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import type { PhaseStatus } from '@opencanoetiming/c123-contract';
import { createHarness } from '../fixture/harness';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import { fixture, known, phase, reads } from '../test/builders';
import { selectProgramme } from './programme';

describe('programme', () => {
  it("has one block per Phase date and one row per listed round, in programme order", () => {
    const s = createHarness(twoDay).store.getState();
    const days = selectProgramme(s, 'p-a21');
    expect(days.map((d) => d.label)).toEqual(['Sobota 19.9.', 'Neděle 20.9.']);
    expect(days.map((d) => d.items.map((i) => [i.id, i.title, i.subtitle]))).toEqual([
      [
        ['p-c90', 'C1 ženy', '1. jízda'],
        ['p-a21', 'K1 muži', 'Závod'],
      ],
      [
        ['p-e44', 'K1 muži', 'Finále A'],
        ['p-b18', 'C1 ženy', 'Finále'],
      ],
    ]);
  });

  it('links every row to its race and marks the open one with its finished and total count', () => {
    const s = createHarness(twoDay).store.getState();
    const rows = selectProgramme(s, 'p-c90').flatMap((d) => d.items);
    expect(rows.find((r) => r.id === 'p-c90')).toMatchObject({
      href: '#/events/evt_twoday/race/p-c90',
      current: true,
      progress: { done: 1, total: 2 },
    });
    expect(rows.find((r) => r.id === 'p-a21')).toMatchObject({ current: false, progress: undefined });
  });

  it('shows Phase.status by lookup: running, the finished looks, a label for the rest', () => {
    const look = (status: PhaseStatus) => {
      const s = createHarness(fixture(reads({ phases: [phase('x-1', { status: known(status) })] }))).store.getState();
      const { running, state, stateLabel } = selectProgramme(s, null)[0]!.items[0]!;
      return { running, state, stateLabel };
    };
    expect(look('running')).toMatchObject({ running: true });
    expect(look('scheduled')).toEqual({ running: undefined, state: undefined, stateLabel: undefined });
    expect(look('unofficial')).toMatchObject({ state: 'provisional' });
    expect(look('official')).toMatchObject({ state: 'official' });
    for (const status of ['paused', 'revised', 'protested', 'postponed', 'cancelled', 'other'] as const) {
      expect(look(status).stateLabel).toEqual(expect.any(String));
      expect(look(status).running).toBeUndefined();
    }
  });

  it('renders a status value outside the closed set without throwing', () => {
    const s = createHarness(
      fixture(reads({ phases: [phase('x-1', { status: known('bogus' as PhaseStatus) })] })),
    ).store.getState();
    expect(() => selectProgramme(s, null)).not.toThrow();
    expect(selectProgramme(s, null)[0]!.items).toHaveLength(1);
  });
});
