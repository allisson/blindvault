import { type RecoveryView, type VaultSession } from '@blindvault/vault';
import { createContext, useContext, useEffect, useState } from 'react';

import { phraseLabel } from '../app/backup-file';
import { type ExportAuth, type Regeneration, type VaultController } from '../app/controller';
import { drawPositions } from '../app/phrase-check';
import { useLanguage } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { keystoreError } from './keystore';
import { Button, Field, Notice } from './components';
import { ConfirmWords, PhraseWords } from './PhraseSteps';
import { Wizard, WizardActions } from './Wizard';

// Recovery Phrase regeneration (§5.4, D185): warning → new phrase → confirmation → local password
// or passkey → result. Nothing is written before the last step; the inactivity lock pauses while
// the controller holds the phrase (D104), and leaving this screen drops it. One step at a time
// (D253), on a page of its own over Recovery Phrase that opens at the warning (D317).

type Step =
  | { readonly kind: 'warn' }
  | { readonly kind: 'phrase'; readonly words: readonly string[]; readonly wrong: boolean }
  | {
      readonly kind: 'confirm';
      readonly words: readonly string[];
      readonly positions: readonly number[];
    }
  | { readonly kind: 'auth' }
  | { readonly kind: 'done'; readonly recovery: RecoveryView };

/** Scrolls to the export form and puts the cursor in its password field (D185). */
export function focusBackup(): void {
  const field = document.querySelector<HTMLInputElement>('[data-testid="backup-password"]');
  field?.scrollIntoView({ block: 'center' });
  field?.focus();
}

/** Where "Make a backup now" leads: Settings provides its Backup page (D252). */
export const OpenBackup = createContext<() => void>(focusBackup);

export function useOpenBackup(): () => void {
  return useContext(OpenBackup);
}

/** What a regeneration that changed nothing says. */
function regenerationError(
  m: Messages,
  outcome: Regeneration,
  keystore: boolean,
): string | undefined {
  const s = m.settings;
  if (keystore) {
    const text = keystoreError(m, outcome.kind);
    if (text) return text;
  }
  switch (outcome.kind) {
    case 'ok':
    case 'locked':
    case 'no-phrase':
    case 'blocked':
      return undefined;
    case 'wrong-password':
      return s.regenWrong;
    case 'cancelled':
      return s.regenPasskeyCancelled;
    case 'rejected':
    case 'no-user-verification':
    case 'unavailable':
      return s.regenPasskeyFailed;
    case 'invalidated':
      return m.keystore.removedInvalidated;
  }
}

/** Why the phrase cannot be regenerated now, if it cannot. */
function BlockNotices({ session }: { readonly session: VaultSession }) {
  const { messages: m, language } = useLanguage();
  const block = session.regenerationBlock;
  if (block?.reason === 'newer-content') return <Notice>{m.settings.regenNewer}</Notice>;
  if (block?.reason !== 'future-clock' && block?.reason !== 'read-only') return null;
  return (
    <Notice>
      {format(
        block.reason === 'future-clock' ? m.settings.regenFutureClock : m.settings.regenReadOnly,
        {
          date: new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' }).format(
            block.until,
          ),
        },
      )}
    </Notice>
  );
}

/** Recovery Phrase's card for a regeneration: why it is blocked, or what it does and its button. */
export function RegenerateCard({
  session,
  onStart,
}: {
  readonly session: VaultSession;
  readonly onStart: () => void;
}) {
  const m = useLanguage().messages;
  const block = session.regenerationBlock;
  return (
    <div className="flex flex-col gap-4" data-testid="regenerate">
      <h2 className="text-heading">{m.settings.regenTitle}</h2>
      <BlockNotices session={session} />
      {block ? null : (
        <>
          <p className="text-copy">{m.settings.regenIntro}</p>
          <Button
            variant="secondary"
            className="self-start"
            data-testid="regenerate-start"
            onClick={onStart}
          >
            {m.settings.regenStart}
          </Button>
        </>
      )}
    </div>
  );
}

