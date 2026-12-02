import {
  HlcReadOnlyError,
  type MappedImport,
  VaultLockedError,
  type VaultSession,
} from '@blindvault/vault';
import { useId, useState } from 'react';

import { type VaultController } from '../app/controller';
import { checkRoom } from '../app/attachments';
import {
  IMPORT_SOURCES,
  type ImportRead,
  type ImportSource,
  MAX_IMPORT_SIZE,
  importBlobLength,
  wipeImport,
} from '../app/import';
import { useLanguage } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { Button, Field, Notice, TARGET } from './components';
import { writeError } from './errors';
import { Icon } from './icons';
import { percent } from './StorageState';
import { FileDrop, Wizard, WizardActions } from './Wizard';

// Import (overview §15, D123, D125): source → file → passphrase for a `.blindpass` → preview →
// one commit into a new landing folder. Nothing is written before the confirmation, and a lock
// unmounts this screen, dropping what was read. One step at a time; the file's password is a step
// only when the file has one, so the count is set once it is read (D253). On a page of its own
// that opens at the first step, the source a chip per format (D317).

type Step =
  | { readonly kind: 'file' }
  | { readonly kind: 'passphrase'; readonly bytes: Uint8Array; readonly fileName: string }
  | {
      readonly kind: 'preview';
      readonly mapped: MappedImport;
      readonly fileName: string;
      readonly folder: string;
    }
  | {
      readonly kind: 'done';
      readonly count: number;
      readonly fileName: string;
      readonly folder: string;
    };

const SOURCES = Object.keys(IMPORT_SOURCES) as ImportSource[];

