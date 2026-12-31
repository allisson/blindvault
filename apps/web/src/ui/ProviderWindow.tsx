import {
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useRef,
  useSyncExternalStore,
} from 'react';

import { type VaultController } from '../app/controller';
import {
  type AskedCard,
  type NotSaved,
  type ProviderFlow,
  type ProviderState,
  type Unbound,
} from '../app/provider-flow';
import { type Caller } from '../platform/android-provider';
import { useMessages } from '../i18n/context';
import { type Messages, format, roleName } from '../i18n/messages';
import { Brand, Button, Card, Field, LiveNotice, Notice, TARGET } from './components';
import { ConfirmRequest, FACTS, Row } from './Confirm';
import { SaveOffer } from './SaveOffer';
import { Unlock } from './Start';

/** A login, a card or an identity of the window's lists. */
const ENTRY = `${TARGET} flex w-full flex-col items-start rounded-control bg-raised p-2 text-start text-copy disabled:opacity-50`;

/** Why an app's domain does not bind it (§7.4, D303). */
function why(m: Messages, unbound: Unbound): string | undefined {
  switch (unbound.binding) {
    case 'unbound':
      return m.confirm.unboundNone;
    case 'redirect':
      return m.confirm.unboundRedirect;
    case 'network':
      return m.confirm.unboundNetwork;
    case undefined:
      return undefined;
  }
}

/** Why the window saves nothing (§8, D375). */
function notSaved(m: Messages, why: NotSaved): string {
  switch (why) {
    case 'unclear':
      return m.popup.unclear;
    case 'no-login':
      return m.popup.noLogin;
    case 'saved':
      return m.popup.alreadySaved;
    case 'read-only':
      return m.confirm.saveReadOnly;
  }
}

/**
 * The Android provider window (android.md §7.1, D301, D303): the unlock, then who asks and the user's
 * tap. It offers no way to replace or erase the vault, which is the main window's work.
 */
export function ProviderWindow({
  controller,
  flow,
}: {
  readonly controller: VaultController;
  readonly flow: ProviderFlow;
}) {
  const m = useMessages();
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const status = useSyncExternalStore(controller.subscribe, controller.getStatus);
  /** The card last tapped: the focus returns to it from the confirmation. */
  const tapped = useRef<string>(undefined);
  const browser = (
    <Button
      variant="secondary"
      onClick={() => {
        flow.choose({ choice: 'browser' });
      }}
    >
      {m.confirm.browser}
    </Button>
  );
  const cancel = (
    <Button
      variant="quiet"
      onClick={() => {
        flow.choose({ choice: 'cancel' });
      }}
    >
      {m.confirm.cancel}
    </Button>
  );
  switch (state.kind) {
    case 'loading':
      return <Card title={m.app.name}>{m.start.starting}</Card>;
    case 'binding':
      return <Card title={m.app.name}>{format(m.confirm.binding, { domain: state.domain })}</Card>;
    case 'unbound': {
      const reason = why(m, state.unbound);
      return (
        <Card title={m.app.name}>
          <p className="text-copy" data-testid="provider-unbound">
            {format(m.confirm.unbound, {
              app: state.packageName,
              domain: state.unbound.domains.join(', '),
            })}
          </p>
          {reason === undefined ? null : <p className="text-sm text-muted">{reason}</p>}
          {browser}
          {cancel}
        </Card>
      );
    }
    case 'ended':
      return <Card title={m.app.name}>{m.confirm.ended}</Card>;
    case 'no-vault':
      return (
        <Card title={m.app.name}>
          <p className="text-copy">{m.confirm.noVault}</p>
          {cancel}
        </Card>
      );
    case 'unlock':
      // Inside the card, which fills the screen: below it, Cancel would be out of sight.
      return (
        <Unlock controller={controller} working={status.kind === 'unlocking'}>
          {cancel}
        </Unlock>
      );
    case 'confirm':
      return (
        <main
          data-testid="provider"
          className="flex min-h-dvh flex-col gap-3 bg-surface p-4 text-fg"
        >
          <header>
            <Brand />
          </header>
          <ConfirmRequest
            state={state.state}
            app={state.app}
            busy={state.busy}
            choose={(choice) => {
              flow.choose(choice);
            }}
          />
          {state.note === undefined ? null : <Notice>{m.confirm.failed}</Notice>}
        </main>
      );
    case 'password':
      return (
        <Password state={state} flow={flow}>
          {browser}
          {cancel}
        </Password>
      );
    case 'card':
      return state.asked ? (
        <ConfirmCard caller={state.caller} asked={state.asked} flow={flow}>
          {cancel}
        </ConfirmCard>
      ) : (
        <Cards state={state} flow={flow} tapped={tapped}>
          {browser}
          {cancel}
        </Cards>
      );
    case 'identity':
      return (
        <Identities state={state} flow={flow}>
          {browser}
          {cancel}
        </Identities>
      );
    case 'save':
      return (
        <main data-testid="provider" className="flex min-h-dvh flex-col bg-surface text-fg">
          <header className="px-4 pt-4">
            <Brand />
          </header>
          <SaveOffer
            offer={state.offer}
            reveal={() => Promise.resolve(flow.revealed())}
            save={(target) => flow.save(target)}
            refuse={() => {
              flow.choose({ choice: 'cancel' });
            }}
          />
          <div className="px-4 pb-4">
            <LiveNotice>{state.failed ? m.popup.saveFailed : undefined}</LiveNotice>
          </div>
        </main>
      );
    case 'not-saved':
      return (
        <Asking title={m.confirm.notSavedTitle} caller={state.caller}>
          <p className="text-copy" data-testid="provider-not-saved">
            {notSaved(m, state.why)}
          </p>
          <Button
            variant="secondary"
            onClick={() => {
              flow.choose({ choice: 'cancel' });
            }}
          >
            {m.confirm.close}
          </Button>
        </Asking>
      );
  }
}

