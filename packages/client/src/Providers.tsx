import type { ReactNode } from 'react';
import { ClockProvider, ThemeProvider, type Clock } from '@czechcanoe/rvp-design-system';

/**
 * The providers of the page: the theme, and the Clock every time-aware component reads. The running
 * times of all riders on course write their digits together, in one animation frame per step, so
 * several riders cost one frame per step and not one each.
 */
export function Providers({ clock, children }: { clock: Clock; children: ReactNode }) {
  return (
    <ThemeProvider defaultTheme="light">
      <ClockProvider clock={clock} alignRunningTimes>
        {children}
      </ClockProvider>
    </ThemeProvider>
  );
}
