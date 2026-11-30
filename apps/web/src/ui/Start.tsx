import { Fragment, type ReactNode, useEffect, useId, useState } from 'react';

import {
  type KeystoreOutcome,
  type PasskeyOutcome,
  type Status,
  type VaultController,
} from '../app/controller';
import { useMessages } from '../i18n/context';
import { safariTab } from '../app/storage-state';
import { platform } from '../platform';
import { Badge, Brand, Button, Card, Field, Notice, VaultHeld } from './components';
import { CreateVault } from './CreateVault';
import { EraseVault, eraseAdviceText, eraseFailureText } from './EraseVault';
import { JoinVault } from './Pairing';
import { ResetPassword } from './ResetPassword';
import { Icon, type IconName } from './icons';
import { RestoreVault } from './RestoreVault';

/** "Continue in this tab" chosen on a Safari tab, held above Start (D198, D263). */
type InTab = readonly [boolean, (value: boolean) => void];

/** Every screen before unlock, by controller status. */
export function Start({
  controller,
  status,
  inTab,
}: {
  readonly controller: VaultController;
  readonly status: Status;
  readonly inTab: InTab;
}) {
  const m = useMessages();
  switch (status.kind) {
    case 'starting':
      return (
        // Whether a vault exists is not known yet: the Safari warning waits (D198).
        <VaultHeld.Provider value="unknown">
          <Card title={m.app.name}>{m.start.starting}</Card>
        </VaultHeld.Provider>
      );
    case 'unsupported':
      return <Card title={m.app.name}>{m.start.unsupported}</Card>;
    case 'busy':
      return (
        <Card title={m.app.name}>
          <p>{m.start.busy}</p>
          <Button onClick={() => void controller.start()}>{m.app.retry}</Button>
        </Card>
      );
    case 'elsewhere':
      return (
        <Card title={m.start.elsewhere} icon={{ name: 'app-window', tone: 'accent' }}>
          <p className="text-muted">{m.start.takeOverNote}</p>
          <Button className="self-start" onClick={() => void controller.takeOver()}>
            {m.start.takeOver}
          </Button>
        </Card>
      );
    case 'incomplete':
      return (
        <Card title={m.app.name}>
          <p role="alert">{m.start.incomplete}</p>
          <Button
            onClick={() => {
              location.reload();
            }}
          >
            {m.app.reload}
          </Button>
        </Card>
      );
    case 'erasing':
      return (
        <Card title={m.erase.title}>
          <p role="status">{m.erase.erasing}</p>
        </Card>
      );
    case 'update-required':
      return <Card title={m.app.name}>{m.start.updateRequired}</Card>;
    case 'corrupt':
      return <Card title={m.app.name}>{m.start.corrupt}</Card>;
    case 'no-vault':
    case 'creating':
    case 'restoring':
    case 'joining':
      if (status.kind === 'joining' && status.replacing) {
        return <Locked controller={controller} status="joining" />;
      }
      return (
        <VaultHeld.Provider value="none">
          <NoVault controller={controller} status={status.kind} inTab={inTab} />
        </VaultHeld.Provider>
      );
    case 'locked':
    case 'unlocking':
    case 'replacing':
    case 'resetting':
      return <Locked controller={controller} status={status.kind} />;
    case 'unlocked':
      return null;
  }
}

/**
 * The locked vault: unlock it, replace it without unlocking, by a backup or by pairing (§8.4,
 * §10, D150, D153, D183, D204), or erase it (§7, D205).
 */
