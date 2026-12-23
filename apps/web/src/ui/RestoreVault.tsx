import { type BlobRestore, type VaultSession } from '@blindvault/vault';
import { useCallback, useId, useState } from 'react';

import { phraseLabel } from '../app/backup-file';
import {
  type BackupFileCheck,
  type BackupHeaderInfo,
  type BackupOpening,
  type RestoreOutcome,
  type VaultController,
} from '../app/controller';
import { useLanguage } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { Button, Card, Field, Notice, TARGET, TextArea } from './components';
import { NewPassword } from './NewPassword';
import { itemTitles, recordTypeName } from './Settings';
import { FileDrop, Wizard, WizardActions } from './Wizard';

// Restore from a backup (overview §10, backup-format.md §8): file → secret → local password. The
// file is validated in full before the password step, and nothing is written before the commit
// (D33, D104). The header is shown unverified until a keyslot opens it (D95). With `replace`, the
// same steps replace the locked vault, after the warning and an explicit confirmation (D183). One
// step at a time (D253).

type Step =
  | { readonly kind: 'file' }
  | { readonly kind: 'secret'; readonly header: BackupHeaderInfo }
  | { readonly kind: 'password'; readonly exportedAt: number };

export function RestoreVault({
  controller,
  working,
  replace = false,
  onCancel,
}: {
  readonly controller: VaultController;
  readonly working: boolean;
  readonly replace?: boolean;
  readonly onCancel: () => void;
}) {
  const { messages: m } = useLanguage();
  const [step, setStep] = useState<Step>({ kind: 'file' });
  const [error, setError] = useState<string | undefined>();
  const back = (message: string | undefined) => {
    setError(message);
    setStep({ kind: 'file' });
  };
  const cancel = () => {
    controller.cancelRestore();
    onCancel();
  };
  const r = m.restore.steps;
  const index = { file: 1, secret: 2, password: 3 }[step.kind];
  return (
    <Card title={replace ? m.replace.title : m.restore.title}>
      {replace ? (
        <div className="flex flex-col gap-2" data-testid="replace-warning">
          <Notice tone="warning" icon="triangle-alert">
            {m.replace.warning}
          </Notice>
          <p className="text-copy">{m.replace.retire}</p>
        </div>
      ) : null}
      <Wizard
        steps={[{ name: r.file }, { name: r.secret }, { name: r.password }]}
        step={index}
        onCancel={working ? undefined : cancel}
      >
        {step.kind === 'file' ? (
          <ChooseFile
            error={error}
            onFile={(check) => {
              if (check.kind === 'ok') {
                setError(undefined);
                setStep({ kind: 'secret', header: check.header });
              } else {
                setError(fileError(m, check));
              }
            }}
            controller={controller}
          />
        ) : null}
        {step.kind === 'secret' ? (
          <OpenBackup
            controller={controller}
            header={step.header}
            onOpened={(exportedAt) => {
              setError(undefined);
              setStep({ kind: 'password', exportedAt });
            }}
            onDropped={back}
          />
        ) : null}
        {step.kind === 'password' ? (
          <RestorePassword
            controller={controller}
            working={working}
            replace={replace}
            exportedAt={step.exportedAt}
            onFailed={back}
          />
        ) : null}
      </Wizard>
    </Card>
  );
}

export function ChooseFile({
  controller,
  error,
  onFile,
}: {
  readonly controller: VaultController;
  readonly error: string | undefined;
  readonly onFile: (check: BackupFileCheck) => void;
}) {
  const { messages: m } = useLanguage();
  const [file, setFile] = useState<File>();
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <p className="text-copy">{m.restore.intro}</p>
      <FileDrop
        label={m.restore.file}
        accept=".bvault"
        file={file}
        disabled={reading}
        error={failed ? m.restore.openFailed : error}
        testId="restore-file"
        onFile={(chosen) => {
          setFailed(false);
          setFile(chosen);
        }}
      />
      <WizardActions>
        <Button
          disabled={!file || reading}
          busy={reading}
          data-testid="file-continue"
          onClick={() => {
            if (!file) return;
            setReading(true);
            setFailed(false);
            void controller.openBackupFile(file).then(
              (check) => {
                setReading(false);
                onFile(check);
              },
              () => {
                // An error the controller does not map: the form is usable again (CR-01).
                setReading(false);
                setFailed(true);
              },
            );
          }}
        >
          {m.wizard.continue}
        </Button>
      </WizardActions>
    </>
  );
}

