import { describe, expect, it } from 'vitest';
import { monthName, weekdayName } from './dates';

describe('the names of days and months', () => {
  it('make one Intl formatter for each language and width, however often they are asked for', () => {
    // A page asks for the same few names on every frame of the stream; a formatter is dear to make.
    const Original = Intl.DateTimeFormat;
    let made = 0;
    Intl.DateTimeFormat = class extends Original {
      constructor(...args: ConstructorParameters<typeof Original>) {
        super(...args);
        made += 1;
      }
    } as typeof Intl.DateTimeFormat;
    for (let i = 0; i < 50; i += 1) {
      weekdayName('cs', i % 7, 'short');
      weekdayName('cs', i % 7, 'long');
      monthName('cs', (i % 12) + 1);
    }
    Intl.DateTimeFormat = Original;
    expect(made).toBeLessThanOrEqual(3);
  });
});
