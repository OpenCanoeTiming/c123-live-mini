import { Route, Switch, Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { EventListPage } from './pages/EventListPage';
import { EventDetailPage } from './pages/EventDetailPage';

/** Routes only; every page renders its own AppShell (header, layout, footer). */
function App() {
  return (
    <Router hook={useHashLocation}>
      <Switch>
        <Route path="/">
          <EventListPage />
        </Route>
        <Route path="/events/:eventId/race/:raceId">
          {(params) => <EventDetailPage eventId={params.eventId} raceId={params.raceId} />}
        </Route>
        <Route path="/events/:eventId">
          {(params) => <EventDetailPage eventId={params.eventId} />}
        </Route>
      </Switch>
    </Router>
  );
}

export default App;
