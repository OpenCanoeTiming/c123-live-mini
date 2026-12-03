import { describe, it, expect } from 'vitest';
import { DATA_VIEWS, autoDataView, resultsShown } from './dataView';

describe('DATA_VIEWS', () => {
  it('is the fixed set of four views in BottomBar order', () => {
    expect(DATA_VIEWS.map((v) => [v.id, v.label])).toEqual([
      ['results', 'Výsledky'],
      ['startlist', 'Startovka'],
      ['oncourse', 'Na trati'],
      ['schedule', 'Program'],
    ]);
  });
});

describe('resultsShown', () => {
  it('shows results once there are any and the event is past the start list', () => {
    expect(resultsShown(3, 'running')).toBe(true);
    expect(resultsShown(0, 'running')).toBe(false);
  });

  it('shows no results while the event is still a start list', () => {
    expect(resultsShown(3, 'startlist')).toBe(false);
  });
});

describe('autoDataView', () => {
  it('opens a race on its results when there are any', () => {
    expect(autoDataView(5, 10, 'running')).toBe('results');
  });

  it('opens the start list when there are no results yet', () => {
    expect(autoDataView(0, 10, 'running')).toBe('startlist');
  });

  it('opens the start list while the event is a start list', () => {
    expect(autoDataView(5, 10, 'startlist')).toBe('startlist');
  });

  it('keeps the current view when there is neither', () => {
    expect(autoDataView(0, 0, 'running')).toBeNull();
  });
});
