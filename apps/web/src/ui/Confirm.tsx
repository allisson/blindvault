import { type ReactNode, useCallback, useEffect, useId, useState } from 'react';

import { armAfterDelay } from '../app/input-delay';
import { confirmChoice, confirmDetails } from '../extension/confirm-client';
import { type PopupRuntime, openHost } from '../extension/popup-client';
import { type ConfirmChoice, type ConfirmState } from '../extension/rpc';
import { useMessages } from '../i18n/context';
import { format } from '../i18n/messages';
import { Brand, Button, Notice, TARGET } from './components';
import { Icon } from './icons';

/** The facts of a request, a label beside each value, in a card (D316). */
export const FACTS =
  'grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-card border border-line bg-raised px-4 py-3 text-copy';

/** The window's actions, at its foot: each the window's width. */
const FOOT = 'mt-auto flex flex-col gap-2 [&>button]:w-full';

/**
 * The passkey confirmation window (extension.md §7.4, D268, D289): a page of the extension's origin,
 * which the site can neither cover nor click. It shows the request the session host holds under
 * its token and sends the user's choice; the click on Confirm is the user presence. It holds no key.
 */
export function Confirm({
  runtime,
  token,
  close,
}: {
  readonly runtime: PopupRuntime;
  readonly token: string;
  readonly close: () => void;
}) {
  const m = useMessages();
  const [state, setState] = useState<ConfirmState | 'ended' | 'loading'>('loading');
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void confirmDetails(runtime, token).then((result) => {
      if (typeof result === 'object') setState(result);
      else if (result === 'not-found') setState('ended');
      else setNote(m.confirm.failed);
    });
  }, [runtime, token, m]);

  useEffect(load, [load]);

  const choose = (choice: ConfirmChoice) => {
    setBusy(true);
    void confirmChoice(runtime, token, choice).then((result) => {
      setBusy(false);
      // The session host closes the window once the request ends; this covers a refused close.
      if (result === true) close();
      else if (result === 'not-found') setState('ended');
      else if (result === 'locked') load();
      else setNote(m.confirm.failed);
    });
  };

  let body: ReactNode = null;
  if (state === 'ended') {
    body = (
      <>
        <section className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <span className="grid size-12 place-items-center rounded-card bg-subtle text-muted">
            <Icon name="clock" className="size-6!" />
          </span>
          <h1 className="text-title">{m.confirm.ended}</h1>
        </section>
        <div className={FOOT}>
          <Button variant="secondary" onClick={close}>
            {m.confirm.close}
          </Button>
        </div>
      </>
    );
  } else if (state !== 'loading' && state.kind === 'locked') {
    // The locked state carries no request (§7.4): the window says so, and comes back with it.
    body = (
      <>
        <section className="flex flex-col items-center gap-2 rounded-card bg-subtle px-4 py-6 text-center">
          <Icon name="lock" className="size-6! text-muted" />
          <h1 className="text-title">{m.confirm.lockedTitle}</h1>
          <p className="text-sm text-muted">{m.confirm.locked}</p>
        </section>
        <div className={FOOT}>
          <Button
            variant="primary"
            className="inline-flex items-center justify-center gap-2"
            onClick={() => {
              void openHost(runtime);
            }}
          >
            <Icon name="external-link" />
            {m.confirm.unlock}
          </Button>
          <Others busy={busy} choose={choose} />
        </div>
      </>
    );
  } else if (state !== 'loading') {
    body = <ConfirmRequest state={state} busy={busy} choose={choose} />;
  }

  return (
    <main data-testid="confirm" className="flex min-h-dvh flex-col gap-3 bg-surface p-4 text-fg">
      <header>
        <Brand />
      </header>
      {body}
      {note === undefined ? null : <Notice>{note}</Notice>}
    </main>
  );
}

/** Another authenticator and Cancel, under Confirm. */
function Others({
  busy,
  choose,
  lead = false,
}: {
  readonly busy: boolean;
  readonly choose: (choice: ConfirmChoice) => void;
  readonly lead?: boolean;
}) {
  const m = useMessages();
  return (
    <>
      <Button
        variant={lead ? 'primary' : 'secondary'}
        disabled={busy}
        onClick={() => {
          choose({ choice: 'browser' });
        }}
      >
        {m.confirm.browser}
      </Button>
      <Button
        variant="quiet"
        disabled={busy}
        onClick={() => {
          choose({ choice: 'cancel' });
        }}
      >
        {m.confirm.cancel}
      </Button>
    </>
  );
}

/**
 * A get or create waiting for the user (extension.md §7.4): who asks, the passkeys or the items to
 * save in, Confirm, another authenticator and Cancel. Shared by the extension's confirmation window
 * and the Android provider window (android.md §7.1); the click on Confirm is the user presence.
 */