function Locked({
  controller,
  status,
}: {
  readonly controller: VaultController;
  readonly status: 'locked' | 'unlocking' | 'replacing' | 'resetting' | 'joining';
}) {
  const m = useMessages();
  const [choice, setChoice] = useState<'replace' | 'pair' | 'reset' | 'erase' | undefined>();
  const back = () => {
    setChoice(undefined);
  };
  if (choice === 'erase') {
    return (
      <Card title={m.erase.title}>
        <p className="text-sm">{m.erase.intro}</p>
        <EraseVault controller={controller} advice={{ kind: 'locked' }} onCancel={back} />
      </Card>
    );
  }
  if (choice === 'pair' || status === 'joining') {
    return (
      <Card title={m.replace.pairTitle}>
        <div className="flex flex-col gap-2" data-testid="replace-warning">
          <Notice tone="warning" icon="triangle-alert">
            {m.replace.pairWarning}
          </Notice>
          <p className="text-sm">{m.replace.retire}</p>
        </div>
        <JoinVault controller={controller} working={status === 'joining'} replace onCancel={back} />
      </Card>
    );
  }
  if (choice === 'reset' || status === 'resetting') {
    return (
      <ResetPassword controller={controller} working={status === 'resetting'} onCancel={back} />
    );
  }
  if (choice === 'replace' || status === 'replacing') {
    return (
      <RestoreVault
        controller={controller}
        working={status === 'replacing'}
        replace
        onCancel={back}
      />
    );
  }
  return (
    <Unlock
      controller={controller}
      working={status === 'unlocking'}
      onReplace={() => {
        setChoice('replace');
      }}
      onPair={() => {
        setChoice('pair');
      }}
      onReset={() => {
        setChoice('reset');
      }}
      onErase={() => {
        controller.dismissEraseFailure();
        setChoice('erase');
      }}
    />
  );
}

/**
 * The unlock card: the Keystore KEK, the unlock passkey or the local password. The ways out of a
 * locked vault (reset, replace, pair, erase) show only when given: the Android provider window
 * offers none, and gives its Cancel as `children` (android.md §7.1).
 */
