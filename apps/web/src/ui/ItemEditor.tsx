import {
  FIELD_TYPES,
  type FieldType,
  TEMPLATES,
  type VaultSession,
  roleOf,
  template,
} from '@blindvault/vault';
import { useEffect, useId, useRef, useState } from 'react';

import { checkPick } from '../app/attachments';
import { folderPath, folderRows } from '../app/folders';
import { hex } from '../app/ids';

import {
  type Draft,
  type DraftErrors,
  type DraftField,
  type SealedDraft,
  addAttachment,
  addField,
  clearEdited,
  draftChanged,
  draftOf,
  inputOf,
  newDraft,
  prefillLogin,
  sealFiles,
} from '../app/item-draft';
import { type Navigation, type NewItemPrefill } from '../app/nav';
import { commandKey, saveShortcut } from '../app/shortcuts';
import { useLanguage, useMessages } from '../i18n/context';
import { type Messages, format, roleName } from '../i18n/messages';
import { platform } from '../platform';
import {
  Alert,
  Button,
  CardMark,
  ConfirmDialog,
  describedBy,
  Field,
  INPUT,
  ITEM_TITLE,
  Modal,
  Overflow,
  TARGET,
  TextArea,
} from './components';
import { writeError } from './errors';
import { Generator } from './Generator';
import { Icon } from './icons';
import { passkeyDate } from './ItemDetail';
import { TEMPLATE_ICON, type Template, known } from './ItemRow';
import { SecretInput } from './Secret';
import { bytes, percent } from './StorageState';
import { rated, useMeter } from './Strength';
import { useToast } from './Toast';

const INPUT_TYPES: Partial<Record<FieldType, string>> = {
  url: 'url',
  email: 'email',
  phone: 'tel',
};

