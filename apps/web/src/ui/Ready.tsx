import { type VaultSession } from '@blindvault/vault';
import { useEffect, useState } from 'react';

import { type VaultController } from '../app/controller';
import { devicesOf } from '../app/devices';
import { type Navigation, type SettingsFocus } from '../app/nav';
import {
  type Ready as ReadyState,
  type ReadyAdvice,
  type ReadyLink,
  readyAdvice,
  readyLinks,
} from '../app/ready';
import { useMessages } from '../i18n/context';
import { Badge, Button, CardMark, PAGE, SCREEN_TITLE, TARGET } from './components';
import { Icon, type IconName } from './icons';
import { joinSteps } from './Pairing';
import { BlobNotices } from './RestoreVault';
import { Wizard, WizardActions } from './Wizard';

// "Vault ready" after a creation, a restore or a pairing (overview §13.3, D198, D203): the steps in
// order, each opening Settings at its section, the pairing and the re-admission already open, then
// passkey unlock and the import as links (D316). Back from Settings returns here, with the passkey
// and the backup marked once done (D234); "Open the vault" closes it.

/** The page's margins, around a column as wide as before (D365). */
const READY = `flex max-w-md flex-col gap-4 sm:max-w-[30rem] lg:max-w-lg ${PAGE}`;

