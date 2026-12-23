import {
  HlcReadOnlyError,
  type MappedImport,
  VaultLockedError,
  type VaultSession,
} from '@blindvault/vault';
import { useEffect, useId, useRef, useState } from 'react';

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
import { Button, Notice, TARGET } from './components';
import { writeError } from './errors';
import { Icon } from './icons';
import { percent } from './StorageState';
import { FileDrop, Wizard, WizardActions } from './Wizard';

// Import (overview §15, D123, D125): source → file → preview → one commit into a new landing
// folder. Nothing is written before the confirmation, and a lock unmounts this screen, wiping the
// keys of what was read, as leaving the page does (D332). One step at a time (D253). On a page of its own that opens at the first step, the
// source a chip per format (D317).

type Step =
  | { readonly kind: 'file' }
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
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File>();
  const name = IMPORT_SOURCES[source].name;
  // The step as the unmount sees it, and whether a read ending later still has a screen.
  const current = useRef(step);
  useEffect(() => {
    current.current = step;
  }, [step]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (current.current.kind === 'preview') wipeImport(current.current.mapped);
    };
  }, []);
  // No asset update is offered while this page holds what it read (D334).
  useEffect(() => controller.holdUpdates(), [controller]);

  const cancel = () => {
    if (step.kind === 'preview') wipeImport(step.mapped);
    onClose();
  };
  const read = async (file: File) => {
    setBusy(true);
    let result: Awaited<ReturnType<VaultController['readImport']>>;
    try {
      result = await controller.readImport(source, new Uint8Array(await file.arrayBuffer()));
    } catch {
      // The file could not be read (removed, no permission): the wizard still answers (D332).
      result = { kind: 'rejected', reason: 'not-this-format' };
    } finally {
      setBusy(false);
    }
    if (!mounted.current) {
      if (result.kind === 'ok') wipeImport(result.mapped);
      return;
    }
    const fileName = file.name;
    if (result.kind === 'ok') {
      const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(Date.now());
      setError(undefined);
      setStep({
        kind: 'preview',
        mapped: result.mapped,
        fileName,
        folder: format(m.import.folder, { source: name, date }),
      });
    } else if (result.kind === 'locked') {
      cancel();
    } else {
      setError(readError(m, result, name));
      setStep({ kind: 'file' });
    }
  };

  const g = m.import.steps;
  const steps = [{ name: g.file }, { name: g.preview }, { name: g.done }];
  const index = { file: 1, preview: 2, done: 3 }[step.kind];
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
                <span id={sourceLabel} className="text-label text-action">
                  {m.import.source}
                </span>
                <div className="flex flex-wrap gap-2">
                  {SOURCES.map((s) => (
                    <label
                      key={s}
                      className={`${TARGET} flex cursor-pointer items-center rounded-full border px-3 py-2 text-copy font-medium has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-text has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${busy ? 'opacity-60' : ''} border-line bg-raised`}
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
                    if (file) void read(file);
                  }}
                >
                  {m.wizard.continue}
                </Button>
              </WizardActions>
            </>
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
                <p role="alert" className="text-copy text-danger">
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
                            if (e instanceof VaultLockedError) {
                              wipeImport(step.mapped);
                              return;
                            }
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
                <p className="text-copy">{m.import.nothing}</p>
              )}
            </div>
          ) : null}
          {step.kind === 'done' ? (
            <div className="flex flex-col gap-2" data-testid="import-result">
              <p role="status" className="flex gap-2 rounded-control bg-subtle px-3 py-2 text-copy">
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
  read: Extract<ImportRead, { readonly kind: 'rejected' }>,
  source: string,
): string {
  switch (read.reason) {
    case 'too-large':
      return m.import.tooLarge;
    case 'encrypted-export':
      return format(m.import.encrypted, { source });
    case 'missing-columns':
      return format(m.import.missingColumns, { source });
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
