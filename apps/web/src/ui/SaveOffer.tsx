import { useEffect, useRef, useState } from 'react';

import { armAfterDelay } from '../app/input-delay';
import { type SaveOffer as Offer, USER_NAME_MAX } from '../extension/rpc';
import { useMessages } from '../i18n/context';
import { format, roleName } from '../i18n/messages';
import { Button, Field, Message, TARGET } from './components';
import { Choice } from './Confirm';
import { Icon } from './icons';

/** Where a login goes: a new one, or the login whose password changes. */
export type SaveTarget = { readonly userName: string } | { readonly itemId: string };

/**
 * The question before a typed login is saved (extension.md §6.5, D372, D373): the site, the user
 * name, the password hidden until the user asks to see it, and where it goes. It shows with the
 * focus on its title, and Save waits as the passkey window's Confirm does.
 */
export function SaveOffer({
  offer,
  reveal,
  save,
  refuse,
  never,
}: {
  readonly offer: Offer;
  /** The password, or `undefined` when it can no longer be shown. */
  readonly reveal: () => Promise<string | undefined>;
  readonly save: (target: SaveTarget) => Promise<void>;
  readonly refuse: () => void;
  /** "Do not offer on this site", for the automatic offer alone. */
  readonly never?: (() => void) | undefined;
}) {
  const m = useMessages();
  const title = useRef<HTMLHeadingElement>(null);
  const [picked, setPicked] = useState(offer.suggested);
  const [userName, setUserName] = useState(offer.userName);
  const [password, setPassword] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  useEffect(() => armAfterDelay(window, setArmed), []);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const isNew = picked === 'new';
  const shown = password !== undefined;
  return (
    <section data-testid="popup-save" className="flex flex-col gap-3 px-4 py-4">
      <h1 ref={title} tabIndex={-1} className="text-title break-words outline-none">
        {format(m.popup.saveTitle, { site: offer.site })}
      </h1>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-label text-action">{m.confirm.saveIn}</legend>
        {offer.items.map((item) => (
          <Choice
            key={item.itemId}
            name="save-in"
            checked={picked === item.itemId}
            onChange={() => {
              setPicked(item.itemId);
            }}
            title={item.title}
            detail={item.username}
          />
        ))}
        <Choice
          name="save-in"
          checked={isNew}
          onChange={() => {
            setPicked('new');
          }}
          title={m.confirm.newItem}
          detail={offer.site}
        />
      </fieldset>
      {isNew ? (
        <Field
          label={roleName(m, 'login', 'username') ?? ''}
          maxLength={USER_NAME_MAX}
          value={userName}
          onChange={(e) => {
            setUserName(e.target.value);
          }}
        />
      ) : null}
      <div className="flex flex-col gap-1">
        <span className="text-label text-action">{roleName(m, 'login', 'password')}</span>
        <div className="flex items-center gap-2 rounded-control border border-line bg-subtle ps-3">
          <span
            data-testid="save-password"
            className="min-w-0 flex-1 py-2 font-mono text-copy break-all"
          >
            {password ?? <span aria-hidden="true">••••••••</span>}
          </span>
          <button
            type="button"
            aria-pressed={shown}
            title={shown ? m.items.hidePassword : m.items.showPassword}
            className={`${TARGET} inline-flex min-w-10 items-center justify-center rounded-control text-muted hover:text-fg`}
            onClick={() => {
              if (shown) setPassword(undefined);
              else void reveal().then(setPassword);
            }}
          >
            <Icon name={shown ? 'eye-off' : 'eye'} />
            <span className="sr-only">{shown ? m.items.hidePassword : m.items.showPassword}</span>
          </button>
        </div>
        {isNew || picked === 'choose' ? null : (
          <Message id="save-updates" hint={m.popup.saveUpdates} />
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={refuse}>
          {m.popup.notNow}
        </Button>
        <Button
          disabled={busy || !armed || picked === 'choose'}
          onClick={() => {
            setBusy(true);
            void save(isNew ? { userName } : { itemId: picked }).then(() => {
              setBusy(false);
            });
          }}
        >
          {m.items.save}
        </Button>
      </div>
      {never ? (
        <Button small="always" variant="quiet" className="self-end" disabled={busy} onClick={never}>
          {m.popup.never}
        </Button>
      ) : null}
    </section>
  );
}