export function Ready({
  controller,
  session,
  nav,
  ready,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly ready: ReadyState;
}) {
  const m = useMessages();
  const [passkeys, setPasskeys] = useState(false);
  const [keystore, setKeystore] = useState(false);
  useEffect(() => {
    let live = true;
    void controller.passkeysSupported().then((s) => {
      if (live) setPasskeys(s);
    });
    void controller.keystoreStatus().then((s) => {
      if (live) setKeystore(s?.available === true);
    });
    return () => {
      live = false;
    };
  }, [controller]);
  const advice = readyAdvice({
    ready,
    devices: devicesOf(session).advice,
    exportable: session.recovery !== undefined,
  });
  const links = readyLinks({ ready, passkeys, keystore });
  const text: Record<ReadyAdvice, string> = {
    phrase: m.ready.phrase,
    'check-phrase': m.ready.checkPhrase,
    readmit: m.restore.readmit,
    pair: m.ready.pair,
    backup: m.ready.backup,
  };
  const icon: Record<ReadyAdvice, IconName> = {
    phrase: 'check',
    'check-phrase': 'shield-check',
    readmit: 'devices',
    pair: 'devices',
    backup: 'upload',
  };
  const action: Record<ReadyAdvice, { label: string; focus: SettingsFocus } | undefined> = {
    phrase: undefined,
    'check-phrase': { label: m.ready.checkPhraseAction, focus: 'recovery' },
    readmit: { label: m.ready.readmitAction, focus: 'readmit' },
    pair: { label: m.ready.pairAction, focus: 'pair' },
    backup: { label: m.ready.backupAction, focus: 'backup' },
  };
  const link: Record<ReadyLink, { label: string; icon: IconName; focus: SettingsFocus }> = {
    passkey: { label: m.ready.passkeyAction, icon: 'fingerprint', focus: 'passkey' },
    keystore: { label: m.keystore.readyAction, icon: 'fingerprint', focus: 'passkey' },
    import: { label: m.ready.importAction, icon: 'download', focus: 'import' },
  };
  // The phrase was confirmed at its step; the backup is marked once made (D234).
  const done: Partial<Record<ReadyAdvice, boolean>> = {
    phrase: true,
    backup: session.lastBackupAt !== undefined,
  };
  const linkDone: Partial<Record<ReadyLink, boolean>> = {
    passkey: session.passkeyCredentialId !== undefined,
    keystore: session.keystoreSetUp,
  };
  if (ready.start === 'paired') {
    return (
      <Received
        controller={controller}
        nav={nav}
        backup={advice.includes('backup') ? { done: done.backup === true } : undefined}
        link={links[0]}
        linkDone={links[0] ? linkDone[links[0]] === true : false}
      />
    );
  }
  return (
    <section aria-labelledby="ready-title" className={READY} data-testid="ready">
      <span
        className="flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-text"
        aria-hidden="true"
      >
        <Icon name="check" />
      </span>
      <h1 id="ready-title" className={SCREEN_TITLE}>
        {m.ready.title}
      </h1>
      <p className="text-copy">{m.ready.intro}</p>
      {ready.start === 'restored' && ready.blobs ? (
        <BlobNotices session={session} blobs={ready.blobs} />
      ) : null}
      {/* The steps in a card, each with its mark, done ones checked (D315, D316). */}
      {advice.length > 0 ? (
        <ol className="flex flex-col divide-y divide-line rounded-card border border-line bg-raised px-4">
          {advice.map((a) => {
            const act = action[a];
            const isDone = done[a] === true;
            return (
              <li
                key={a}
                className="flex items-start gap-3 py-4"
                data-testid={`ready-${a}`}
                data-done={isDone ? 'true' : undefined}
              >
                <span
                  className={`flex size-8 shrink-0 items-center justify-center rounded-full ${isDone ? 'bg-accent-soft text-accent-text' : 'bg-subtle text-muted'}`}
                  aria-hidden="true"
                >
                  <Icon name={isDone ? 'check' : icon[a]} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
                  <p className="text-copy">
                    {text[a]}
                    {isDone && a !== 'phrase' ? (
                      <Badge className="ms-2">{m.ready.done}</Badge>
                    ) : null}
                  </p>
                  {act ? (
                    <Button
                      small
                      variant="secondary"
                      onClick={() => {
                        nav.openSettings(act.focus);
                      }}
                    >
                      {act.label}
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      {/* Passkey unlock and the import, as links under the steps (D316). */}
      {links.length > 0 ? (
        <div className="flex flex-col">
          {links.map((l) => (
            <button
              key={l}
              type="button"
              className={`${TARGET} flex items-center gap-3 rounded-control px-1 py-2 text-start text-base font-semibold text-fg hover:bg-subtle`}
              data-testid={`ready-${l}`}
              data-done={linkDone[l] === true ? 'true' : undefined}
              onClick={() => {
                nav.openSettings(link[l].focus);
              }}
            >
              <Icon name={link[l].icon} className="text-muted" />
              <span className="flex-1">
                {link[l].label}
                {linkDone[l] === true ? <Badge className="ms-2">{m.ready.done}</Badge> : null}
              </span>
              <Icon name="chevron-right" className="text-muted" />
            </button>
          ))}
        </div>
      ) : null}
      <Button
        className="self-start max-sm:self-stretch"
        onClick={() => {
          controller.dismissReady();
        }}
      >
        {m.ready.open}
      </Button>
    </section>
  );
}

/**
 * "Vault received", the joining device's last step (D316): the vault opens with the local password
 * created there, unlock without typing it, a backup, then Open the vault.
 */
function Received({
  controller,
  nav,
  backup,
  link,
  linkDone,
}: {
  readonly controller: VaultController;
  readonly nav: Navigation;
  readonly backup: { readonly done: boolean } | undefined;
  /** Passkey unlock, or the Keystore's on Android (D292). */
  readonly link: ReadyLink | undefined;
  readonly linkDone: boolean;
}) {
  const m = useMessages();
  const unlock = link === 'passkey' || link === 'keystore' ? link : undefined;
  return (
    <section
      aria-labelledby="ready-title"
      className={`${READY} w-full max-sm:min-h-full`}
      data-testid="ready"
    >
      <Wizard steps={joinSteps(m)} step={4} screen={false}>
        <CardMark name="check" tone="accent" />
        <h1 id="ready-title" className={SCREEN_TITLE}>
          {m.ready.receivedTitle}
        </h1>
        <p className="text-muted">{m.ready.receivedIntro}</p>
        {unlock ? (
          <div
            className="flex items-start gap-3 rounded-card border border-line bg-raised p-4"
            data-testid="ready-unlock"
            data-done={linkDone ? 'true' : undefined}
          >
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-text"
            >
              <Icon name="fingerprint" />
            </span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="font-semibold">
                {m.ready.passkeyCardTitle}
                {linkDone ? <Badge className="ms-2">{m.ready.done}</Badge> : null}
              </span>
              <span className="text-sm text-muted">{m.ready.passkeyCard}</span>
            </span>
          </div>
        ) : null}
        {backup ? (
          <button
            type="button"
            className={`${TARGET} flex items-center gap-3 rounded-control px-1 py-2 text-start text-base font-semibold text-fg hover:bg-subtle`}
            data-testid="ready-backup"
            data-done={backup.done ? 'true' : undefined}
            onClick={() => {
              nav.openSettings('backup');
            }}
          >
            <Icon name="upload" className="text-muted" />
            <span className="flex-1">
              {m.ready.backupAction}
              {backup.done ? <Badge className="ms-2">{m.ready.done}</Badge> : null}
            </span>
            <Icon name="chevron-right" className="text-muted" />
          </button>
        ) : null}
        <WizardActions>
          <Button
            onClick={() => {
              controller.dismissReady();
            }}
          >
            {m.ready.open}
          </Button>
          {unlock ? (
            <Button
              variant="secondary"
              onClick={() => {
                nav.openSettings('passkey');
              }}
              data-testid="ready-passkey"
            >
              {unlock === 'passkey' ? m.ready.passkeySetUp : m.keystore.readyAction}
            </Button>
          ) : null}
        </WizardActions>
      </Wizard>
    </section>
  );
}
