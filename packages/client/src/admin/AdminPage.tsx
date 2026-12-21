import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react';
import { Badge, Button, Card, Input, Modal, Notice, Select, useClock } from '@czechcanoe/rvp-design-system';
import type { AdminEvent, EventStatus } from '@opencanoetiming/c123-contract';
import { createAdminApi, type AdminFetch, type AdminResult } from './adminApi';
import {
  BIRTH_DATE_SETTINGS,
  canCreate,
  checkImage,
  createBody,
  detailsNeedDates,
  detailsNeedDatesText,
  emptyForm,
  formOf,
  IMAGE_TYPES,
  imageProblemText,
  organisersOf,
  type OrganiserChoice,
  patchBody,
  STATES,
  type BirthDateSetting,
  type EventForm,
} from './adminModel';
import styles from './AdminPage.module.css';

/**
 * The page for whoever holds the master password (#337): the events of the service, with their state,
 * keys and image, and the steps that create, change and delete them, all through the master routes.
 *
 * The password is typed here and kept in this component's memory only: never in storage, never in the
 * address, gone on reload. Until it is entered nothing is sent; a `401` at any time drops the page
 * back to the password with "wrong password" and nothing else of what was on screen.
 */
export function AdminPage({ fetch }: { fetch: AdminFetch }) {
  const passwordRef = useRef<string | null>(null);
  const clock = useClock();
  const api = useMemo(() => createAdminApi({ fetch, password: () => passwordRef.current, clock }), [fetch, clock]);

  const [events, setEvents] = useState<AdminEvent[] | null>(null);
  const [typed, setTyped] = useState('');
  const [loginNote, setLoginNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [token, setToken] = useState<{ title: string; apiKey: string } | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; text: string; run: () => Promise<void> } | null>(null);
  const [creating, setCreating] = useState(false);

  const lock = useCallback((note: string | null) => {
    passwordRef.current = null;
    setEvents(null);
    setToken(null);
    setConfirm(null);
    setCreating(false);
    setProblem(null);
    setLoginNote(note);
  }, []);

  /** Whether the result is one to go on with; otherwise it has been shown. */
  const accept = useCallback(
    <T,>(result: AdminResult<T>): result is Extract<AdminResult<T>, { kind: 'ok' }> => {
      if (result.kind === 'ok') {
        setProblem(null);
        return true;
      }
      if (result.kind === 'unauthorized') lock('wrong password');
      else if (result.kind === 'network') setProblem('The service did not answer.');
      else if (result.kind === 'not-found') setProblem('The event no longer exists.');
      else if (result.kind === 'failed') setProblem(`The service refused the request (${result.code ?? result.status})${result.reason ? `: ${result.reason}` : ''}.`);
      return false;
    },
    [lock],
  );

  const refresh = useCallback(async () => {
    const result = await api.list();
    if (accept(result)) setEvents(result.body.events);
  }, [api, accept]);

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    passwordRef.current = typed;
    setTyped('');
    setLoginNote(null);
    setProblem(null);
    await refresh();
  };

  if (events === null) {
    return (
      <main className={styles.page}>
        <h1>Events</h1>
        {loginNote && <Notice tone="error">{loginNote}</Notice>}
        {problem && <Notice tone="error">{problem}</Notice>}
        <form className={styles.form} onSubmit={signIn}>
          <Input label="Password" type="password" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <div>
            <Button type="submit">Sign in</Button>
          </div>
        </form>
      </main>
    );
  }

  /** A change of one event: sent, then the list read again. */
  const change = async <T,>(send: () => Promise<AdminResult<T>>): Promise<AdminResult<T>> => {
    const result = await send();
    if (accept(result)) await refresh();
    return result;
  };

  const askConfirm = (title: string, text: string, run: () => Promise<unknown>) =>
    setConfirm({
      title,
      text,
      run: async () => {
        setConfirm(null);
        await run();
      },
    });

  return (
    <main className={styles.page}>
      <div className={styles.bar}>
        <h1>Events</h1>
        <Button onClick={() => setCreating(true)}>Create event</Button>
      </div>
      {problem && <Notice tone="error">{problem}</Notice>}
      {events.length === 0 && <p>No events yet.</p>}
      {events.map((event) => (
        <EventCard
          key={event.eventId}
          event={event}
          onPatch={(body) => change(() => api.patch(event.eventId, body))}
          onSetOfficial={() =>
            askConfirm(`Set ${event.name} official?`, `"${event.name}" becomes official; only a request moves it out again.`, () =>
              change(() => api.patch(event.eventId, { status: 'official' })),
            )
          }
          onIssueKey={async () => {
            const result = await change(() => api.issueKey(event.eventId));
            if (result.kind === 'ok') setToken({ title: 'Key issued', apiKey: result.body.apiKey });
          }}
          onRevoke={(keyId) =>
            askConfirm(`Revoke ${keyId}?`, `The key ${keyId} of "${event.name}" answers 403 from then on.`, () =>
              change(() => api.revokeKey(event.eventId, keyId)),
            )
          }
          onDelete={() =>
            askConfirm(`Delete ${event.name}?`, `"${event.name}" and everything stored under it, and its keys, are removed.`, () =>
              change(() => api.remove(event.eventId)),
            )
          }
          onSetImage={(file) => change(() => api.setImage(event.eventId, file))}
          onRemoveImage={() => change(() => api.removeImage(event.eventId))}
        />
      ))}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Create event"
        showCloseButton={false}
        closeOnBackdropClick={false}
      >
        <CreateForm
          organisers={organisersOf(events)}
          onCancel={() => setCreating(false)}
          onCreate={async (form, organiser) => {
            const result = await api.create(createBody(form, organiser));
            if (!accept(result)) return;
            setCreating(false);
            setToken({ title: 'Event created', apiKey: result.body.key.apiKey });
            await refresh();
          }}
        />
      </Modal>

      <Modal
        open={token !== null}
        onClose={() => setToken(null)}
        title={token?.title}
        description="This is the only time the key is shown. Copy it now."
        showCloseButton={false}
        closeOnBackdropClick={false}
        footer={<Button onClick={() => setToken(null)}>Close</Button>}
      >
        {token && <TokenView apiKey={token.apiKey} />}
      </Modal>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm?.title}
        description={confirm?.text}
        showCloseButton={false}
        footer={
          <div className={styles.row}>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirm?.run()}>
              Confirm
            </Button>
          </div>
        }
      >
        <span />
      </Modal>
    </main>
  );
}