export function Unlock({
  controller,
  working,
  onReplace,
  onPair,
  onReset,
  onErase,
  children,
}: {
  readonly controller: VaultController;
  readonly working: boolean;
  readonly onReplace?: () => void;
  readonly onPair?: () => void;
  readonly onReset?: () => void;
  readonly onErase?: () => void;
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState(false);
  const [passkey, setPasskey] = useState<PasskeyOutcome>('ok');
  const [supported, setSupported] = useState(false);
  const [keystore, setKeystore] = useState<KeystoreOutcome>('ok');
  // Unknown until the shell answers: the button shows meanwhile, as the key may still open.
  const [biometric, setBiometric] = useState(true);
  useEffect(() => {
    let live = true;
    void controller.passkeysSupported().then((s) => {
      if (live) setSupported(s);
    });
    void controller.keystoreStatus().then((s) => {
      if (live && s) setBiometric(s.available);
    });
    return () => {
      live = false;
    };
  }, [controller]);
  const keystoreText = {
    ok: undefined,
    cancelled: m.keystore.cancelled,
    rejected: m.keystore.rejected,
    unavailable: m.keystore.unavailable,
    invalidated: undefined,
  }[keystore];
  const passkeyError = {
    ok: undefined,
    cancelled: m.unlock.passkeyCancelled,
    rejected: m.unlock.passkeyRejected,
    'no-user-verification': m.unlock.passkeyNoVerification,
    unavailable: m.unlock.passkeyUnavailable,
  }[passkey];
  const eraseFailure = controller.eraseFailure;
  const waysId = useId();
  // Biometric unlock leads, the password under "or" (D316): no keyboard over it on opening.
  const biometricFirst = controller.hasKeystore && biometric;
  return (
    <Card title={m.unlock.title}>
      {eraseFailure ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="erase-failure">
          <p role="alert" className="text-sm text-danger">
            {eraseFailureText(m, eraseFailure)}
          </p>
          <Button
            variant="quiet"
            onClick={() => {
              controller.dismissEraseFailure();
            }}
          >
            {m.restore.dismiss}
          </Button>
        </div>
      ) : null}
      {controller.keystoreInvalidated ? (
        <Notice>
          <span data-testid="keystore-invalidated">{m.keystore.invalidated}</span>
        </Notice>
      ) : null}
      {controller.hasKeystore && !biometric ? (
        <p className="text-sm text-muted">{m.keystore.unavailable}</p>
      ) : null}
      {biometricFirst ? (
        <div className="flex flex-col gap-2">
          <Button
            disabled={working}
            className="inline-flex items-center justify-center gap-2"
            onClick={() => {
              setWrong(false);
              setKeystore('ok');
              void controller.unlockWithKeystore().then((outcome) => {
                setKeystore(outcome);
                if (outcome === 'unavailable') setBiometric(false);
              });
            }}
          >
            <Icon name="fingerprint" />
            {m.keystore.unlock}
          </Button>
          {keystoreText ? (
            <p role="alert" className="text-sm text-danger">
              {keystoreText}
            </p>
          ) : null}
          <p className="flex items-center gap-3 text-sm text-muted">
            <span aria-hidden="true" className="h-px flex-1 bg-line" />
            {m.unlock.or}
            <span aria-hidden="true" className="h-px flex-1 bg-line" />
          </p>
        </div>
      ) : null}
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void controller.unlock(password).then((outcome) => {
            setWrong(outcome === 'wrong-password');
          });
          setPassword('');
        }}
      >
        <Field
          label={m.unlock.password}
          type="password"
          autoComplete="current-password"
          autoFocus={!biometricFirst}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setWrong(false);
            setPasskey('ok');
            setKeystore('ok');
          }}
          error={wrong ? m.unlock.wrong : undefined}
          data-testid="unlock-password"
        />
        <Button
          type="submit"
          variant={biometricFirst ? 'secondary' : 'primary'}
          disabled={password === '' || working}
        >
          {working ? m.unlock.working : m.unlock.submit}
        </Button>
        {/* After the password, secondary, as the prototype draws it (D316). */}
        {supported && controller.hasPasskey ? (
          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              disabled={working}
              className="inline-flex items-center justify-center gap-2"
              onClick={() => {
                setWrong(false);
                setPasskey('ok');
                // Called in the click itself: WebAuthn needs the user activation.
                void controller.unlockWithPasskey().then(setPasskey);
              }}
            >
              <Icon name="fingerprint" />
              {m.unlock.passkey}
            </Button>
            {passkeyError ? (
              <p role="alert" className="text-sm text-danger">
                {passkeyError}
              </p>
            ) : null}
          </div>
        ) : null}
      </form>
      {/* The ways out of a locked vault in one card, kept after a wrong password (D184, D204, D205,
          D316); erase in the danger tone. */}
      {onReset || onReplace || onPair || onErase ? (
        <section
          aria-labelledby={`${waysId}-title`}
          className="flex flex-col rounded-card border border-line bg-raised p-1"
          data-testid="unlock-ways-out"
        >
          <h2 id={`${waysId}-title`} className="px-3 pt-3 pb-1 text-sm font-semibold text-muted">
            {m.unlock.cantUnlock}
          </h2>
          <ul className="flex flex-col">
            {(
              [
                { on: onReset, icon: 'key-round', label: m.reset.forgot, note: m.reset.forgotNote },
                {
                  on: onReplace,
                  icon: 'download',
                  label: m.replace.choose,
                  note: m.replace.chooseNote,
                },
                {
                  on: onPair,
                  icon: 'monitor-smartphone',
                  label: m.replace.pairChoose,
                  note: m.replace.pairChooseNote,
                },
                { on: onErase, icon: 'trash-2', label: m.erase.choose, danger: true },
              ] as const
            ).map((way) =>
              way.on ? (
                <WayOut
                  key={way.label}
                  icon={way.icon}
                  label={way.label}
                  note={'note' in way ? way.note : undefined}
                  danger={'danger' in way}
                  disabled={working}
                  onClick={way.on}
                />
              ) : null,
            )}
          </ul>
        </section>
      ) : null}
      {children}
    </Card>
  );
}

