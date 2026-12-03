import { Route, Switch, Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { LegacyEventList } from './legacy/LegacyEventList';
import { LegacyEventDetail } from './legacy/LegacyEventDetail';
import { LiveRoutes } from './live/LiveRoutes';
import { fixtureName } from './live/fixtureMode';

/**
 * Routes only. Each route mounts a container, which renders its page shell
 * (src/shell); every shell renders its own AppShell (header, layout, footer).
 * With `?source=fixture&fixture=<name>` the new containers (src/live) run on
 * that fixture; without it the legacy containers (src/legacy) run as before.
 */
function App() {
  const fixture = fixtureName(window.location.search);
  return (
    <Router hook={useHashLocation}>
      {fixture !== null ? (
        <LiveRoutes fixture={fixture} />
      ) : (
        <Switch>
          <Route path="/">
            <LegacyEventList />
          </Route>
          <Route path="/events/:eventId/race/:raceId">
            {(params) => <LegacyEventDetail eventId={params.eventId} raceId={params.raceId} />}
          </Route>
          <Route path="/events/:eventId">
            {(params) => <LegacyEventDetail eventId={params.eventId} />}
          </Route>
        </Switch>
      )}
    </Router>
  );
}

export default App;