export function ConfirmRequest({
  state,
  app,
  busy,
  choose,
}: {
  readonly state: Exclude<ConfirmState, { kind: 'locked' }>;
  /** An Android app's package, shown in place of the site (android.md §7.5, D303). */
  readonly app?: string | undefined;
  readonly busy: boolean;
  readonly choose: (choice: ConfirmChoice) => void;
}) {
  const m = useMessages();
  const [picked, setPicked] = useState<string>();
  // Confirm waits a moment after the request shows and after each focus (P-02).
  const [armed, setArmed] = useState(false);
  useEffect(() => armAfterDelay(window, setArmed), []);
  const frame =
    app === undefined && state.topOrigin !== undefined ? (
      <Notice tone="warning" icon="app-window">
        {format(m.confirm.frame, { origin: state.topOrigin })}
      </Notice>
    ) : null;
  // An app reaches this only once its rpId's assetlinks.json binds it (android.md §7.4, D303).
  const bound =
    app === undefined ? null : (
      <Notice tone="success" icon="check">
        <span data-testid="provider-bound">{format(m.confirm.bound, { domain: state.rpId })}</span>
      </Notice>
    );
  if (state.kind === 'get') {
    const chosen = picked ?? state.passkeys[0]?.credentialId;
    return (
      <>
        <h1 className="text-title">{m.confirm.getTitle}</h1>
        <Origins state={state} app={app} />
        {frame}
        {bound}
        {state.passkeys.length === 0 ? (
          <Notice icon="info">{format(m.confirm.none, { rpId: state.rpId })}</Notice>
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-label text-muted">{m.confirm.choose}</legend>
            {state.passkeys.map((p) => (
              <Choice
                key={p.credentialId}
                name="passkey"
                checked={chosen === p.credentialId}
                onChange={() => {
                  setPicked(p.credentialId);
                }}
                title={p.title}
                detail={p.userName}
              />
            ))}
          </fieldset>
        )}
        <div className={FOOT}>
          {/* With no passkey, Confirm could do nothing: another authenticator leads (D313). */}
          {chosen === undefined ? null : (
            <Button
              variant="primary"
              disabled={busy || !armed}
              onClick={() => {
                choose({ choice: 'use', credentialId: chosen });
              }}
              data-testid="confirm-use"
            >
              {m.confirm.confirm}
            </Button>
          )}
          <Others busy={busy} choose={choose} lead={chosen === undefined} />
        </div>
      </>
    );
  }
  // The item that already holds the replaced passkey first, so Confirm does not duplicate it (D314).
  const target = picked ?? state.holder ?? 'new';
  return (
    <>
      <h1 className="text-title">{m.confirm.createTitle}</h1>
      <Origins state={state} app={app}>
        <Row label={m.confirm.user}>
          {state.displayName === '' || state.displayName === state.userName
            ? state.userName
            : `${state.displayName} (${state.userName})`}
        </Row>
      </Origins>
      {frame}
      {bound}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-label text-muted">{m.confirm.saveIn}</legend>
        {state.items.map((item) => (
          <Choice
            key={item.itemId}
            name="target"
            checked={target === item.itemId}
            onChange={() => {
              setPicked(item.itemId);
            }}
            title={item.title}
            detail={item.username}
          />
        ))}
        <Choice
          name="target"
          checked={target === 'new'}
          onChange={() => {
            setPicked('new');
          }}
          title={m.confirm.newItem}
          detail={state.rpName === '' ? state.rpId : state.rpName}
        />
      </fieldset>
      {state.replaces ? (
        <Notice tone="warning" icon="triangle-alert">
          {m.confirm.replaces}
        </Notice>
      ) : null}
      <div className={FOOT}>
        <Button
          variant="primary"
          disabled={busy || !armed}
          onClick={() => {
            choose(target === 'new' ? { choice: 'save-new' } : { choice: 'save', itemId: target });
          }}
          data-testid="confirm-save"
        >
          {m.confirm.confirm}
        </Button>
        <Others busy={busy} choose={choose} />
      </div>
    </>
  );
}

/**
 * The site's origin as the browser reported it and the `rpId`; for an Android app, its package in
 * place of the site. A frame's top origin is a warning under them.
 */
function Origins({
  state,
  app,
  children,
}: {
  readonly state: Exclude<ConfirmState, { kind: 'locked' }>;
  readonly app?: string | undefined;
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  return (
    <dl className={FACTS}>
      {app === undefined ? (
        <Row label={m.confirm.site}>
          <span data-testid="confirm-origin">{state.origin}</span>
        </Row>
      ) : (
        <Row label={m.confirm.app}>
          <span data-testid="confirm-app">{app}</span>
        </Row>
      )}
      <Row label={m.confirm.rpId}>{state.rpId}</Row>
      {children}
    </dl>
  );
}

/** One fact of a `FACTS` card: its label, then its value. */
export function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 font-semibold break-all">{children}</dd>
    </>
  );
}

/** One of the items to pick, with its user name under its title. */
export function Choice({
  name,
  checked,
  onChange,
  title,
  detail,
}: {
  readonly name: string;
  readonly checked: boolean;
  readonly onChange: () => void;
  readonly title: string;
  readonly detail?: string | undefined;
}) {
  const detailId = useId();
  return (
    <label
      className={`${TARGET} flex items-start gap-3 rounded-card border border-line bg-raised p-3 text-copy has-checked:border-accent has-checked:bg-accent-soft has-checked:ring-1 has-checked:ring-accent`}
    >
      <input
        type="radio"
        className="mt-1 size-4 shrink-0 accent-accent"
        name={name}
        checked={checked}
        onChange={onChange}
        aria-label={title}
        aria-describedby={detail === undefined ? undefined : detailId}
      />
      <span className="flex min-w-0 flex-col">
        <span className="font-semibold break-words">{title}</span>
        {detail === undefined ? null : (
          <span id={detailId} className="text-muted break-all">
            {detail}
          </span>
        )}
      </span>
    </label>
  );
}