function TokenView({ apiKey }: { apiKey: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(apiKey).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div className={styles.form}>
      <code className={styles.token}>{apiKey}</code>
      <div>
        <Button variant="secondary" onClick={copy}>
          Copy
        </Button>
        {copied && <span className={styles.meta}> Copied.</span>}
      </div>
    </div>
  );
}

function FormFields({
  form,
  onChange,
  organiserField,
  birthDates,
}: {
  form: EventForm;
  onChange: (form: EventForm) => void;
  organiserField: boolean;
  birthDates: boolean;
}) {
  const set = (field: keyof EventForm) => (e: { target: { value: string } }) => onChange({ ...form, [field]: e.target.value });
  return (
    <div className={styles.grid}>
      {organiserField && <Input label="Organiser" value={form.organiserName} onChange={set('organiserName')} />}
      <Input label="Name" value={form.name} onChange={set('name')} />
      <Input label="Subtitle" value={form.subtitle} onChange={set('subtitle')} />
      <Input label="Venue" value={form.venue} onChange={set('venue')} />
      <Input label="Facility" value={form.facility} onChange={set('facility')} />
      <Input label="Start date" placeholder="YYYY-MM-DD" value={form.startDate} onChange={set('startDate')} />
      <Input label="End date" placeholder="YYYY-MM-DD" value={form.endDate} onChange={set('endDate')} />
      {birthDates && (
        <Select
          label="Birth dates"
          value={form.birthDatePublication}
          onChange={(e) => onChange({ ...form, birthDatePublication: e.target.value as BirthDateSetting })}
          options={BIRTH_DATE_SETTINGS.map((value) => ({ value, label: value }))}
        />
      )}
    </div>
  );
}