export function OpenBackup({
  controller,
  header,
  onOpened,
  onDropped,
}: {
  readonly controller: VaultController;
  readonly header: BackupHeaderInfo;
  readonly onOpened: (exportedAt: number) => void;
  readonly onDropped: (message: string | undefined) => void;
}) {
  const { messages: m, language } = useLanguage();
  const [method, setMethod] = useState<'phrase' | 'password'>('phrase');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [opening, setOpening] = useState(false);
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(
    header.phraseCreatedAt,
  );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setOpening(true);
        setError(undefined);
        const typed =
          method === 'phrase'
            ? ({ kind: 'phrase', words: secret } as const)
            : ({ kind: 'password', password: secret } as const);
        // The secret leaves the field at once, whatever the result.
        setSecret('');
        void settledOpening(controller.openBackup(typed)).then((opening) => {
          setOpening(false);
          if (!opening) {
            // An error the controller does not map: the form is usable again, the file kept.
            setError(m.restore.openFailed);
            return;
          }
          if (opening.kind === 'ok') {
            onOpened(opening.exportedAt);
            return;
          }
          const message = openingError(m, opening, method);
          if (kept(opening)) setError(message);
          else onDropped(message);
        });
      }}
    >
      <Notice icon="info">
        <span data-testid="restore-header">
          {format(m.restore.header, { date, id: phraseLabel(header.phraseId) })}
        </span>
      </Notice>
      {header.hasExportPassword ? (
        // A segmented control over the two radios (D315), the field's width, under its label (D316).
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-label">{m.restore.method}</legend>
          <div className="flex rounded-control bg-subtle p-1 text-copy">
            {(['phrase', 'password'] as const).map((value) => (
              <label
                key={value}
                className={`${TARGET} relative flex flex-1 items-center justify-center rounded-control px-3 font-medium text-muted has-checked:bg-raised has-checked:text-fg has-checked:shadow-raised`}
              >
                <input
                  className="absolute inset-0 cursor-pointer appearance-none rounded-control"
                  type="radio"
                  aria-label={value === 'phrase' ? m.restore.byPhrase : m.restore.byPassword}
                  name="restore-method"
                  checked={method === value}
                  onChange={() => {
                    setMethod(value);
                    setSecret('');
                    setError(undefined);
                  }}
                />
                {value === 'phrase' ? m.restore.byPhrase : m.restore.byPassword}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {method === 'phrase' ? (
        <TextArea
          label={m.restore.phrase}
          mono
          autoCapitalize="none"
          autoFocus
          value={secret}
          error={error}
          onChange={(e) => {
            setSecret(e.target.value);
          }}
          data-testid="restore-phrase"
        />
      ) : (
        <Field
          label={m.restore.password}
          type="password"
          autoComplete="off"
          autoFocus
          value={secret}
          error={error}
          onChange={(e) => {
            setSecret(e.target.value);
          }}
          data-testid="restore-export-password"
        />
      )}
      <WizardActions>
        <Button type="submit" disabled={secret.trim() === '' || opening}>
          {opening ? m.restore.opening : m.restore.open}
        </Button>
      </WizardActions>
    </form>
  );
}

function RestorePassword({
  controller,
  working,
  replace,
  exportedAt,
  onFailed,
}: {
  readonly controller: VaultController;
  readonly working: boolean;
  readonly replace: boolean;
  readonly exportedAt: number;
  readonly onFailed: (message: string | undefined) => void;
}) {
  const { messages: m, language } = useLanguage();
  const [password, setPassword] = useState<string | null>(null);
  const [understood, setUnderstood] = useState(false);
  // A disabled button says why only when the confirmation is all that is missing (D298).
  const checkFirst = replace && !understood && password !== null;
  const checkFirstId = useId();
  const onChange = useCallback((p: string | null) => {
    setPassword(p);
  }, []);
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' }).format(
    exportedAt,
  );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!password || (replace && !understood)) return;
        void controller.restore(password, { replace }).then((outcome) => {
          if (outcome.kind !== 'ok') onFailed(restoreError(m, outcome));
        });
      }}
    >
      <Notice icon="check">
        <span data-testid="restore-opened">{format(m.restore.opened, { date })}</span>
      </Notice>
      <p className="text-copy">{m.restore.passwordIntro}</p>
      {/* A replacement's warning comes first, so the cursor does not skip it (D183, D234). */}
      <NewPassword
        label={m.restore.local}
        confirmLabel={m.restore.confirm}
        onChange={onChange}
        autoFocus={!replace}
      />
      {replace ? (
        <label className={`${TARGET} flex items-center gap-2 text-copy`}>
          <input
            type="checkbox"
            aria-label={m.replace.understand}
            checked={understood}
            onChange={(e) => {
              setUnderstood(e.target.checked);
            }}
            data-testid="replace-understood"
          />
          {m.replace.understand}
        </label>
      ) : null}
      {checkFirst ? (
        <p id={checkFirstId} className="text-sm text-muted" data-testid="replace-check-first">
          {m.replace.checkFirst}
        </p>
      ) : null}
      <WizardActions>
        <Button
          type="submit"
          disabled={!password || (replace && !understood) || working}
          aria-describedby={checkFirst ? checkFirstId : undefined}
        >
          {replace
            ? working
              ? m.replace.replacing
              : m.replace.submit
            : working
              ? m.restore.restoring
              : m.restore.submit}
        </Button>
      </WizardActions>
    </form>
  );
}

