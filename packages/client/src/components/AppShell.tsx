import type { ReactNode } from 'react';
import { SHARED_VERSION } from '@c123-live-mini/shared';
import { Header, PageLayout, type PageLayoutMaxWidth } from '@czechcanoe/rvp-design-system';
import { branding } from '../config/branding';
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
  const footer = <>Powered by c123-live-mini (shared v{SHARED_VERSION})</>;
  const pageClass = [styles.page, stickyHeader && styles.withStickyHeader].filter(Boolean).join(' ');
  return (
    <div className={styles.shell}>
      <Header
        variant="satellite"
        maxWidth={maxWidth}
        appName={branding.appName}
        homeLink={branding.homeLink}
        homeLinkLabel={branding.homeLinkLabel}
      />
      <PageLayout
        variant="tribuna"
        maxWidth={maxWidth}
        padded={padded}
        header={stickyHeader}
        stickyHeader={Boolean(stickyHeader)}
        banner={banner}
        // Interim until DS PageLayout puts its footer above the bottomBar (see #270): the DS
        // renders the footer after the BottomBar, so with a bar the footer goes in its slot first.
        bottomBar={
          bottomBar && (
            <>
              <footer className={styles.footer}>{footer}</footer>
              {bottomBar}
            </>
          )
        }
        footer={bottomBar ? undefined : footer}
        className={pageClass}
      >
        {children}
      </PageLayout>
    </div>
  );
}