/** The provider window's frame: the brand, then who asks under `title`. */
function Asking({
  title,
  caller,
  heading,
  children,
}: {
  readonly title: string;
  readonly caller: Caller;
  readonly heading?: Ref<HTMLHeadingElement>;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  return (
    <main data-testid="provider" className="flex min-h-dvh flex-col gap-3 bg-surface p-4 text-fg">
      <header>
        <Brand />
      </header>
      <h1 ref={heading} tabIndex={-1} className="text-title break-words outline-none">
        {title}
      </h1>
      <dl className={FACTS}>
        {caller.kind === 'app' ? (
          <Row label={m.confirm.app}>{caller.packageName}</Row>
        ) : (
          <Row label={m.confirm.site}>{caller.origin}</Row>
        )}
      </dl>
      {children}
    </main>
  );
}

/** A card's autofill request (§8, D371): the cards that can fill the form, the focus on the one just `tapped`. */
function Cards({
  state,
  flow,
  tapped,
  children,
}: {
  readonly state: Extract<ProviderState, { kind: 'card' }>;
  readonly flow: ProviderFlow;
  readonly tapped: RefObject<string | undefined>;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-card="${tapped.current ?? ''}"]`)?.focus();
  }, [tapped]);
  return (
    <Asking title={m.confirm.cardsTitle} caller={state.caller}>
      {state.cards.length === 0 ? (
        <p className="text-copy">{m.confirm.noCards}</p>
      ) : (
        <ul ref={list} className="flex flex-col gap-1">
          {state.cards.map((c) => (
            <li key={c.itemId}>
              <button
                type="button"
                className={ENTRY}
                data-card={c.itemId}
                onClick={() => {
                  tapped.current = c.itemId;
                  flow.askCard(c.itemId);
                }}
              >
                <span className="font-medium break-words">{c.title}</span>
                {c.last4 === undefined ? null : (
                  <span className="text-xs text-muted">
                    {format(m.popup.ending, { digits: c.last4 })}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </Asking>
  );
}

/** An identity's autofill request (§8, D371): a tap fills, so each names beforehand what stays empty. */
function Identities({
  state,
  flow,
  children,
}: {
  readonly state: Extract<ProviderState, { kind: 'identity' }>;
  readonly flow: ProviderFlow;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  return (
    <Asking title={m.confirm.identitiesTitle} caller={state.caller}>
      {state.identities.length === 0 ? (
        <p className="text-copy">{m.confirm.noIdentities}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {state.identities.map(({ identity, left }) => (
            <li key={identity.itemId}>
              <button
                type="button"
                className={ENTRY}
                onClick={() => {
                  flow.pickIdentity(identity.itemId);
                }}
              >
                <span className="font-medium break-words">{identity.title}</span>
                {left.length === 0 ? null : (
                  <span className="text-xs text-muted">
                    {format(m.confirm.staysEmpty, {
                      fields: left.map((role) => roleName(m, 'identity', role)).join(', '),
                    })}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </Asking>
  );
}

/** The step no setting turns off: who gets the card, its last four digits and what stays empty (§8, D371). */
function ConfirmCard({
  caller,
  asked,
  flow,
  children,
}: {
  readonly caller: Caller;
  readonly asked: AskedCard;
  readonly flow: ProviderFlow;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const { card, left } = asked;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const app = caller.kind === 'app';
  return (
    <Asking
      title={format(m.popup.cardTitle, {
        site: app ? caller.packageName : new URL(caller.origin).host,
      })}
      caller={caller}
      heading={heading}
    >
      <p className="flex flex-col text-copy" data-testid="provider-card">
        <span className="font-medium break-words">{card.title}</span>
        {card.last4 === undefined ? null : (
          <span className="text-sm text-muted">
            {format(m.popup.ending, { digits: card.last4 })}
          </span>
        )}
      </p>
      <p className="text-sm text-muted">{app ? m.confirm.cardIntroApp : m.popup.cardIntro}</p>
      {left.length === 0 ? null : (
        <Notice>
          {format(m.confirm.staysEmpty, {
            fields: left.map((role) => roleName(m, 'card', role)).join(', '),
          })}
        </Notice>
      )}
      <Button
        onClick={() => {
          flow.confirmCard();
        }}
      >
        {m.popup.fill}
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          flow.askCard(undefined);
        }}
      >
        {m.confirm.otherCard}
      </Button>
      {children}
    </Asking>
  );
}

/**
 * A password or autofill request (§7.6, §8, D303, D371): who asks, the logins it may get, and the user's tap on one. An
 * app searches the Login items; a browser sees those of its origin.
 */
function Password({
  state,
  flow,
  children,
}: {
  readonly state: Extract<ProviderState, { kind: 'password' }>;
  readonly flow: ProviderFlow;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const { caller, note } = state;
  const app = caller.kind === 'app';
  let notice: string | undefined;
  if (note === 'not-found') {
    notice = m.confirm.failed;
  } else if (note !== undefined) {
    notice =
      note.domains.length === 0
        ? m.confirm.passwordNoDomain
        : [
            format(m.confirm.passwordUnbound, {
              app: app ? caller.packageName : '',
              domains: note.domains.join(', '),
            }),
            why(m, note),
          ]
            .filter(Boolean)
            .join(' ');
  }
  return (
    <main data-testid="provider" className="flex min-h-dvh flex-col gap-3 bg-surface p-4 text-fg">
      <header>
        <Brand />
      </header>
      <h1 className="text-title">{state.fill ? m.confirm.fillTitle : m.confirm.passwordTitle}</h1>
      <dl className={FACTS}>
        {app ? (
          <Row label={m.confirm.app}>{caller.packageName}</Row>
        ) : (
          <Row label={m.confirm.site}>{caller.origin}</Row>
        )}
      </dl>
      {app ? (
        <Field
          label={m.confirm.search}
          type="search"
          value={state.query}
          onChange={(e) => {
            flow.search(e.target.value);
          }}
        />
      ) : null}
      {state.logins.length === 0 ? (
        <p className="text-copy">{state.fill ? m.confirm.noFill : m.confirm.noLogins}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {state.logins.map((l) => (
            <li key={l.itemId}>
              <button
                type="button"
                disabled={state.busy}
                className={ENTRY}
                onClick={() => {
                  void flow.pick(l.itemId);
                }}
              >
                <span className="font-medium break-words">{l.title}</span>
                {l.userName === undefined ? null : (
                  <span className="text-xs text-muted break-all">{l.userName}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <LiveNotice>{notice}</LiveNotice>
      {children}
    </main>
  );
}
