/**
 * @vitest-environment jsdom
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { GateGrid } from '@czechcanoe/rvp-design-system';

// The mark of an upstream gate is drawn by the design system's stylesheet, so
// the test reads the same stylesheet the client ships (`./styles`).
const stylesheet = readFileSync(createRequire(import.meta.url).resolve('@czechcanoe/rvp-design-system/styles'), 'utf8');

afterEach(cleanup);

describe('an upstream gate in the gate grid', () => {
  it('carries the design system upstream marking and says it is upstream', () => {
    render(
      <GateGrid
        gates={[
          { gate: 1, penalty: 0, upstream: false },
          { gate: 2, penalty: 2, upstream: true },
        ]}
      />,
    );
    const upstream = screen.getByRole('img', { name: 'Branka 2: 2 s, proti proudu' });
    const downstream = screen.getByRole('img', { name: 'Branka 1: 0 s' });
    expect(upstream.className).toContain('csk-penalty-chip--upstream');
    expect(downstream.className).not.toContain('csk-penalty-chip--upstream');
  });

  it('draws the marking as a small up arrow, no longer as italics and underline', () => {
    const rules = stylesheet.match(/\.csk-penalty-chip--upstream[^{]*\{[^}]*\}/g) ?? [];
    const css = rules.join('\n');
    expect(css).toContain('content:"↑"');
    expect(css).not.toContain('italic');
    expect(css).not.toContain('underline');
  });
});
