import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { LabelsProvider } from '@czechcanoe/rvp-design-system';
import { designSystemLabels } from './designSystemLabels';
import { cs } from './cs';
import { createI18n } from './createI18n';
import type { I18n } from './messages';

/** Without a provider the site speaks Czech, its one catalogue. */
const CZECH = createI18n('cs', cs);

const I18nContext = createContext<I18n>(CZECH);

/** Hands the active catalogue to the components below, and to the design system as the texts it writes itself. */
export function I18nProvider({ value = CZECH, children }: { value?: I18n; children: ReactNode }) {
  const labels = useMemo(() => designSystemLabels(value), [value]);
  return (
    <I18nContext.Provider value={value}>
      <LabelsProvider labels={labels}>{children}</LabelsProvider>
    </I18nContext.Provider>
  );
}

export const useI18n = (): I18n => useContext(I18nContext);

export { CZECH };
