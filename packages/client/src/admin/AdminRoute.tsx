import type { AdminFetch } from './adminApi';
import { AdminPage } from './AdminPage';

/** The browser's `fetch`, looked up at each call. */
const browserFetch: AdminFetch = (url, init) => fetch(url, init);

/** The one lazy route of the admin page (`/#/admin`): the page on the browser's `fetch`, same origin. */
export default function AdminRoute() {
  return <AdminPage fetch={browserFetch} />;
}
