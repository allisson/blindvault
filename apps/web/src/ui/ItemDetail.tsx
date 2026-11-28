import {
  AttachmentCorruptError,
  type AttachmentValue,
  ContentInvalidError,
  type Field,
  type Item,
  type PasskeyValue,
  type VaultSession,
  seedPhraseChecksumValid,
} from '@blindvault/vault';
import { type ReactNode, useEffect, useId, useState } from 'react';

import { attachmentBlob, downloadName, saveAttachment } from '../app/attachments';
import { folderPath } from '../app/folders';
import { type Navigation } from '../app/nav';
import { host } from '../app/row';
import { useLanguage } from '../i18n/context';
import { type Messages, format, roleName } from '../i18n/messages';
import { platform } from '../platform';
import { Button, Notice, Overflow, TARGET } from './components';
import { writeError } from './errors';
import { Icon, type IconName } from './icons';
import { Avatar, TEMPLATE_ICON, known } from './ItemRow';
import { SecretView, useCopy } from './Secret';
import { bytes } from './StorageState';
import { WeakBadge, rated } from './Strength';
import { useToast } from './Toast';
import { TotpView } from './Totp';

/** A field's name: the user's label, else its role's localized name (D165). */
export function fieldName(m: Messages, item: Pick<Item, 'templateId'>, field: Field): string {
  return (
    field.label ??
    (field.role !== undefined ? roleName(m, item.templateId, field.role) : undefined) ??
    field.role ??
    // An attachment without a label is shown by its name (D278), a passkey by its type (D288).
    (typeof field.value === 'string'
      ? ''
      : 'blobId' in field.value
        ? field.value.name
        : 'privateKey' in field.value
          ? m.fieldTypes.passkey
          : '')
  );
}