/**
 * A way out of a locked vault: a row with its icon, its name and, but for erase, what it does. As
 * on a start's card, the button covers the row and is named by the name alone (D316).
 */
function WayOut({
  icon,
  label,
  note,
  danger,
  disabled,
  onClick,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly note: string | undefined;
  readonly danger: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const id = useId();
  return (
    <li
      className={`relative rounded-control before:absolute before:inset-x-3 before:top-0 before:border-t before:border-line first:before:hidden ${danger ? 'text-danger-text' : 'text-fg'} ${disabled ? 'opacity-60' : ''}`}
    >
      <button
        type="button"
        aria-labelledby={`${id}-label`}
        aria-describedby={note ? `${id}-note` : undefined}
        disabled={disabled}
        onClick={onClick}
        className="absolute inset-0 rounded-control enabled:hover:bg-subtle disabled:cursor-not-allowed"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none relative flex items-center gap-3 p-3 text-start"
      >
        <Icon name={icon} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span id={`${id}-label`} className="font-semibold">
            {label}
          </span>
          {note ? (
            <span id={`${id}-note`} className="text-sm text-muted">
              {note}
            </span>
          ) : null}
        </span>
        <Icon name="chevron-right" className={danger ? '' : 'text-muted'} />
      </div>
    </li>
  );
}

/**
 * No vault yet: the three starts (overview §13.3, D198), after the advice to install first on a
 * Safari tab (D103). The pair start joins a pairing (§8.4, D203).
 */
function NoVault({
  controller,
  status,
  inTab: [inTab, setInTab],
}: {
  readonly controller: VaultController;
  readonly status: 'no-vault' | 'creating' | 'restoring' | 'joining';
  readonly inTab: InTab;
}) {
  const m = useMessages();
  const [choice, setChoice] = useState<'create' | 'pair' | 'restore' | undefined>();
  // Not stored: a reload shows the advice again (D198).
  const shown =
    status === 'creating'
      ? 'create'
      : status === 'restoring'
        ? 'restore'
        : status === 'joining'
          ? 'pair'
          : choice;
  const back = () => {
    setChoice(undefined);
  };
  // A start chosen: the erase notices have done their job (D205).
  const choose = (next: 'create' | 'pair' | 'restore') => {
    if (controller.erased) controller.dismissErased();
    if (controller.leftoverPasskey) controller.dismissLeftoverPasskey();
    setChoice(next);
  };
  if (shown === 'create') {
    return <CreateVault controller={controller} working={status === 'creating'} onCancel={back} />;
  }
  if (shown === 'restore') {
    return (
      <RestoreVault controller={controller} working={status === 'restoring'} onCancel={back} />
    );
  }
  if (shown === 'pair') {
    return (
      <Card title={m.join.title}>
        <JoinVault controller={controller} working={status === 'joining'} onCancel={back} />
      </Card>
    );
  }
  if (!inTab && safariTab()) {
    return (
      <Card title={m.start.installTitle}>
        <p className="text-muted">{m.start.installWhy}</p>
        <p className="flex items-center gap-4 rounded-card border border-line bg-raised p-4 text-sm">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-text"
          >
            <Icon name="share" />
          </span>
          {m.start.installHow}
        </p>
        <Button
          variant="secondary"
          onClick={() => {
            setInTab(true);
          }}
        >
          {m.start.continueTab}
        </Button>
      </Card>
    );
  }
  const erased = controller.erased;
  const erasedAdvice = erased ? eraseAdviceText(m, erased) : undefined;
  // The extension is a device of its own, best joined to the vault by pairing (extension.md §9,
  // D267, D283): its welcome says so, and puts pairing first (D316).
  const extension = platform.kind === 'extension';
  const hero = extension ? (
    <ExtensionHero />
  ) : (
    <div className="flex w-full max-w-[35rem] flex-col gap-6 px-6 pt-6 sm:px-0 sm:pt-0">
      <Brand />
      <h1 className="text-[2rem] leading-[1.08] font-semibold tracking-[-0.03em] sm:text-[2.875rem]">
        {m.start.headline}
      </h1>
      <div className="flex flex-col gap-6" data-testid="no-server">
        <p className="text-lg text-muted">{m.start.chooseIntro}</p>
        <Devices />
        <ul className="flex flex-col gap-3 text-sm text-muted">
          <Point icon="check">{m.start.noReset}</Point>
          <Point icon="check">{m.start.recoveryOnly}</Point>
          {platform.kind === 'android' ? (
            // The Android app is a device of its own (android.md §11, D269).
            <>
              <Point icon="info">{m.start.androidDevice}</Point>
              <Point icon="info">{m.start.androidPair}</Point>
              <Point icon="info">{m.start.androidSync}</Point>
            </>
          ) : null}
        </ul>
      </div>
    </div>
  );
  const create = (
    <StartOption
      key="create"
      icon="plus"
      title={m.start.create}
      note={m.start.createNote}
      primary={!extension}
      onClick={() => {
        choose('create');
      }}
    />
  );
  const pair = (
    <StartOption
      key="pair"
      icon="monitor-smartphone"
      title={extension ? m.start.extensionPair : m.start.pair}
      note={extension ? m.start.extensionPairNote : m.start.pairNote}
      primary={extension}
      onClick={() => {
        choose('pair');
      }}
    />
  );
  const restore = (
    <StartOption
      key="restore"
      icon="download"
      title={m.start.restore}
      note={m.start.restoreNote}
      neutral
      onClick={() => {
        choose('restore');
      }}
    />
  );
  return (
    <Card
      title={m.start.chooseTitle}
      hero={hero}
      // The session host is a tab that holds the vault (D283): said before a vault opens in it.
      strip={extension ? <Notice icon="info">{m.start.extensionTab}</Notice> : undefined}
    >
      {erased ? (
        <div className="flex flex-col gap-2" data-testid="erased">
          <Notice>{m.erase.done}</Notice>
          {erased.kind === 'named' || erased.kind === 'locked' ? (
            <p className="text-sm">{erasedAdvice}</p>
          ) : null}
          <Button
            variant="quiet"
            className="self-start"
            onClick={() => {
              controller.dismissErased();
            }}
          >
            {m.restore.dismiss}
          </Button>
        </div>
      ) : null}
      {controller.leftoverPasskey ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="leftover-passkey">
          <Notice>{m.erase.leftoverPasskey}</Notice>
          <Button
            variant="quiet"
            onClick={() => {
              controller.dismissLeftoverPasskey();
            }}
          >
            {m.restore.dismiss}
          </Button>
        </div>
      ) : null}
      {/* The three starts as option cards, the first in the accent: create, or pair in the
          extension (D316). */}
      <div className="flex flex-col gap-3">
        {extension ? [pair, create, restore] : [create, pair, restore]}
      </div>
    </Card>
  );
}