export function RegeneratePhrase({
  controller,
  session,
  onClose,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  /** Leaves the page: Cancel, Close once regenerated, and a regeneration that cannot go on. */
  readonly onClose: () => void;
}) {
  const openBackup = useOpenBackup();
  const { messages: m, language } = useLanguage();
  const [step, setStep] = useState<Step>({ kind: 'warn' });
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  // Leaving the screen drops a phrase not yet committed.
  useEffect(
    () => () => {
      controller.cancelRegeneration();
    },
    [controller],
  );
  const date = (at: number) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' }).format(at);
  const cancel = () => {
    controller.cancelRegeneration();
    onClose();
  };
  const run = (auth: ExportAuth) => {
    setWorking(true);
    setError(undefined);
    // Called in the click itself: a passkey assertion needs the user activation.
    void controller.regenerateRecoveryPhrase(auth).then((outcome) => {
      setPassword('');
      setWorking(false);
      if (outcome.kind === 'ok') setStep({ kind: 'done', recovery: outcome.recovery });
      else if (outcome.kind === 'blocked' || outcome.kind === 'no-phrase') onClose();
      else setError(regenerationError(m, outcome, controller.keystoreSupported));
    });
  };
  const g = m.settings.regenSteps;
  const steps = [
    { name: g.warn },
    { name: g.phrase },
    { name: g.confirm },
    { name: g.auth },
    { name: g.done },
  ];
  const index = { warn: 1, phrase: 2, confirm: 3, auth: 4, done: 5 }[step.kind];
  return (
    <div className="flex flex-col gap-4" data-testid="regenerate">
      <Wizard
        steps={steps}
        step={index}
        onCancel={step.kind === 'done' || working ? undefined : cancel}
      >
        {step.kind === 'warn' ? (
          <>
            <Notice>
              <span data-testid="regenerate-exposed">{m.settings.regenExposed}</span>
            </Notice>
            <p className="text-copy">{m.settings.regenBackups}</p>
            <WizardActions>
              <Button
                onClick={() => {
                  const words = controller.newRegenerationPhrase();
                  if (words) setStep({ kind: 'phrase', words: words.split(' '), wrong: false });
                  else onClose();
                }}
              >
                {m.settings.regenContinue}
              </Button>
            </WizardActions>
          </>
        ) : null}
        {step.kind === 'phrase' ? (
          <PhraseWords
            title={m.settings.regenPhraseTitle}
            words={step.words}
            wrong={step.wrong}
            onWritten={() => {
              setStep({ kind: 'confirm', words: step.words, positions: drawPositions() });
            }}
          />
        ) : null}
        {step.kind === 'confirm' ? (
          <ConfirmWords
            words={step.words}
            positions={step.positions}
            onConfirmed={() => {
              // The words are no longer needed: only the controller's entropy remains.
              setStep({ kind: 'auth' });
            }}
            onWrong={() => {
              setStep({ kind: 'phrase', words: step.words, wrong: true });
            }}
            onBack={() => {
              setStep({ kind: 'phrase', words: step.words, wrong: false });
            }}
          />
        ) : null}
        {step.kind === 'auth' ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              run({ kind: 'password', password });
            }}
          >
            <p className="text-copy">{m.settings.regenAuthIntro}</p>
            <Field
              label={m.settings.regenAuth}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(undefined);
              }}
              error={error}
              data-testid="regenerate-password"
            />
            <WizardActions>
              <Button type="submit" disabled={working || password === ''}>
                {working ? m.settings.regenWorking : m.settings.regenSubmit}
              </Button>
            </WizardActions>
            {controller.hasPasskey ? (
              <Button
                variant="quiet"
                className="self-start"
                disabled={working}
                onClick={() => {
                  run({ kind: 'passkey' });
                }}
              >
                {m.settings.regenPasskey}
              </Button>
            ) : null}
            {controller.hasKeystore ? (
              <Button
                variant="quiet"
                className="self-start"
                disabled={working}
                onClick={() => {
                  run({ kind: 'keystore' });
                }}
              >
                {m.keystore.reauth}
              </Button>
            ) : null}
          </form>
        ) : null}
        {step.kind === 'done' ? (
          <div className="flex flex-col gap-2" data-testid="regenerate-done">
            <p role="status" className="text-copy">
              {format(m.settings.regenDone, {
                id: phraseLabel(step.recovery.phraseId),
                date: date(step.recovery.phraseCreatedAt),
              })}
            </p>
            <Notice>{m.settings.regenOtherDevices}</Notice>
            <p className="text-copy">{m.settings.regenOldBackups}</p>
            <Button className="self-start" onClick={openBackup}>
              {m.settings.regenBackupNow}
            </Button>
            <BlockNotices session={session} />
            <WizardActions>
              {/* Make a backup now is this step's one main action (D318). */}
              <Button variant="secondary" onClick={onClose} data-testid="wizard-close">
                {m.wizard.close}
              </Button>
            </WizardActions>
          </div>
        ) : null}
      </Wizard>
    </div>
  );
}