export function fileError(m: Messages, check: BackupFileCheck): string | undefined {
  switch (check.kind) {
    case 'ok':
    case 'unavailable':
      return undefined;
    case 'not-a-backup':
      return m.restore.notBackup;
    case 'newer-version':
      return m.restore.newerVersion;
    case 'malformed':
      return m.restore.malformed;
  }
}

/**
 * The opening once settled, or `undefined` when it rejected with an error the controller does not
 * map, so the form never waits on it forever (CR-01).
 */
export async function settledOpening(
  opening: Promise<BackupOpening>,
): Promise<BackupOpening | undefined> {
  try {
    return await opening;
  } catch {
    return undefined;
  }
}

/** Whether the file stays open for another try after this outcome. */
export function kept(opening: BackupOpening): boolean {
  return (
    opening.kind === 'wrong-secret' ||
    opening.kind === 'invalid-phrase' ||
    opening.kind === 'no-password-keyslot' ||
    opening.kind === 'kdf-failed'
  );
}

export function openingError(
  m: Messages,
  opening: BackupOpening,
  method: 'phrase' | 'password',
): string | undefined {
  const r = m.restore;
  switch (opening.kind) {
    case 'ok':
    case 'no-file':
      return undefined;
    case 'wrong-secret':
      return method === 'phrase' ? r.wrongPhrase : r.wrongPassword;
    case 'no-password-keyslot':
      return r.noPasswordKeyslot;
    case 'kdf-failed':
      return r.kdfFailed;
    case 'invalid-phrase':
      if (opening.reason === 'word-count') return m.settings.recoveryWordCount;
      if (opening.reason === 'checksum') return m.settings.recoveryChecksum;
      return format(m.settings.recoveryUnknownWord, { n: String(opening.position ?? '') });
    case 'not-a-backup':
      return r.notBackup;
    case 'newer-version':
    case 'newer-record':
      return r.newerVersion;
    case 'malformed':
    case 'corrupt':
      return r.corrupt;
    case 'envelope-mismatch':
    case 'master-key-mismatch':
    case 'public-key-mismatch':
      return r.inconsistent;
    case 'locked':
      return r.locked;
    case 'different-vault':
      return m.merge.differentVault;
    case 'corrupt-record':
      return opening.recordType !== undefined && opening.recordId !== undefined
        ? format(r.corruptRecord, {
            type: recordTypeName(m, opening.recordType),
            id: opening.recordId,
          })
        : r.corruptUnnamed;
  }
}

export function restoreError(m: Messages, outcome: RestoreOutcome): string | undefined {
  switch (outcome.kind) {
    case 'ok':
      return undefined;
    case 'locked':
    case 'no-backup':
      return m.restore.locked;
    case 'busy':
      return m.start.busy;
    case 'corrupt-record':
      return format(m.restore.corruptRecord, {
        type: recordTypeName(m, outcome.recordType),
        id: outcome.recordId,
      });
  }
}

/** What step 11 of a restore or a merge did with the backup's blobs (backup-format.md §8, D279). */
export function BlobNotices({
  session,
  blobs,
}: {
  readonly session: VaultSession;
  readonly blobs: BlobRestore;
}) {
  const m = useLanguage().messages;
  return (
    <>
      {blobs.stopped ? (
        <Notice>
          <span data-testid="blobs-stopped">{m.restore.blobsStopped}</span>
        </Notice>
      ) : null}
      {blobs.missing.length > 0 ? (
        <Notice>
          <span data-testid="blobs-missing">
            {format(m.restore.blobsMissing, { titles: itemTitles(m, session, blobs.missing) })}
          </span>
        </Notice>
      ) : null}
    </>
  );
}
