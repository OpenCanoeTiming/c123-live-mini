import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Card, EmptyState } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import { AppShell } from './AppShell';

type Props = { children: ReactNode };
type State = { failed: boolean };

/**
 * An error thrown while rendering or in an effect shows the site's error card
 * (the one a first load without the service shows) instead of a blank page.
 * Reloading is the recovery.
 */
/** The card: a function component, so that the text comes from the catalogue in force. */
function FailedCard() {
  const { t } = useI18n();
  return (
    <AppShell>
      <section>
        <Card>
          <EmptyState
            title={t('error.loadEvent.title')}
            description={t('error.loadEvent.description')}
            action={<Button onClick={() => window.location.reload()}>{t('error.reload')}</Button>}
          />
        </Card>
      </section>
    </AppShell>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <FailedCard />;
  }
}
