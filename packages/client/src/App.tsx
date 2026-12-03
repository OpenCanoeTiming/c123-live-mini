import { Route, Switch, Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { LegacyEventList } from './legacy/LegacyEventList';
import { LegacyEventDetail } from './legacy/LegacyEventDetail';

/**
 * Routes only. Each route mounts a legacy container, which renders its page shell
 * (src/shell); every shell renders its own AppShell (header, layout, footer).
 */
function App() {
  return (
    <Router hook={useHashLocation}>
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
    </Router>
  );
}

export default App;
