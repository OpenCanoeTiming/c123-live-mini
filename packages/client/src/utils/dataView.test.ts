import { describe, it, expect } from 'vitest';
import { DATA_VIEWS } from './dataView';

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