/** Only `http` and `https` are opened (record-content.md §4, D83). */
function openable(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** An icon button of a field that is not secret: named by its action and the field (D254). */
const ICON_BUTTON = `${TARGET} inline-flex min-w-10 shrink-0 items-center justify-center rounded-control text-fg hover:bg-subtle`;

/**
 * An attachment as text, with no preview (D273), and its download while this device holds its blob;
 * read-only does not stop it. Without the blob it says it waits for a sync, and checks again each
 * time a sync writes a blob (attachments.md §7).
 */
function AttachmentView({
  value,
  name,
  session,
  blobWrites,
}: {
  readonly value: AttachmentValue;
  readonly name: string;
  readonly session: VaultSession;
  readonly blobWrites: number;
}) {
  const { messages: m, language } = useLanguage();
  const [held, setHeld] = useState<boolean>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current = true;
    session.holdsBlob(value.blobId).then(
      (holds) => {
        if (current) setHeld(holds);
      },
      // Locked: the vault goes with the screen.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [session, value, blobWrites]);
  const download = () => {
    setError(undefined);
    session.openAttachment(value).then(
      (opened) => {
        if (!opened) {
          setHeld(false);
          return;
        }
        if (!platform.files) {
          saveAttachment(opened, value.name);
          return;
        }
        // Android saves through its shell (android.md §6.2); a cancelled picker says nothing.
        platform.files.save(attachmentBlob(opened), downloadName(value.name)).catch(() => {
          setError(m.items.attachmentNotSaved);
        });
      },
      (e: unknown) => {
        setError(
          e instanceof AttachmentCorruptError ? m.items.attachmentCorrupt : writeError(e, m),
        );
      },
    );
  };
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-1">
        <span className="min-w-0 flex-1 break-words" data-testid="attachment-file">
          {/* The name once: as the field's label when it has none (attachments.md §7, D312). */}
          {`${name === value.name ? '' : `${value.name} · `}${bytes(language, value.size)} · ${value.mediaType}`}
        </span>
        {held === true ? (
          <button
            type="button"
            aria-label={`${m.items.download}: ${name}`}
            title={m.items.download}
            className={ICON_BUTTON}
            onClick={download}
          >
            <Icon name="download" />
          </button>
        ) : null}
      </span>
      {held === false ? (
        <span className="text-sm text-muted">{m.items.attachmentWaiting}</span>
      ) : null}
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/** When a passkey was created, `undefined` beyond the dates the browser can show. */
export function passkeyDate(language: string, value: PasskeyValue): string | undefined {
  const date = new Date(Number(value.createdAt));
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(date);
}

/**
 * A passkey (extension.md §7.6, D288): its site, user name and creation date. Never its private key
 * or `userHandle`, and no copy of them.
 */
function PasskeyView({ value }: { readonly value: PasskeyValue }) {
  const { messages: m, language } = useLanguage();
  const date = passkeyDate(language, value);
  return (
    <span className="flex flex-col gap-1" data-testid="passkey">
      <span className="break-words">{value.rpId}</span>
      {value.userName !== undefined ? <span className="break-words">{value.userName}</span> : null}
      {date !== undefined ? (
        <span className="text-sm text-muted">{format(m.items.passkeyCreated, { date })}</span>
      ) : null}
    </span>
  );
}

export function FieldValue({
  field,
  name,
  clearSeconds,
  session,
  blobWrites,
}: {
  readonly field: Field;
  readonly name: string;
  readonly clearSeconds: number;
  readonly session: VaultSession;
  /** Changes each time a sync writes a blob (attachments.md §7). */
  readonly blobWrites: number;
}) {
  const m = useLanguage().messages;
  const { copy, checked } = useCopy(clearSeconds);
  const { value } = field;
  if (typeof value !== 'string' && 'blobId' in value) {
    return <AttachmentView value={value} name={name} session={session} blobWrites={blobWrites} />;
  }
  if (typeof value !== 'string' && 'privateKey' in value) return <PasskeyView value={value} />;
  if (typeof value !== 'string') {
    return <TotpView value={value} name={name} clearSeconds={clearSeconds} />;
  }
  switch (field.type) {
    case 'secret':
      return <SecretView value={value} label={name} clearSeconds={clearSeconds} />;
    case 'seed-phrase':
      return (
        <div className="flex flex-col gap-1">
          <SecretView value={value} label={name} clearSeconds={clearSeconds} words />
          {seedPhraseChecksumValid(value) ? null : (
            <p className="text-sm text-warning">{m.items.checksum}</p>
          )}
        </div>
      );
    default:
      return (
        <span className="flex items-center gap-1">
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{value}</span>
          {field.type === 'url' && openable(value) ? (
            <a
              href={value}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              aria-label={`${m.items.open}: ${name}`}
              title={m.items.open}
              className={ICON_BUTTON}
            >
              <Icon name="external-link" />
            </a>
          ) : null}
          <button
            type="button"
            aria-label={`${m.items.copy}: ${name}`}
            title={m.items.copy}
            className={ICON_BUTTON}
            onClick={() => {
              copy(value);
            }}
          >
            <Icon
              name={checked ? 'check' : 'copy'}
              className={checked ? 'text-success motion-safe:animate-pop' : ''}
            />
          </button>
        </span>
      );
  }
}

/** A chip of the detail's header (D247): an icon, named when the text alone does not say what it is. */
function Chip({
  icon,
  label,
  text,
  onClick,
}: {
  readonly icon: IconName;
  readonly label?: string;
  readonly text: string;
  /** Opens what the chip names: the item's folder (D315). */
  readonly onClick?: () => void;
}) {
  const content = (
    <>
      <Icon name={icon} {...(label === undefined ? {} : { label })} className="size-3.5!" />
      <span className="truncate">{text}</span>
    </>
  );
  const look = 'inline-flex max-w-full items-center gap-1 rounded-full bg-subtle px-3 py-1 text-xs';
  return onClick ? (
    <li className="flex max-w-full">
      <button
        type="button"
        className={`${look} underline-offset-2 hover:underline pointer-coarse:min-h-11`}
        onClick={onClick}
      >
        {content}
      </button>
    </li>
  ) : (
    <li className={look}>{content}</li>
  );
}

/** A titled card of the detail (D247). */
function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="rounded-card border border-line bg-raised shadow-raised"
    >
      <h2 id={id} className="px-4 pt-3 text-label font-semibold text-muted uppercase">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function ItemDetail({
  session,
  id,
  nav,
  onChange,
  blobWrites,
}: {
  readonly session: VaultSession;
  readonly id: Uint8Array;
  readonly nav: Navigation;
  readonly onChange: () => void;
  /** Changes each time a sync writes a blob (attachments.md §7). */
  readonly blobWrites: number;
}) {
  const { messages: m, language } = useLanguage();
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const toast = useToast();
  const view = session.item(id);
  if (!view) return null;
  const { item } = view;
  const editable = item !== undefined && view.readOnly === undefined && session.writable;
  // Not for content from a newer app version, nor in the trash; beyond the future-clock bound
  // it is, since the copy takes a fresh HLC (D140).
  const duplicable = item !== undefined && !view.inTrash && session.writable;

  const act = (write: () => Promise<unknown>, done: string) => {
    setWorking(true);
    setError(undefined);
    write().then(
      () => {
        onChange();
        nav.close(id);
        toast(done);
      },
      (e: unknown) => {
        setWorking(false);
        setError(writeError(e, m));
      },
    );
  };
  const duplicate = () => {
    setWorking(true);
    setError(undefined);
    const from = nav.current();
    session.duplicateItem(id, m.items.copySuffix).then(
      (copy) => {
        onChange();
        nav.follow(from, () => {
          nav.select({ name: 'item', id: copy });
        });
      },
      (e: unknown) => {
        setWorking(false);
        setError(
          e instanceof ContentInvalidError && e.what === 'title'
            ? m.items.copyTitleTooLong
            : writeError(e, m),
        );
      },
    );
  };

  const clearSeconds = session.preferences.clipboardClearSeconds;
  const template = item !== undefined && known(item.templateId) ? item.templateId : undefined;
  const folderId =
    item?.folderId && session.folder(item.folderId)?.inTrash === false ? item.folderId : undefined;
  // Its whole path, as the tree shows it (D14, D315).
  const folder = folderId
    ? folderPath(session.tree(new Intl.Collator(language).compare), folderId).join(' / ')
    : undefined;
  const url = item?.fields.find(
    (f) => f.type === 'url' && typeof f.value === 'string' && f.value.trim() !== '',
  )?.value;
  const fields = (list: readonly Field[]) => (
    <dl className="divide-y divide-line">
      {list.map((field, i) => {
        const name = fieldName(m, item ?? { templateId: '' }, field);
        return (
          // Fields have no ID; their order is fixed while the item is shown.
          <div key={i} className="flex flex-col gap-1 px-4 py-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-muted">
              {name}
              {rated(field) && typeof field.value === 'string' ? (
                <WeakBadge value={field.value} />
              ) : null}
            </dt>
            <dd className="text-value">
              <FieldValue
                field={field}
                name={name}
                clearSeconds={clearSeconds}
                session={session}
                blobWrites={blobWrites}
              />
            </dd>
          </div>
        );
      })}
    </dl>
  );
  const roles = item?.fields.filter((f) => f.role !== undefined) ?? [];
  const others = item?.fields.filter((f) => f.role === undefined) ?? [];
  const trashable = editable && !view.inTrash;

  return (
    <article className="flex w-full max-w-2xl flex-col gap-4 p-4" aria-label={item?.title}>
      <header className="flex flex-wrap items-start gap-3">
        {item ? <Avatar title={item.title} templateId={item.templateId} large /> : null}
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-2">
          <h1 className="text-title break-words">{item?.title ?? m.items.newerTitle}</h1>
          {item ? (
            <ul className="flex flex-wrap gap-2">
              {template ? (
                <Chip icon={TEMPLATE_ICON[template]} text={m.templates[template]} />
              ) : null}
              {typeof url === 'string' ? <Chip icon="globe" text={host(url.trim())} /> : null}
              {folderId && folder ? (
                <Chip
                  icon="folder"
                  label={m.folders.folder}
                  text={folder}
                  onClick={() => {
                    nav.showList({ name: 'folder', id: folderId });
                  }}
                />
              ) : null}
              {item.tags.map((tag) => (
                <Chip key={tag} icon="tag" label={m.items.tags} text={tag} />
              ))}
            </ul>
          ) : null}
        </div>
        {editable || duplicable ? (
          <div className="ms-auto flex items-center gap-1">
            {!editable ? null : view.inTrash ? (
              // An item in the trash allows only restore from the trash (D143).
              <Button
                disabled={working}
                onClick={() => {
                  act(() => session.restoreItem(id), m.items.restored);
                }}
              >
                {m.items.restore}
              </Button>
            ) : (
              <Button
                disabled={working}
                onClick={() => {
                  nav.open({ name: 'edit', id });
                }}
              >
                <Icon name="pencil" className="me-2" />
                {m.items.edit}
              </Button>
            )}
            {!view.inTrash ? (
              // Out of the trash, History is always there, so the menu is never empty.
              <Overflow label={m.items.moreActions}>
                {duplicable ? (
                  <Button
                    variant="quiet"
                    className="text-left"
                    disabled={working}
                    onClick={duplicate}
                  >
                    <Icon name="copy-plus" className="me-2" />
                    {m.items.duplicate}
                  </Button>
                ) : null}
                <Button
                  variant="quiet"
                  className="text-left"
                  onClick={() => {
                    nav.open({ name: 'history', id });
                  }}
                >
                  <Icon name="history" className="me-2" />
                  {m.items.history}
                </Button>
                {trashable ? (
                  <Button
                    variant="quiet"
                    className="text-left text-danger!"
                    disabled={working}
                    onClick={() => {
                      act(() => session.trashItem(id), m.items.trashed);
                    }}
                  >
                    <Icon name="trash-2" className="me-2" />
                    {m.items.moveToTrash}
                  </Button>
                ) : null}
              </Overflow>
            ) : null}
          </div>
        ) : null}
      </header>
      {view.readOnly === 'newer-content' ? <Notice>{m.items.readOnlyNewer}</Notice> : null}
      {view.readOnly === 'future-clock' ? <Notice>{m.items.readOnlyClock}</Notice> : null}
      {view.inTrash && view.purgeAt !== undefined ? (
        <Notice icon="trash-2">
          {format(m.items.inTrash, {
            date: new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(view.purgeAt),
          })}
        </Notice>
      ) : null}
      {roles.length > 0 ? (
        <Section title={template ? m.templates[template] : m.items.otherFields}>
          {fields(roles)}
        </Section>
      ) : null}
      {others.length > 0 ? <Section title={m.items.otherFields}>{fields(others)}</Section> : null}
      {item?.notes !== undefined ? (
        <Section title={m.items.notes}>
          <p className="px-4 pt-1 pb-3 break-words whitespace-pre-wrap">{item.notes}</p>
        </Section>
      ) : null}
      {!view.inTrash ? (
        // Beside the menu's entry (D254).
        <Button
          variant="quiet"
          className="self-start text-muted"
          onClick={() => {
            nav.open({ name: 'history', id });
          }}
        >
          <Icon name="history" className="me-2" />
          {m.items.history}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </article>
  );
}
