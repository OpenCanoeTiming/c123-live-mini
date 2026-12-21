import { lazy, Suspense } from 'react';
import { Route, Router, Switch } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { LiveRoutes, NetworkRoutes } from './live/LiveRoutes';
import { ErrorBoundary } from './components/ErrorBoundary';
import { fixtureName } from './live/fixtureMode';
import { LanguageProvider } from './i18n';

/** The admin page is loaded on demand: the public bundle carries none of it, and no public page links to it. */
const AdminRoute = lazy(() => import('./admin/AdminRoute'));

/**
 * Routes only. Each route mounts a container, which renders its page shell
 * (src/shell); every shell renders its own AppShell (header, layout, footer).
 * The site reads the public reads and the stream of the same origin (#297);
 * with `?source=fixture&fixture=<name>` it runs on that fixture instead.
 */
function App() {
  const fixture = fixtureName(window.location.search);
  return (
    <LanguageProvider>
      <ErrorBoundary>
        <Router hook={useHashLocation}>
          <Switch>
            <Route path="/admin">
              <Suspense fallback={null}>
                <AdminRoute />
              </Suspense>
            </Route>
            <Route>{fixture !== null ? <LiveRoutes fixture={fixture} /> : <NetworkRoutes />}</Route>
          </Switch>
        </Router>
      </ErrorBoundary>
    </LanguageProvider>
  );
}

export default App;