export function ImportItems({
  controller,
  session,
  onClose,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  /** Leaves the page: Cancel, and Close once imported. */
  readonly onClose: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const sourceLabel = useId();
  const [step, setStep] = useState<Step>({ kind: 'file' });
  const [source, setSource] = useState<ImportSource>('bitwarden');
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [withPassphrase, setWithPassphrase] = useState(false);
  const [file, setFile] = useState<File>();
  const name = IMPORT_SOURCES[source].name;

  const cancel = () => {
    setPassphrase('');
    if (step.kind === 'preview') wipeImport(step.mapped);
    onClose();
  };
  const read = async (bytes: Uint8Array, fileName: string, secret?: string) => {
    setBusy(true);
    const result = await controller.readImport(source, bytes, secret);
    setBusy(false);
    setPassphrase('');
    if (result.kind === 'ok') {
      const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(Date.now());
      setError(undefined);
      setStep({
        kind: 'preview',
        mapped: result.mapped,
        fileName,
        folder: format(m.import.folder, { source: name, date }),
      });
    } else if (result.kind === 'passphrase' || result.kind === 'wrong-passphrase') {
      setError(result.kind === 'wrong-passphrase' ? m.import.wrongPassphrase : undefined);
      setWithPassphrase(true);
      setStep({ kind: 'passphrase', bytes, fileName });
    } else if (result.kind === 'locked') {
      cancel();
    } else {
      setError(readError(m, result, name));
      setWithPassphrase(false);
      setStep({ kind: 'file' });
    }
  };

  const g = m.import.steps;
  const steps = [
    { name: g.file },
    ...(withPassphrase ? [{ name: g.passphrase }] : []),
    { name: g.preview },
    { name: g.done },
  ];
  const later = withPassphrase ? 1 : 0;
  const index = { file: 1, passphrase: 2, preview: 2 + later, done: 3 + later }[step.kind];
  return (
    <section className="flex flex-col gap-4" data-section="import">
      {!session.writable ? (
        <Notice>{m.import.readOnly}</Notice>
      ) : (
        <Wizard
          steps={steps}
          step={index}
          onCancel={step.kind === 'done' || busy ? undefined : cancel}
        >
          {step.kind === 'file' ? (
            <>
              <div
                role="radiogroup"
                aria-labelledby={sourceLabel}
                className="flex flex-col gap-2"
                data-testid="import-source"
              >
                <span id={sourceLabel} className="text-sm font-medium">
                  {m.import.source}
                </span>
                <div className="flex flex-wrap gap-2">
                  {SOURCES.map((s) => (
                    <label
                      key={s}
                      className={`${TARGET} flex cursor-pointer items-center rounded-full border px-3 py-2 text-sm font-medium has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-text has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${busy ? 'opacity-60' : ''} border-line bg-raised`}
                    >
                      <input
                        type="radio"
                        name={sourceLabel}
                        className="sr-only"
                        aria-label={IMPORT_SOURCES[s].name}
                        value={s}
                        checked={source === s}
                        disabled={busy}
                        onChange={() => {
                          setSource(s);
                          setError(undefined);
                        }}
                      />
                      {IMPORT_SOURCES[s].name}
                    </label>
                  ))}
                </div>
              </div>
              {source === 'onepassword' || source === 'dashlane' ? (
                // Their exports carry no passkey (D321, D326).
                <Notice>{format(m.import.noPasskeys, { source: name })}</Notice>
              ) : null}
              <Notice tone="warning" icon="triangle-alert">
                {m.import.plaintext}
              </Notice>
              <FileDrop
                label={m.import.file}
                accept={IMPORT_SOURCES[source].accept}
                file={file}
                disabled={busy}
                error={error}
                testId="import-file"
                onFile={(chosen) => {
                  // Refused before reading it into memory (D130).
                  if (chosen.size > MAX_IMPORT_SIZE) {
                    setFile(undefined);
                    setError(m.import.tooLarge);
                    return;
                  }
                  setError(undefined);
                  setFile(chosen);
                }}
              />
              <WizardActions>
                <Button
                  disabled={!file || busy}
                  busy={busy}
                  data-testid="file-continue"
                  onClick={() => {
                    if (!file) return;
                    setBusy(true);
                    void file
                      .arrayBuffer()
                      .then((buffer) => read(new Uint8Array(buffer), file.name));
                  }}
                >
                  {m.wizard.continue}
                </Button>
              </WizardActions>
            </>
          ) : null}
          {step.kind === 'passphrase' ? (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void read(step.bytes, step.fileName, passphrase);
              }}
            >
              <Field
                label={m.import.passphrase}
                hint={m.import.passphraseHint}
                type="password"
                value={passphrase}
                disabled={busy}
                error={error}
                data-testid="import-passphrase"
                onChange={(e) => {
                  setPassphrase(e.target.value);
                }}
              />
              <WizardActions>
                <Button type="submit" busy={busy} disabled={passphrase === ''}>
                  {busy ? m.import.opening : m.import.open}
                </Button>
              </WizardActions>
            </form>
          ) : null}
          {step.kind === 'preview' ? (
            <div className="flex flex-col gap-4" data-testid="import-preview">
              <div className="flex flex-col gap-4 rounded-card border border-line bg-raised p-4">
                <div className="flex items-center gap-3 border-b border-line pb-4">
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-text"
                  >
                    <Icon name="folder" />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold break-words">{step.folder}</span>
                    <span className="text-sm text-muted">{m.import.newFolder}</span>
                  </span>
                </div>
                <p>
                  {format(m.import.found, {
                    count: String(step.mapped.items.length),
                    folder: step.folder,
                  })}
                </p>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
                  <li>{format(m.import.skipped, { count: String(step.mapped.skipped) })}</li>
                  {step.mapped.attachments > 0 ? (
                    <li>
                      {format(m.import.attachmentsImported, {
                        count: String(step.mapped.attachments),
                      })}
                    </li>
                  ) : null}
                  <li>
                    {format(m.import.attachments, {
                      count: String(step.mapped.lostAttachments.missing),
                    })}
                  </li>
                  {step.mapped.lostAttachments.size > 0 ? (
                    <li data-testid="import-attachments-size">
                      {format(m.import.attachmentsSize, {
                        count: String(step.mapped.lostAttachments.size),
                      })}
                    </li>
                  ) : null}
                  {step.mapped.unlinked.length > 0 ? (
                    <li data-testid="import-attachments-unlinked" className="break-words">
                      {format(m.import.attachmentsUnlinked, {
                        count: String(step.mapped.unlinked.length),
                        files: step.mapped.unlinked.join(', '),
                      })}
                    </li>
                  ) : null}
                  <li>{format(m.import.notes, { count: String(step.mapped.notes) })}</li>
                  {step.mapped.passkeys > 0 ? (
                    <li>{format(m.import.passkeys, { count: String(step.mapped.passkeys) })}</li>
                  ) : null}
                  {(
                    [
                      ['counter', m.import.passkeysCounter],
                      ['user-handle', m.import.passkeysUserHandle],
                      ['format', m.import.passkeysFormat],
                    ] as const
                  ).map(([reason, text]) =>
                    step.mapped.lostPasskeys[reason] > 0 ? (
                      <li key={reason} data-testid={`import-passkeys-${reason}`}>
                        {format(text, { count: String(step.mapped.lostPasskeys[reason]) })}
                      </li>
                    ) : null,
                  )}
                </ul>
              </div>
              <Notice tone="warning" icon="triangle-alert">
                {m.import.plaintext}
              </Notice>
              {error ? (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              ) : null}
              {step.mapped.items.length > 0 ? (
                <WizardActions>
                  <Button
                    busy={busy}
                    data-testid="import-confirm"
                    onClick={() => {
                      setBusy(true);
                      // Room for every blob before the commit (attachments.md §8, D196).
                      checkRoom(
                        importBlobLength(step.mapped),
                        navigator.storage as StorageManager | undefined,
                      )
                        .then((room) => {
                          if (room.kind === 'no-room') {
                            throw new NoRoom(percent(language, room.usage, room.quota));
                          }
                          return session.importItems(step.folder, step.mapped.items);
                        })
                        .then(
                          () => {
                            wipeImport(step.mapped);
                            setBusy(false);
                            setError(undefined);
                            const { fileName, folder } = step;
                            setStep({
                              kind: 'done',
                              count: step.mapped.items.length,
                              fileName,
                              folder,
                            });
                          },
                          (e: unknown) => {
                            setBusy(false);
                            if (e instanceof VaultLockedError) return;
                            if (e instanceof NoRoom) {
                              setError(format(m.storage.nearlyFull, { percent: e.percent }));
                              return;
                            }
                            setError(
                              e instanceof HlcReadOnlyError ? m.import.readOnly : writeError(e, m),
                            );
                          },
                        );
                    }}
                  >
                    {busy ? null : <Icon name="download" className="me-2" />}
                    {busy ? m.import.importing : m.import.submit}
                  </Button>
                </WizardActions>
              ) : (
                <p className="text-sm">{m.import.nothing}</p>
              )}
            </div>
          ) : null}
          {step.kind === 'done' ? (
            <div className="flex flex-col gap-2" data-testid="import-result">
              <p role="status" className="flex gap-2 rounded-control bg-subtle px-3 py-2 text-sm">
                <span className="flex h-5 items-center">
                  <Icon name="check" />
                </span>
                {format(m.import.done, { count: String(step.count), folder: step.folder })}
              </p>
              <Notice tone="warning" icon="triangle-alert">
                {format(m.import.deleteFile, { file: step.fileName })}
              </Notice>
              <WizardActions>
                <Button onClick={onClose} data-testid="wizard-close">
                  {m.wizard.close}
                </Button>
              </WizardActions>
            </div>
          ) : null}
        </Wizard>
      )}
    </section>
  );
}

function readError(
  m: Messages,
  read: Extract<ImportRead, { readonly kind: 'rejected' | 'kdf-failed' }>,
  source: string,
): string {
  if (read.kind === 'kdf-failed') return m.import.kdfFailed;
  switch (read.reason) {
    case 'too-large':
      return m.import.tooLarge;
    case 'encrypted-export':
      return format(m.import.encrypted, { source });
    case 'missing-columns':
      return format(m.import.missingColumns, { source });
    case 'unsupported-version':
      return format(m.import.unsupportedVersion, { source });
    case 'invalid-item':
      return format(m.import.invalidItem, { number: String((read.item ?? 0) + 1) });
    case 'not-this-format':
      return format(m.import.notThisFormat, { source });
  }
}

/** The storage estimate leaves no room for the import's blobs. */
class NoRoom extends Error {
  constructor(readonly percent: string) {
    super('no room for the import');
  }
}
