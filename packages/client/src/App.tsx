import { Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { LiveRoutes, NetworkRoutes } from './live/LiveRoutes';
import { fixtureName } from './live/fixtureMode';

/**
 * Routes only. Each route mounts a container, which renders its page shell
 * (src/shell); every shell renders its own AppShell (header, layout, footer).
 * The site reads the public reads and the stream of the same origin (#297);
 * with `?source=fixture&fixture=<name>` it runs on that fixture instead.
 */
function App() {
  const fixture = fixtureName(window.location.search);
  return (
    <Router hook={useHashLocation}>{fixture !== null ? <LiveRoutes fixture={fixture} /> : <NetworkRoutes />}</Router>
  );
}

export default App;
