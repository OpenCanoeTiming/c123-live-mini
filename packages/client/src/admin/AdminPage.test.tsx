/**
 * @vitest-environment jsdom
 *
 * The admin page (#337) on a fake transport: what it sends, what it shows, and what it never does.
 * The fake answers the master routes of CONTRACTS 8.1 and 8.3 with the master credential `PASSWORD`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminEvent } from '@opencanoetiming/c123-contract';
import { AdminPage } from './AdminPage';
import { IMAGE_LIMIT } from './adminModel';
import type { AdminFetch } from './adminApi';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import { READ_TIMEOUT_MS } from '../view/livePolicy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PASSWORD = 'correct horse';
const TOKEN = 'tok_SECRET_ONCE_ONLY';

type Call = { method: string; path: string; headers: Record<string, string>; body: unknown };

const known = (value: { startDate: string; endDate: string; subtitle?: string; venue?: string; facility?: string }) =>
  ({ state: 'known', value, observedAt: '2027-01-01T00:00:00.000Z', source: 'operator', confidence: 'authoritative', provisional: false }) as AdminEvent['details'];

const adminEvent = (eventId: string, name: string, over: Partial<AdminEvent> = {}): AdminEvent => ({
  eventId,
  organiserId: 'org_1',
  organiserName: 'TJ Test',
  name,
  details: known({ startDate: '2027-04-03', endDate: '2027-04-04', venue: 'Test canal' }),
  birthDatePublication: 'year',
  status: 'upcoming',
  statusChangedAt: '2027-01-01T00:00:00.000Z',
  imageUrl: null,
  lastPushAt: null,
  createdAt: '2027-01-01T00:00:00.000Z',
  keys: [{ keyId: 'key_1', createdAt: '2027-01-01T00:00:00.000Z', revokedAt: null }],
  ...over,
});

const refusal = {
  error: { code: 'validation-failed', message: 'the body does not match the resource', details: [{ field: 'organiserName', issue: 'empty' }] },
};

/** A service in memory; `rejectAll` makes it answer 401 to everything, as after a changed password. */
function fakeService(initial: AdminEvent[]) {
  const calls: Call[] = [];
  const events = new Map(initial.map((e) => [e.eventId, structuredClone(e)]));
  let n = 0;
  const state = { rejectAll: false, leakKeysInList: false, refuseWrites: false };
  const reply = (status: number, body?: unknown) => ({ ok: status < 400, status, json: () => Promise.resolve(body) });
  const fetch: AdminFetch = (url, init) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ method: init.method, path, headers: init.headers, body });
    if (state.rejectAll || init.headers['X-Master-Key'] !== PASSWORD)
      return Promise.resolve(reply(401, { error: { code: 'unauthorized', message: 'no' } }));
    const [, , , , id, sub, keyId] = path.split('/');
    if (path === '/admin/v1/events' && init.method === 'GET') {
      const list = [...events.values()].map((e) => (state.leakKeysInList ? { ...e, keys: e.keys.map((k) => ({ ...k, apiKey: 'LEAKED_KEY' })) } : e));
      return Promise.resolve(reply(200, { events: list }));
    }
    if (path === '/admin/v1/events' && init.method === 'POST') {
      const b = body as { organiserName: string; name: string; organiserId?: string };
      if (state.refuseWrites) return Promise.resolve(reply(400, refusal));
      const e = adminEvent(`evt_${++n}`, b.name, { organiserName: b.organiserName, ...(b.organiserId ? { organiserId: b.organiserId } : { organiserId: `org_new${n}` }) });
      for (const other of events.values()) if (other.organiserId === e.organiserId) other.organiserName = e.organiserName;
      events.set(e.eventId, e);
      return Promise.resolve(reply(201, { event: e, key: { keyId: 'key_1', apiKey: TOKEN } }));
    }
    const e = events.get(id ?? '');
    if (!e) return Promise.resolve(reply(404, { error: { code: 'event-not-found', message: 'no' } }));
    if (sub === undefined && init.method === 'PATCH') {
      if (state.refuseWrites) return Promise.resolve(reply(400, refusal));
      Object.assign(e, body);
      const renamed = (body as { organiserName?: string }).organiserName;
      if (renamed !== undefined) for (const other of events.values()) if (other.organiserId === e.organiserId) other.organiserName = renamed;
      return Promise.resolve(reply(200, { event: e }));
    }
    if (sub === undefined && init.method === 'DELETE') {
      events.delete(e.eventId);
      return Promise.resolve(reply(204));
    }
    if (sub === 'keys' && init.method === 'POST') {
      e.keys.push({ keyId: `key_${e.keys.length + 1}`, createdAt: '2027-01-02T00:00:00.000Z', revokedAt: null });
      return Promise.resolve(reply(201, { keyId: `key_${e.keys.length}`, apiKey: TOKEN }));
    }
    if (sub === 'keys' && init.method === 'DELETE') {
      const k = e.keys.find((x) => x.keyId === keyId);
      if (k) k.revokedAt = '2027-01-03T00:00:00.000Z';
      return Promise.resolve(reply(204));
    }
    if (sub === 'image' && init.method === 'PUT') {
      e.imageUrl = `/public/events/${e.eventId}/image?v=1`;
      return Promise.resolve(reply(200, { imageUrl: e.imageUrl }));
    }
    if (sub === 'image' && init.method === 'DELETE') {
      e.imageUrl = null;
      return Promise.resolve(reply(204));
    }
    return Promise.resolve(reply(404, { error: { code: 'event-not-found', message: 'no' } }));
  };
  return { fetch, calls, state, events, mutations: () => calls.filter((c) => c.method !== 'GET') };
}