function CreateForm({
  organisers,
  onCancel,
  onCreate,
}: {
  organisers: OrganiserChoice[];
  onCancel: () => void;
  onCreate: (form: EventForm, organiser?: OrganiserChoice) => Promise<void>;
}) {
  const [form, setForm] = useState<EventForm>(emptyForm);
  const [organiserId, setOrganiserId] = useState('');
  const organiser = organisers.find((o) => o.organiserId === organiserId);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await onCreate(form, organiser);
    setBusy(false);
  };
  return (
    <form className={styles.form} onSubmit={submit}>
      {organisers.length > 0 && (
        <Select
          label="Same organiser as"
          value={organiserId}
          onChange={(e) => setOrganiserId(e.target.value)}
          options={[
            { value: '', label: 'New organiser' },
            ...organisers.map((o) => ({ value: o.organiserId, label: o.name })),
          ]}
        />
      )}
      <FormFields form={form} onChange={setForm} organiserField={organiser === undefined} birthDates />
      {detailsNeedDates(form, emptyForm) && <Notice tone="warn">{detailsNeedDatesText}</Notice>}
      <div className={styles.row}>
        <Button type="submit" disabled={!canCreate(form, organiser) || busy || detailsNeedDates(form, emptyForm)}>
          Create
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type CardProps = {
  event: AdminEvent;
  onPatch: (body: ReturnType<typeof patchBody> | { status: EventStatus }) => Promise<unknown>;
  onSetOfficial: () => void;
  onIssueKey: () => Promise<void>;
  onRevoke: (keyId: string) => void;
  onDelete: () => void;
  onSetImage: (file: File) => Promise<unknown>;
  onRemoveImage: () => Promise<unknown>;
};

function EventCard({ event, onPatch, onSetOfficial, onIssueKey, onRevoke, onDelete, onSetImage, onRemoveImage }: CardProps) {
  const served = formOf(event);
  const servedKey = JSON.stringify(served);
  const [edit, setEdit] = useState<{ base: string; form: EventForm }>({ base: servedKey, form: served });
  const [picked, setPicked] = useState<{ base: EventStatus; state: EventStatus }>({ base: event.status, state: event.status });
  const [imageNote, setImageNote] = useState<string | null>(null);
  // An edit started on an earlier read is dropped when the event has changed under it.
  const form = edit.base === servedKey ? edit.form : served;
  // A state picked on an earlier read is dropped when the event's state has changed under it.
  const state = picked.base === event.status ? picked.state : event.status;
  const details = event.details.state === 'known' ? event.details.value : null;
  const unsaved = detailsNeedDates(form, served);

  const pick = (file: File | undefined) => {
    if (!file) return;
    const problem = checkImage(file);
    setImageNote(problem ? imageProblemText[problem] : null);
    if (!problem) void onSetImage(file);
  };

  return (
    <article aria-label={event.name}>
      <Card>
        <div className={styles.form}>
          <div className={styles.head}>
            <span className={styles.title}>{event.name}</span>
            <Badge variant={event.status === 'live' ? 'live' : 'default'}>{event.status}</Badge>
          </div>
          <div className={styles.meta}>
            <div>
              Event id: <code>{event.eventId}</code>
            </div>
            <div>{event.organiserName}</div>
            <div>{details ? `${details.startDate} to ${details.endDate}` : 'dates not known'}</div>
            <div>Last push: {event.lastPushAt ?? 'no push yet'}</div>
          </div>

          <FormFields form={form} onChange={(next) => setEdit({ base: servedKey, form: next })} organiserField birthDates />
          {unsaved && <Notice tone="warn">{detailsNeedDatesText}</Notice>}
          <div>
            <Button onClick={() => void onPatch(patchBody(form, served))} disabled={form.name.trim() === '' || form.organiserName.trim() === '' || unsaved}>
              Save changes
            </Button>
          </div>

          <div className={styles.row}>
            <Select
              label="State"
              value={state}
              onChange={(e) => setPicked({ base: event.status, state: e.target.value as EventStatus })}
              options={STATES.map((value) => ({ value, label: value }))}
            />
            <Button
              variant="secondary"
              onClick={() => (state === 'official' ? onSetOfficial() : void onPatch({ status: state }))}
            >
              Set state
            </Button>
          </div>

          <div className={styles.form}>
            {event.imageUrl && <img className={styles.image} src={event.imageUrl} alt={`Image of ${event.name}`} />}
            <div className={styles.row}>
              <input
                type="file"
                aria-label="Image"
                accept={IMAGE_TYPES.join(',')}
                onChange={(e) => {
                  pick(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              {event.imageUrl && (
                <Button variant="secondary" onClick={() => void onRemoveImage()}>
                  Remove image
                </Button>
              )}
            </div>
            {imageNote && <Notice tone="warn">{imageNote}</Notice>}
          </div>

          <ul className={styles.keys}>
            {event.keys.map((k) => (
              <li key={k.keyId} className={styles.key}>
                <code>{k.keyId}</code>
                <span className={styles.meta}>
                  {k.revokedAt ? `revoked ${k.revokedAt}` : `created ${k.createdAt}`}
                </span>
                {!k.revokedAt && (
                  <Button variant="secondary" aria-label={`Revoke ${k.keyId}`} onClick={() => onRevoke(k.keyId)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <div className={styles.row}>
            <Button variant="secondary" onClick={() => void onIssueKey()}>
              Issue key
            </Button>
            <Button variant="danger" onClick={onDelete}>
              Delete event
            </Button>
          </div>
        </div>
      </Card>
    </article>
  );
}
