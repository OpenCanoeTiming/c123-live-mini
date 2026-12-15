import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Card, EmptyState } from '@czechcanoe/rvp-design-system';
import { AppShell } from './AppShell';

type Props = { children: ReactNode };
type State = { failed: boolean };

/**
 * An error thrown while rendering or in an effect shows the site's error card
 * (the one a first load without the service shows) instead of a blank page.
 * Reloading is the recovery.
 */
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
    return (
      <AppShell>
        <section>
          <Card>
            <EmptyState
              title="Nepodařilo se načíst závod"
              description="Služba neodpovídá. Zkuste to za chvíli znovu."
              action={<Button onClick={() => window.location.reload()}>Načíst znovu</Button>}
            />
          </Card>
        </section>
      </AppShell>
    );
  }
}
