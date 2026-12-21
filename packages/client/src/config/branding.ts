/**
 * Branding configuration for the c123-live-mini client.
 *
 * Values come from build-time `VITE_*` env vars; where one is unset the text is the
 * catalogue's (`brand.*`), so unset variables cause no visible change. To rebrand a
 * deployment, set the corresponding variables in the Railway project (build phase)
 * and trigger a redeploy. See `packages/client/.env.example` and `docs/RUNBOOK.md`
 * for the full list.
 */
import type { I18n } from '../i18n';

export interface Branding {
  appName: string;
  /** Heading of the event list page (DS PageTitle; one colour, DS 2 has no title accent). */
  appSubtitle: string;
  homeLink: string;
  homeLinkLabel: string;
}

// Use `||` (not `??`) so an empty-string value entered in the Railway UI
// falls back to the default — clearing a variable without deleting it would
// otherwise produce a blank header / page title with no warning.
export function brandingOf({ t }: I18n): Branding {
  return {
    appName: import.meta.env.VITE_APP_NAME || t('brand.appName'),
    appSubtitle: import.meta.env.VITE_APP_SUBTITLE || t('brand.subtitle'),
    homeLink: import.meta.env.VITE_HOME_LINK || 'https://kanoe.cz',
    homeLinkLabel: import.meta.env.VITE_HOME_LINK_LABEL || t('brand.homeLinkLabel'),
  };
}