async function signIn(fetch: AdminFetch, user = userEvent.setup()) {
  render(<AdminPage fetch={fetch} />);
  await user.type(screen.getByLabelText('Password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

const card = (name: string) => screen.getByRole('article', { name });

describe('before and around the password', () => {
  it('sends nothing before a password is entered', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    render(<AdminPage fetch={service.fetch} />);
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }));
    expect(service.calls).toEqual([]);
    expect(screen.queryByText('Jarní slalom')).toBeNull();
  });

  it('sends the password as X-Master-Key and keeps it out of storage and the address', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const href = window.location.href;
    await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(service.calls[0]).toMatchObject({ method: 'GET', path: '/admin/v1/events', headers: { 'X-Master-Key': PASSWORD } });
    expect(service.calls.every((c) => !c.path.includes(encodeURIComponent(PASSWORD)) && !c.path.includes(PASSWORD))).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(window.location.href).toBe(href);
    expect(JSON.stringify([localStorage, sessionStorage].map((s) => ({ ...s })))).not.toContain(PASSWORD);
  });

  it('shows "wrong password" from the first 401 and nothing of the page behind it', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    render(<AdminPage fetch={service.fetch} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Password'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('wrong password')).toBeInTheDocument();
    expect(service.calls).toHaveLength(1);
    expect(screen.queryByText('Jarní slalom')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create event' })).toBeNull();
  });

  it('a 401 later on takes the page away again', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    service.state.rejectAll = true;
    await user.click(within(card('Jarní slalom')).getByRole('button', { name: 'Issue key' }));
    expect(await screen.findByText('wrong password')).toBeInTheDocument();
    expect(screen.queryByText('Jarní slalom')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('creating an event and its token', () => {
  it('creates the event, shows the token once, and nothing of it after the dialog is closed', async () => {
    const service = fakeService([]);
    const user = await signIn(service.fetch);
    await user.click(await screen.findByRole('button', { name: 'Create event' }));
    await user.type(screen.getByLabelText('Organiser'), 'TJ Example');
    await user.type(screen.getByLabelText('Name'), 'Example slalom');
    await user.type(screen.getByLabelText('Subtitle'), 'Czech Cup');
    await user.type(screen.getByLabelText('Venue'), 'Example canal');
    await user.type(screen.getByLabelText('Facility'), 'Course 1');
    await user.type(screen.getByLabelText('Start date'), '2027-04-03');
    await user.type(screen.getByLabelText('End date'), '2027-04-04');
    await user.selectOptions(screen.getByLabelText('Birth dates'), 'none');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    const dialog = await screen.findByRole('dialog', { name: 'Event created' });
    expect(within(dialog).getByText(TOKEN)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(service.mutations()).toHaveLength(1);
    expect(service.mutations()[0]).toMatchObject({
      method: 'POST',
      path: '/admin/v1/events',
      body: {
        organiserName: 'TJ Example',
        name: 'Example slalom',
        details: { subtitle: 'Czech Cup', venue: 'Example canal', facility: 'Course 1', startDate: '2027-04-03', endDate: '2027-04-04' },
        birthDatePublication: 'none',
      },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(await screen.findByRole('article', { name: 'Example slalom' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it('shows a key issued later the same way, once', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.click(within(card('Jarní slalom')).getByRole('button', { name: 'Issue key' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(TOKEN)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(within(await screen.findByRole('article', { name: 'Jarní slalom' })).getByText('key_2')).toBeInTheDocument();
  });

  it('lists keys by keyId and never in clear, whatever the answer carries', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    service.state.leakKeysInList = true;
    await signIn(service.fetch);
    const article = await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(within(article).getByText('key_1')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('LEAKED_KEY');
  });
});

describe('the list and the changes', () => {
  it('shows state, dates, last push and revoked keys of every event', async () => {
    const service = fakeService([
      adminEvent('evt_a', 'Jarní slalom', { status: 'live', lastPushAt: '2027-04-03T10:15:00.000Z', keys: [{ keyId: 'key_old', createdAt: '2027-01-01T00:00:00.000Z', revokedAt: '2027-02-01T00:00:00.000Z' }] }),
      adminEvent('evt_b', 'Letní slalom'),
    ]);
    await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(within(a).getByText('live', { selector: 'span' })).toBeInTheDocument();
    expect(within(a).getByText(/2027-04-03 to 2027-04-04/)).toBeInTheDocument();
    expect(within(a).getByText(/2027-04-03T10:15/)).toBeInTheDocument();
    expect(within(a).getByText('key_old').closest('li')).toHaveTextContent(/revoked/);
    expect(within(card('Letní slalom')).getByText(/no push yet/)).toBeInTheDocument();
  });

  it('changes the name and the details', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    const name = within(a).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Jarní slalom 2027');
    await user.click(within(a).getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('article', { name: 'Jarní slalom 2027' });
    expect(service.mutations()[0]).toMatchObject({
      method: 'PATCH',
      path: '/admin/v1/events/evt_a',
      body: { name: 'Jarní slalom 2027', details: { venue: 'Test canal', startDate: '2027-04-03', endDate: '2027-04-04' } },
    });
  });

  it('sets a state without asking, except official', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.selectOptions(within(a).getByLabelText('State'), 'live');
    await user.click(within(a).getByRole('button', { name: 'Set state' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]).toMatchObject({ method: 'PATCH', body: { status: 'live' } });
  });
});

describe('the image', () => {
  const png = (bytes: number, type = 'image/png') => new File([new Uint8Array(bytes)], 'logo', { type });

  it('refuses an image over the limit and one of another type before the transport', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = userEvent.setup({ applyAccept: false });
    await signIn(service.fetch, user);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.upload(within(a).getByLabelText('Image'), png(IMAGE_LIMIT + 1));
    expect(await within(a).findByText(/at most 512 KiB/)).toBeInTheDocument();
    await user.upload(within(a).getByLabelText('Image'), png(10, 'image/gif'));
    expect(await within(a).findByText(/PNG, JPEG or WebP/)).toBeInTheDocument();
    expect(service.mutations()).toEqual([]);
  });

  it('sends an image at the limit with its type and shows the served one', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = userEvent.setup();
    await signIn(service.fetch, user);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    const file = png(IMAGE_LIMIT);
    await user.upload(within(a).getByLabelText('Image'), file);
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]).toMatchObject({ method: 'PUT', path: '/admin/v1/events/evt_a/image', headers: { 'Content-Type': 'image/png' } });
    expect(service.mutations()[0]?.body).toBe(file);
    const shown = await within(card('Jarní slalom')).findByRole('img');
    expect(shown).toHaveAttribute('src', '/public/events/evt_a/image?v=1');
  });

  it('removes the image', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom', { imageUrl: '/public/events/evt_a/image?v=3' })]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.click(within(a).getByRole('button', { name: 'Remove image' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]).toMatchObject({ method: 'DELETE', path: '/admin/v1/events/evt_a/image' });
    await waitFor(() => expect(within(card('Jarní slalom')).queryByRole('img')).toBeNull());
  });
});

describe('the destructive steps', () => {
  const setup = async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom', { keys: [{ keyId: 'key_1', createdAt: '2027-01-01T00:00:00.000Z', revokedAt: null }] })]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    return { service, user, a };
  };

  it('deletes only after a confirmation that names the event', async () => {
    const { service, user, a } = await setup();
    await user.click(within(a).getByRole('button', { name: 'Delete event' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Jarní slalom');
    expect(service.mutations()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(service.mutations()).toEqual([]);
    await user.click(within(a).getByRole('button', { name: 'Delete event' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]).toMatchObject({ method: 'DELETE', path: '/admin/v1/events/evt_a' });
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Jarní slalom' })).toBeNull());
  });

  it('revokes a key only after a confirmation that names the event and the key', async () => {
    const { service, user, a } = await setup();
    await user.click(within(a).getByRole('button', { name: 'Revoke key_1' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Jarní slalom');
    expect(dialog).toHaveTextContent('key_1');
    expect(service.mutations()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]).toMatchObject({ method: 'DELETE', path: '/admin/v1/events/evt_a/keys/key_1' });
  });

  it('sets official only after a confirmation', async () => {
    const { service, user, a } = await setup();
    await user.selectOptions(within(a).getByLabelText('State'), 'official');
    await user.click(within(a).getByRole('button', { name: 'Set state' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Jarní slalom');
    expect(service.mutations()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(service.mutations()).toEqual([]);
    await user.click(within(a).getByRole('button', { name: 'Set state' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]).toMatchObject({ method: 'PATCH', body: { status: 'official' } });
  });
});

describe('details need both dates (#349)', () => {
  const undated = () => adminEvent('evt_a', 'Jarní slalom', { details: { state: 'not-yet' } as AdminEvent['details'] });

  it('says at once that a subtitle, venue or facility needs both dates, and sends nothing of it', async () => {
    const service = fakeService([undated()]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(within(a).queryByText(/both dates/)).toBeNull();
    await user.type(within(a).getByLabelText('Subtitle'), 'Hlavní závod');
    expect(within(a).getByText(/both dates/)).toBeInTheDocument();
    expect(within(a).getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(service.mutations()).toEqual([]);
  });

  it('sends the details once both dates are typed', async () => {
    const service = fakeService([undated()]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.type(within(a).getByLabelText('Subtitle'), 'Hlavní závod');
    await user.type(within(a).getByLabelText('Start date'), '2027-04-03');
    await user.type(within(a).getByLabelText('End date'), '2027-04-04');
    expect(within(a).queryByText(/both dates/)).toBeNull();
    await user.click(within(a).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]!.body).toMatchObject({ details: { subtitle: 'Hlavní závod', startDate: '2027-04-03', endDate: '2027-04-04' } });
  });

  it('says the same in the create form and does not send what it would drop', async () => {
    const service = fakeService([]);
    const user = await signIn(service.fetch);
    await user.click(await screen.findByRole('button', { name: 'Create event' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Organiser'), 'TJ Test');
    await user.type(within(dialog).getByLabelText('Name'), 'Nový');
    await user.type(within(dialog).getByLabelText('Venue'), 'Canal');
    expect(within(dialog).getByText(/both dates/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Create' })).toBeDisabled();
  });
});

describe('the eventId (#349)', () => {
  it('is on the card of every event', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom'), adminEvent('evt_b', 'Letní slalom')]);
    await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(within(card('Jarní slalom')).getByText('evt_a')).toBeInTheDocument();
    expect(within(card('Letní slalom')).getByText('evt_b')).toBeInTheDocument();
  });
});

describe('the organiser and the birth-date setting (#356)', () => {
  it('creates an event under an existing organiser: its id is sent, nothing typed as a new name', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom', { organiserId: 'org_7', organiserName: 'TJ Praha' })]);
    const user = await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.click(screen.getByRole('button', { name: 'Create event' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Same organiser as'), 'org_7');
    expect(within(dialog).queryByLabelText('Organiser')).toBeNull();
    await user.type(within(dialog).getByLabelText('Name'), 'Letní slalom');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await screen.findByRole('dialog', { name: 'Event created' });
    expect(service.mutations()).toHaveLength(1);
    expect(service.mutations()[0]!.body).toMatchObject({ organiserId: 'org_7', organiserName: 'TJ Praha', name: 'Letní slalom' });
    expect(Object.keys(service.mutations()[0]!.body as object)).not.toContain('details');
    // Both events read under the one organiser.
    expect(within(card('Jarní slalom')).getByText('TJ Praha')).toBeInTheDocument();
    expect(within(await screen.findByRole('article', { name: 'Letní slalom' })).getByText('TJ Praha')).toBeInTheDocument();
  });

  it('without a choice a new organiser is typed and no organiserId is sent', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    await user.click(screen.getByRole('button', { name: 'Create event' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Organiser'), 'TJ Nový');
    await user.type(within(dialog).getByLabelText('Name'), 'Podzimní slalom');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await screen.findByRole('dialog', { name: 'Event created' });
    const body = service.mutations()[0]!.body as Record<string, unknown>;
    expect(body.organiserName).toBe('TJ Nový');
    expect(body).not.toHaveProperty('organiserId');
  });

  it('renames the organiser from a card and shows it on every event of the organiser after the read', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom'), adminEvent('evt_b', 'Letní slalom')]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    const organiser = within(a).getByLabelText('Organiser');
    await user.clear(organiser);
    await user.type(organiser, 'TJ Přejmenovaná');
    await user.click(within(a).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(within(card('Letní slalom')).getByText('TJ Přejmenovaná')).toBeInTheDocument());
    expect(service.mutations()[0]).toMatchObject({ method: 'PATCH', path: '/admin/v1/events/evt_a', body: { organiserName: 'TJ Přejmenovaná' } });
  });

  it('sends a changed birth-date setting and shows what the next read answered', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(within(a).getByLabelText('Birth dates')).toHaveValue('year');
    await user.selectOptions(within(a).getByLabelText('Birth dates'), 'full');
    await user.click(within(a).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(service.mutations()).toHaveLength(1));
    expect(service.mutations()[0]!.body).toMatchObject({ birthDatePublication: 'full' });
    expect(service.mutations()[0]!.body).not.toHaveProperty('organiserName');
    await waitFor(() => expect(service.calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    await waitFor(() => expect(within(card('Jarní slalom')).getByLabelText('Birth dates')).toHaveValue('full'));
  });

  it('shows the reason of a refused change and the setting the service still holds', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom')]);
    const user = await signIn(service.fetch);
    const a = await screen.findByRole('article', { name: 'Jarní slalom' });
    service.state.refuseWrites = true;
    await user.selectOptions(within(a).getByLabelText('Birth dates'), 'none');
    await user.click(within(a).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/validation-failed/)).toHaveTextContent(/organiserName: empty/);
    expect(screen.getByText(/validation-failed/)).toHaveTextContent(/does not match the resource/);
    // No second read was taken, so the card still shows what was last read, not the unsaved word.
    expect(service.calls.filter((c) => c.method === 'GET')).toHaveLength(1);
  });
});

describe('what the page does not hide (#365)', () => {
  it('shows on the sign-in form why a sign-in failed for a reason other than the password', async () => {
    const fetch: AdminFetch = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve(null) });
    await signIn(fetch);
    expect(await screen.findByText('The service refused the request (500).')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('shows the State of the event as the newest read gives it', async () => {
    const service = fakeService([adminEvent('evt_a', 'Jarní slalom'), adminEvent('evt_b', 'Podzimní slalom')]);
    const user = await signIn(service.fetch);
    await screen.findByRole('article', { name: 'Jarní slalom' });
    expect(within(card('Jarní slalom')).getByLabelText('State')).toHaveValue('upcoming');
    service.events.get('evt_a')!.status = 'live'; // changed by the server's own rules, not from this page
    await user.click(within(card('Podzimní slalom')).getByRole('button', { name: 'Issue key' })); // any change re-reads the list
    await waitFor(() => expect(within(card('Jarní slalom')).getByLabelText('State')).toHaveValue('live'));
  });

  it('says it could not load when the list is not answered within the read limit', async () => {
    const clock = createTestClock({ now: 0 });
    const hang: AdminFetch = () => new Promise(() => {});
    render(
      <ClockProvider clock={clock}>
        <AdminPage fetch={hang} />
      </ClockProvider>,
    );
    const user = userEvent.setup({ advanceTimers: (ms) => clock.advance(ms) });
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    act(() => clock.advance(READ_TIMEOUT_MS));
    expect(await screen.findByText('The service did not answer.')).toBeInTheDocument();
  });
});