/** A start as an option card: its icon, its name and what it does (D316). */
function StartOption({
  icon,
  title,
  note,
  primary = false,
  neutral = false,
  onClick,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly note: string;
  readonly primary?: boolean;
  /** A mark in the neutral tone, not the accent's. */
  readonly neutral?: boolean;
  readonly onClick: () => void;
}) {
  const id = useId();
  // The button covers the card and names it by the title, described by the note: its own text
  // would make the note part of its name (D316).
  return (
    <div className={`relative rounded-card ${primary ? 'text-accent-ink' : 'text-fg'}`}>
      <button
        type="button"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-note`}
        onClick={onClick}
        className={`absolute inset-0 rounded-card ${primary ? 'bg-accent hover:bg-accent-hover' : 'border border-line bg-raised hover:bg-subtle'}`}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none relative flex items-center gap-4 p-4 text-start"
      >
        <span
          className={`flex size-10 shrink-0 items-center justify-center rounded-control ${primary ? 'bg-accent-ink/15' : neutral ? 'bg-subtle text-muted' : 'bg-accent-soft text-accent-text'}`}
        >
          <Icon name={icon} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span id={`${id}-title`} className="font-semibold">
            {title}
          </span>
          <span id={`${id}-note`} className={`text-sm ${primary ? '' : 'text-muted'}`}>
            {note}
          </span>
        </span>
        <Icon name="chevron-right" className="shrink-0" />
      </div>
    </div>
  );
}

/** This device, another and a backup: where a vault lives (D316). Seen only. */
function Devices() {
  const m = useMessages();
  const places: readonly { readonly icon: IconName; readonly label: string }[] = [
    { icon: 'laptop', label: m.start.computer },
    { icon: 'smartphone', label: m.start.phone },
    { icon: 'upload', label: m.start.backup },
  ];
  return (
    <div aria-hidden="true" className="hidden items-start sm:flex">
      {places.map(({ icon, label }, i) => (
        <Fragment key={label}>
          {i > 0 ? (
            <span
              className={`mt-8 w-16 border-t-2 border-dashed ${i === 1 ? 'border-accent/35' : 'border-line'}`}
            />
          ) : null}
          <span className="flex w-28 flex-col items-center gap-2 text-sm text-muted">
            <span
              className={`flex size-16 items-center justify-center rounded-[1.125rem] ${i === 2 ? 'border-[1.5px] border-dashed border-line text-muted' : 'border border-line bg-raised text-fg'}`}
            >
              <Icon name={icon} className="size-8!" />
            </span>
            {label}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

/** The extension's welcome: a device more of the vault, beside the app, synced and version-locked. */
function ExtensionHero() {
  const m = useMessages();
  return (
    <div className="flex w-full max-w-[35rem] flex-col gap-6 px-6 pt-6 sm:px-0 sm:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <Brand />
        <Badge className="inline-flex items-center gap-1">
          <Icon name="puzzle" className="size-4!" />
          {m.start.extension}
        </Badge>
      </div>
      <h1 className="text-[2rem] leading-[1.08] font-semibold tracking-[-0.03em] sm:text-[2.875rem]">
        {m.start.extensionHeadline}
      </h1>
      <div className="flex flex-col gap-6" data-testid="no-server">
        <p className="text-lg text-muted">{m.start.extensionIntro}</p>
        <AppAndExtension />
        <ul className="flex flex-col gap-3 text-sm text-muted">
          <Point icon="refresh-cw">{m.start.extensionSync}</Point>
          <Point icon="shield-check">{m.start.extensionVersionLock}</Point>
        </ul>
      </div>
    </div>
  );
}

/** The app and this extension, paired (D316). Seen only. */
function AppAndExtension() {
  const m = useMessages();
  return (
    <div aria-hidden="true" className="hidden items-start sm:flex">
      <span className="flex w-28 flex-col items-center gap-2 text-sm text-muted">
        <span className="flex size-16 items-center justify-center rounded-[1.125rem] border border-line bg-raised text-fg">
          <Icon name="laptop" className="size-8!" />
        </span>
        {m.start.extensionApp}
      </span>
      <span className="mt-2 flex w-24 flex-col items-center gap-2 text-xs text-muted">
        {m.start.extensionPairs}
        <span className="w-full border-t-2 border-dashed border-accent/35" />
      </span>
      <span className="flex w-28 flex-col items-center gap-2 text-sm text-muted">
        <span className="flex size-16 items-center justify-center rounded-[1.125rem] bg-accent-soft text-accent-text">
          <Icon name="puzzle" className="size-8!" />
        </span>
        {m.start.extension}
      </span>
    </div>
  );
}

/** A point of the start screen, after its mark in the accent (D316). */
function Point({ icon, children }: { readonly icon: IconName; readonly children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex h-5 shrink-0 items-center text-accent-text">
        <Icon name={icon} className="size-4" />
      </span>
      <span>{children}</span>
    </li>
  );
}