function FieldEditor({
  draft,
  field,
  error,
  onChange,
  onRemove,
}: {
  readonly draft: Draft;
  readonly field: DraftField;
  readonly error: string | undefined;
  readonly onChange: (field: DraftField) => void;
  readonly onRemove: () => void;
}) {
  const m = useMessages();
  const [generating, setGenerating] = useState(false);
  const [shown, setShown] = useState(false);
  const matchDomainHint = useId();
  const custom = field.role === undefined;
  const t = template(draft.templateId);
  const def = field.role !== undefined && t ? roleOf(t, field.role) : undefined;
  const label = field.label.trim();
  const name =
    label !== ''
      ? label
      : ((field.role !== undefined ? roleName(m, draft.templateId, field.role) : undefined) ??
        m.fieldTypes[field.type]);
  const set = (value: string) => {
    onChange({ ...field, value });
  };
  // Informs only: a weak password is saved like any other (D249).
  const { meter, hint } = useMeter(field.value, rated(field));

  let input;
  if (field.type === 'totp') {
    // Masked like a secret: an otpauth:// URI holds the TOTP secret (D127).
    input = (
      <SecretInput
        label={name}
        value={field.value}
        onChange={set}
        error={error}
        hint={field.totp ? m.items.totpKeep : m.items.totpHint}
        placeholder={m.items.totpPlaceholder}
        shown={shown}
        onShownChange={setShown}
      />
    );
  } else if (field.type === 'secret' || field.type === 'seed-phrase') {
    input = (
      <SecretInput
        label={name}
        value={field.value}
        onChange={set}
        error={error}
        hint={hint}
        shown={shown}
        onShownChange={setShown}
        action={
          field.type === 'secret' ? (
            // Labelled, as in the prototype (D316).
            <Button
              small
              variant="secondary"
              onClick={() => {
                setGenerating(true);
              }}
            >
              <Icon name="refresh-cw" className="me-2" />
              {m.generator.generate}
            </Button>
          ) : null
        }
      />
    );
  } else if (field.type === 'long-text') {
    input = (
      <TextArea
        label={name}
        value={field.value}
        error={error}
        onChange={(e) => {
          set(e.target.value);
        }}
        data-testid={`input-${name}`}
      />
    );
  } else {
    const month = def?.monthPrecision === true;
    input = (
      <Field
        label={name}
        type={field.type === 'date' && !month ? 'date' : (INPUT_TYPES[field.type] ?? 'text')}
        inputMode={field.type === 'number' ? 'decimal' : undefined}
        placeholder={month ? m.items.monthFormat : undefined}
        value={field.value}
        error={error}
        onChange={(e) => {
          set(e.target.value);
        }}
        data-testid={`input-${name}`}
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {custom ? (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field
              label={`${m.items.fieldLabel} (${m.fieldTypes[field.type]})`}
              value={field.label}
              onChange={(e) => {
                onChange({ ...field, label: e.target.value });
              }}
              data-testid="custom-label"
            />
          </div>
          <Button small variant="quiet" onClick={onRemove}>
            {m.items.remove}
          </Button>
        </div>
      ) : null}
      {input}
      {field.type === 'url' ? (
        // Off by default: the extension fills on the exact origin only (extension.md §5.3, §5.4).
        <label className={`${TARGET} flex items-start gap-2 text-copy`}>
          <input
            type="checkbox"
            className="mt-1"
            aria-label={m.items.matchDomain}
            aria-describedby={matchDomainHint}
            checked={field.matchDomain === true}
            onChange={(e) => {
              onChange({ ...field, matchDomain: e.target.checked });
            }}
            data-testid="match-domain"
          />
          <span className="flex flex-col">
            {m.items.matchDomain}
            <span id={matchDomainHint} className="text-muted">
              {platform.kind === 'android'
                ? m.items.matchDomainHintAndroid
                : m.items.matchDomainHint}
            </span>
          </span>
        </label>
      ) : null}
      {meter}
      {generating ? (
        // A dialog, or a bottom sheet on a phone (D254).
        <Modal
          aria-label={m.generator.title}
          onCancel={() => {
            setGenerating(false);
          }}
        >
          <Generator
            onUse={(value) => {
              set(value);
              setGenerating(false);
            }}
            onCancel={() => {
              setGenerating(false);
            }}
          />
        </Modal>
      ) : null}
    </div>
  );
}

/**
 * A passkey in the editor: shown, and only removed, after the notice that its private key stays in
 * the item's history (extension.md §7.5, §7.6, D268). Only a site creates or changes one.
 */
function PasskeyField({
  field,
  onRemove,
}: {
  readonly field: DraftField;
  readonly onRemove: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const [confirming, setConfirming] = useState(false);
  const passkey = field.passkey;
  if (!passkey) return null;
  const label = field.label.trim();
  const date = passkeyDate(language, passkey);
  return (
    <div className="flex items-start gap-2" data-testid="passkey-field">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-label">{label !== '' ? label : m.fieldTypes.passkey}</span>
        <span className="text-value break-words">{passkey.rpId}</span>
        {passkey.userName !== undefined ? (
          <span className="break-words">{passkey.userName}</span>
        ) : null}
        {date !== undefined ? (
          <span className="text-sm text-muted">{format(m.items.passkeyCreated, { date })}</span>
        ) : null}
      </div>
      <Button
        small
        variant="quiet"
        onClick={() => {
          setConfirming(true);
        }}
      >
        {m.items.remove}
      </Button>
      {confirming ? (
        <ConfirmDialog
          data-testid="passkey-remove-confirm"
          title={format(m.items.passkeyRemoveTitle, { rpId: passkey.rpId })}
          confirm={m.items.passkeyRemove}
          cancel={m.items.passkeyKeep}
          onConfirm={() => {
            setConfirming(false);
            onRemove();
          }}
          onCancel={() => {
            setConfirming(false);
          }}
        >
          <CardMark name="fingerprint" tone="danger" />
          <p>{m.items.passkeyRemoveWhen}</p>
          {/* Its private key stays in the history, and the site keeps it (D268). */}
          <div
            role="note"
            className="flex flex-col gap-2 rounded-control bg-subtle px-3 py-2 text-copy"
          >
            <p>{m.items.passkeyRemoveHistory}</p>
            <p>{format(m.items.passkeyRemoveSite, { rpId: passkey.rpId })}</p>
          </div>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/**
 * An attachment in the editor's list (D316): its file is fixed, only its label is edited
 * (attachments.md §7). A stored file not yet on this device says so, as the detail does.
 */
function AttachmentRow({
  session,
  field,
  onChange,
  onRemove,
}: {
  readonly session: VaultSession;
  readonly field: DraftField;
  readonly onChange: (field: DraftField) => void;
  readonly onRemove: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const stored = field.attachment;
  const [held, setHeld] = useState<boolean>();
  useEffect(() => {
    if (!stored) return;
    let current = true;
    session.holdsBlob(stored.blobId).then(
      (holds) => {
        if (current) setHeld(holds);
      },
      // Locked: the vault goes with the screen.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [session, stored]);
  const file = stored ?? field.file;
  if (!file) return null;
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="attachment-row">
      <div className="flex items-start gap-3">
        <Icon name="file-text" className="mt-1 shrink-0 text-muted" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold break-words">{file.name}</span>
          {held === false ? (
            <span className="text-sm text-warning">{m.items.attachmentWaiting}</span>
          ) : (
            <span className="text-sm text-muted" data-testid="attachment-file">
              {bytes(language, file.size)}
            </span>
          )}
        </div>
        <Button small variant="quiet" onClick={onRemove}>
          {m.items.remove}
        </Button>
      </div>
      <Field
        label={m.items.fieldLabel}
        value={field.label}
        onChange={(e) => {
          onChange({ ...field, label: e.target.value });
        }}
        data-testid="custom-label"
      />
    </li>
  );
}

function fieldError(m: Messages, errors: DraftErrors | undefined, key: number) {
  const code = errors?.fields.get(key);
  return code ? m.errors[code] : undefined;
}

/**
 * "New item" (D316): each template a card with its icon and what it holds, then a way to import
 * from another password manager instead.
 */
function TemplatePicker({
  nav,
  onPick,
}: {
  readonly nav: Navigation;
  readonly onPick: (draft: Draft) => void;
}) {
  const m = useMessages();
  return (
    <div className="flex w-full max-w-5xl flex-col gap-4 px-gutter pt-1 pb-4 sm:p-4 lg:p-8">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className={`${ITEM_TITLE} me-auto`}>{m.items.new}</h1>
        <Button
          small
          variant="quiet"
          onClick={() => {
            nav.back();
          }}
        >
          {m.items.cancel}
        </Button>
      </div>
      <p className="text-muted">{m.items.chooseTemplate}</p>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TEMPLATES.map((t) => (
          <li key={t.id} className="flex">
            <button
              type="button"
              aria-describedby={known(t.id) ? `template-${t.id}` : undefined}
              className={`${TARGET} flex w-full flex-col items-start gap-2 rounded-card border border-line bg-raised p-4 text-left hover:bg-subtle`}
              onClick={() => {
                onPick(newDraft(t));
              }}
            >
              {known(t.id) ? (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-text">
                  <Icon name={TEMPLATE_ICON[t.id]} />
                </span>
              ) : null}
              <span className="font-semibold" data-testid="template-name">
                {m.templates[t.id as Template]}
              </span>
              {known(t.id) ? (
                // Its description, not part of its name.
                <span id={`template-${t.id}`} aria-hidden="true" className="text-sm text-muted">
                  {m.templateHints[t.id]}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      <Button
        small
        variant="quiet"
        className="-ms-gutter self-start sm:-ms-3"
        onClick={() => {
          nav.openSettings('import');
        }}
      >
        <Icon name="download" className="me-2" />
        {m.ready.importAction}
      </Button>
    </div>
  );
}

/** Creates an item (no `id`) or edits one; saving unchanged content writes nothing (D165). */
export function ItemEditor({
  session,
  id,
  prefill,
  nav,
  onChange,
}: {
  readonly session: VaultSession;
  readonly id?: Uint8Array;
  /** A new Login item's page, when the extension's popup opened it (D345). */
  readonly prefill?: NewItemPrefill | undefined;
  readonly nav: Navigation;
  readonly onChange: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const attachmentsLabel = useId();
  const folderLabel = useId();
  const folderPathId = useId();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | undefined>(() => {
    const item = id ? session.item(id)?.item : undefined;
    return item ? draftOf(item) : undefined;
  });
  // The draft as opened, or as the template made it: leaving with anything else asks first (D234).
  const [initial, setInitial] = useState(draft);
  const [errors, setErrors] = useState<DraftErrors>();
  const [failure, setFailure] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState<() => void>();
  const form = useRef<HTMLFormElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState<string>();
  const changed = useRef(false);
  changed.current = draft !== undefined && initial !== undefined && draftChanged(initial, draft);
  // Set in the submit itself: a navigation in the same moment as Save is not held (D210).
  const submitted = useRef(false);
  useEffect(
    () =>
      nav.guard((proceed) => {
        if (submitted.current || !changed.current) return false;
        setLeaving(() => proceed);
        return true;
      }),
    [nav],
  );
  // A refused save puts the cursor in the first field it marks (D234).
  useEffect(() => {
    if (errors) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  if (!draft) {
    if (id) return null;
    // A new item starts in the folder shown as the list, if any.
    const list = nav.list();
    return (
      <TemplatePicker
        nav={nav}
        onPick={(picked) => {
          const next = list.name === 'folder' ? { ...picked, folderId: list.id } : picked;
          // The page's values are changes: leaving with them asks first (D234, D345).
          setDraft(prefill ? prefillLogin(next, prefill) : next);
          setInitial(next);
        }}
      />
    );
  }
  const tree = session.tree(new Intl.Collator(language).compare);
  const folders = folderRows(tree);
  const folderKey = draft.folderId ? hex(draft.folderId) : '';
  // The whole path of a subfolder, which the indented list does not say (D315).
  const path = draft.folderId ? folderPath(tree, draft.folderId) : [];
  const templateName = m.templates[draft.templateId as Template];
  const attachments = draft.fields.filter((f) => f.type === 'attachment');
  const update = (next: Draft) => {
    // An error goes once its own input changes, not only at the next Save (D312).
    if (errors) setErrors(clearEdited(errors, draft, next));
    setDraft(next);
    setFailure(undefined);
  };
  const pick = (file: File) => {
    setRefused(undefined);
    void checkPick(file.size, navigator.storage as StorageManager | undefined).then((check) => {
      switch (check.kind) {
        case 'ok':
          setDraft((d) => d && addAttachment(d, file));
          setFailure(undefined);
          return;
        case 'empty':
          setRefused(m.items.attachmentEmpty);
          return;
        case 'too-large':
          setRefused(m.items.attachmentTooLarge);
          return;
        case 'no-room':
          setRefused(
            format(m.storage.nearlyFull, {
              percent: percent(language, check.usage, check.quota),
            }),
          );
      }
    });
  };

  return (
    <form
      ref={form}
      noValidate
      className="flex w-full max-w-2xl flex-col gap-4 px-gutter pt-1 pb-4 sm:p-4 lg:max-w-3xl lg:p-8"
      onKeyDown={(e) => {
        // Ctrl/⌘ + Enter saves from any field, the notes included; not from a dialog (D251).
        const inDialog = e.target instanceof Element && e.target.closest('dialog') !== null;
        if (!saveShortcut(e) || leaving || saving || inDialog) return;
        e.preventDefault();
        form.current?.requestSubmit();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const save = ({ draft: sealed, blobs, keys }: SealedDraft) => {
          // The session copies each key it writes: these copies go once the write settles (D278).
          const wipe = () => {
            for (const k of keys) k.fill(0);
          };
          const result = inputOf(sealed);
          if (!result.ok) {
            wipe();
            submitted.current = false;
            setSaving(false);
            setErrors(result.errors);
            setFailure(m.items.invalid);
            return;
          }
          setErrors(undefined);
          setSaving(true);
          submitted.current = true;
          const from = nav.current();
          const write = id
            ? session.updateItem(id, result.input, blobs).then(() => id)
            : session.createItem(result.input, blobs);
          write.finally(wipe).then(
            (saved) => {
              onChange();
              toast(m.items.saved);
              // An edit goes back to its item; a new item replaces the editor. Unless the user went
              // elsewhere meanwhile (D210).
              nav.follow(from, () => {
                if (id) nav.back();
                else nav.replace({ name: 'item', id: saved });
              });
            },
            (error: unknown) => {
              submitted.current = false;
              setSaving(false);
              setFailure(writeError(error, m));
            },
          );
        };
        if (!draft.fields.some((f) => f.file)) {
          save({ draft, blobs: [], keys: [] });
          return;
        }
        // Picked files are read and sealed now, not when picked (attachments.md §7).
        setSaving(true);
        submitted.current = true;
        sealFiles(draft).then(save, () => {
          submitted.current = false;
          setSaving(false);
          setFailure(m.items.attachmentUnreadable);
        });
      }}
    >
      {/* The template's mark, what is being done, and the title as typed (D316). */}
      <header className="flex items-center gap-3">
        <CardMark
          name={known(draft.templateId) ? TEMPLATE_ICON[draft.templateId] : 'file-text'}
          tone="accent"
        />
        <div className="flex min-w-0 flex-col">
          <h1 className="text-sm text-muted">
            {format(id ? m.items.editOf : m.items.newOf, { template: templateName })}
          </h1>
          {/* The Title field below says it to a screen reader. */}
          <p aria-hidden="true" className={`${ITEM_TITLE} break-words`}>
            {draft.title.trim() !== '' ? draft.title : templateName}
          </p>
        </div>
      </header>
      <Field
        label={m.items.title}
        value={draft.title}
        error={
          errors?.title === 'required'
            ? m.errors.titleRequired
            : errors?.title === 'too-long'
              ? m.errors.titleTooLong
              : undefined
        }
        onChange={(e) => {
          update({ ...draft, title: e.target.value });
        }}
        autoFocus
        data-testid="item-title"
      />
      {draft.fields.map((field) => {
        if (field.type === 'attachment') return null;
        const remove = () => {
          update({ ...draft, fields: draft.fields.filter((f) => f.key !== field.key) });
        };
        return field.type === 'passkey' ? (
          <PasskeyField key={field.key} field={field} onRemove={remove} />
        ) : (
          <FieldEditor
            key={field.key}
            draft={draft}
            field={field}
            error={fieldError(m, errors, field.key)}
            onChange={(next) => {
              update({
                ...draft,
                fields: draft.fields.map((f) => (f.key === next.key ? next : f)),
              });
            }}
            onRemove={remove}
          />
        );
      })}
      <div className="flex flex-wrap gap-2">
        {/* Each type a choice of a menu (D316). An attachment is added from a file
            (attachments.md §7), a passkey only by a site (extension.md §7.6), never as an empty
            field. */}
        <Overflow label={m.items.addField} text bordered sheet testId="add-field">
          {FIELD_TYPES.filter((t) => t !== 'attachment' && t !== 'passkey').map((t) => (
            <Button
              small
              key={t}
              variant="quiet"
              className="justify-start text-start"
              onClick={() => {
                update(addField(draft, t));
              }}
              data-testid={`add-field-${t}`}
            >
              {m.fieldTypes[t]}
            </Button>
          ))}
        </Overflow>
      </div>
      {attachments.length > 0 || session.writable ? (
        <section aria-labelledby={attachmentsLabel} className="flex flex-col gap-2">
          <h2 id={attachmentsLabel} className="text-label">
            {m.items.attachments}
          </h2>
          {attachments.length > 0 ? (
            <ul className="divide-y divide-line rounded-card border border-line bg-raised px-4">
              {attachments.map((field) => (
                <AttachmentRow
                  key={field.key}
                  session={session}
                  field={field}
                  onChange={(next) => {
                    update({
                      ...draft,
                      fields: draft.fields.map((f) => (f.key === next.key ? next : f)),
                    });
                  }}
                  onRemove={() => {
                    update({ ...draft, fields: draft.fields.filter((f) => f.key !== field.key) });
                  }}
                />
              ))}
            </ul>
          ) : null}
          {session.writable ? (
            // One file at a time, checked when picked and read only when saved (attachments.md §7).
            <>
              <input
                ref={picker}
                type="file"
                hidden
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) pick(file);
                }}
                data-testid="attachment-input"
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  small
                  variant="secondary"
                  onClick={() => {
                    picker.current?.click();
                  }}
                >
                  <Icon name="upload" className="me-2" />
                  {m.items.addAttachment}
                </Button>
                <span className="text-sm text-muted">{m.items.attachmentLimit}</span>
              </div>
              {refused ? (
                <Alert className="flex gap-2">
                  <span className="flex h-5 items-center">
                    <Icon name="circle-alert" />
                  </span>
                  <span>{refused}</span>
                </Alert>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
      <label className="flex flex-col gap-1 text-label">
        <span id={folderLabel}>{m.folders.folder}</span>
        <select
          className={INPUT}
          aria-describedby={describedBy(
            platform.kind,
            folderLabel,
            path.length > 1 ? folderPathId : undefined,
          )}
          value={folderKey}
          onChange={(e) => {
            const picked = folders.find((r) => hex(r.folder.id) === e.target.value);
            update({ ...draft, folderId: picked?.folder.id });
          }}
          data-testid="item-folder"
        >
          <option value="">{m.folders.root}</option>
          {folderKey !== '' && !folders.some((r) => hex(r.folder.id) === folderKey) ? (
            // A folder not shown in the tree: kept unless the user picks another (D14).
            <option value={folderKey}>{m.folders.root}</option>
          ) : null}
          {folders.map((r) => (
            <option key={hex(r.folder.id)} value={hex(r.folder.id)}>
              {`${'\u00a0\u00a0'.repeat(r.depth)}${r.folder.name}`}
            </option>
          ))}
        </select>
        {path.length > 1 ? (
          <span id={folderPathId} className="font-normal text-muted" data-testid="item-folder-path">
            {path.join(' / ')}
          </span>
        ) : null}
      </label>
      <Field
        label={m.items.tags}
        hint={m.items.tagsHint}
        value={draft.tags}
        error={
          errors?.tags === 'too-many'
            ? m.errors.tagsTooMany
            : errors?.tags === 'too-many-favorite'
              ? m.errors.tagsTooManyFavorite
              : errors?.tags === 'too-long'
                ? m.errors.tagTooLong
                : undefined
        }
        onChange={(e) => {
          update({ ...draft, tags: e.target.value });
        }}
        data-testid="item-tags"
      />
      <TextArea
        label={m.items.notes}
        value={draft.notes}
        onChange={(e) => {
          update({ ...draft, notes: e.target.value });
        }}
        data-testid="item-notes"
      />
      {failure ? (
        <p role="alert" className="text-copy text-danger">
          {failure}
        </p>
      ) : null}
      {/* Fixed at the bottom of the pane, so Save never scrolls away (D254). */}
      <div className="sticky bottom-0 z-10 -mx-gutter -mb-4 sm:-mx-4 flex flex-wrap justify-end gap-2 border-t border-line bg-surface px-gutter sm:px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:*:flex-1">
        {/* Says when leaving would ask first (D234, D315). */}
        <p
          className="me-auto self-center text-sm text-muted max-sm:basis-full! empty:hidden"
          data-testid="unsaved"
        >
          {changed.current ? m.items.unsaved : null}
        </p>
        <Button
          variant="secondary"
          onClick={() => {
            nav.back();
          }}
        >
          {m.items.cancel}
        </Button>
        <Button
          type="submit"
          disabled={saving}
          title={`${m.items.save} (${commandKey(navigator.userAgent)} Enter)`}
          aria-keyshortcuts="Control+Enter Meta+Enter"
        >
          {saving ? m.items.saving : m.items.save}
        </Button>
      </div>
      {leaving ? (
        <ConfirmDialog
          data-testid="discard-confirm"
          title={m.items.discardTitle}
          confirm={m.items.discard}
          cancel={m.items.keepEditing}
          onConfirm={() => {
            setLeaving(undefined);
            leaving();
          }}
          onCancel={() => {
            setLeaving(undefined);
          }}
        >
          <p>
            {initial?.title.trim()
              ? format(m.items.discardWarningOf, { title: initial.title.trim() })
              : m.items.discardWarning}
          </p>
        </ConfirmDialog>
      ) : null}
    </form>
  );
}
