import { memo, type ReactNode } from 'react';
import { APP_VERSION } from '../config/version';
import { Header, PageLayout, type PageLayoutMaxWidth } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import { brandingOf } from '../config/branding';
import { LanguageSwitcher } from './LanguageSwitcher';
import styles from './AppShell.module.css';

export interface AppShellProps {
  /**
   * Band that stays at the top while scrolling (the event page's EventHeader).
   * Only this band is sticky: the satellite header above it scrolls away.
   */
  stickyHeader?: ReactNode;
  /** Full-width band under the header that scrolls away (navigation band). */
  banner?: ReactNode;
  /** Phone navigation (BottomBar). */
  bottomBar?: ReactNode;
  /** Content width, shared by the satellite header and the page container. */
  maxWidth?: PageLayoutMaxWidth;
  /** DS page gutter (`--csk-layout-gutter`) on the content. */
  padded?: boolean;
  children: ReactNode;
}

/** The satellite header: the same for every frame of a page, so it is not drawn with the content around it. */
const AppHeader = memo(function AppHeader({ maxWidth }: { maxWidth: PageLayoutMaxWidth }) {
  const branding = brandingOf(useI18n());
  return (
    <Header
      variant="satellite"
      maxWidth={maxWidth}
      appName={branding.appName}
      homeLink={branding.homeLink}
      homeLinkLabel={branding.homeLinkLabel}
      actions={<LanguageSwitcher />}
    />
  );
});

/**
 * Page frame of every route. Pages render it themselves (early returns too),
 * so the event page can put its EventHeader into the sticky header area.
 *
 * The satellite `Header` sits above the `PageLayout`, not in its header slot:
 * the DS makes the whole header slot sticky, and only the EventHeader may stick.
 * The frame fills the viewport, so on a short page the footer and the phone
 * BottomBar still close the screen instead of floating under the content.
 */
export function AppShell({
  stickyHeader,
  banner,
  bottomBar,
  maxWidth = 'lg',
  padded = true,
  children,
}: AppShellProps) {
  const i18n = useI18n();
  const footer = <>{i18n.t('app.footer', { version: APP_VERSION })}</>;
  const pageClass = [styles.page, stickyHeader && styles.withStickyHeader].filter(Boolean).join(' ');
  return (
    <div className={styles.shell}>
      <AppHeader maxWidth={maxWidth} />
      <PageLayout
        variant="tribuna"
        maxWidth={maxWidth}
        padded={padded}
        header={stickyHeader}
        stickyHeader={Boolean(stickyHeader)}
        banner={banner}
        bottomBar={bottomBar}
        footer={footer}
        className={pageClass}
      >
        {children}
      </PageLayout>
    </div>
  );
}
