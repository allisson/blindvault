import {
  AttachmentCorruptError,
  type AttachmentValue,
  BulkBlockedError,
  ContentInvalidError,
  FAVORITE_TAG,
  type Field,
  type Item,
  type PasskeyValue,
  type VaultSession,
  isFavorite,
  seedPhraseChecksumValid,
  shownTags,
} from '@blindvault/vault';
import { type ReactNode, useEffect, useId, useState } from 'react';

import { attachmentBlob, downloadName, saveAttachment } from '../app/attachments';
import { folderPath } from '../app/folders';
import { type Navigation } from '../app/nav';
import { alsoUsedIn } from '../app/password-health';
import { host, rowPassword } from '../app/row';
import { useLanguage } from '../i18n/context';
import { type Messages, format, roleName } from '../i18n/messages';
import { platform } from '../platform';
import {
  Alert,
  Badge,
  Button,
  ICON_ONLY,
  ITEM_TITLE,
  Notice,
  Overflow,
  TARGET,
} from './components';
import { writeError } from './errors';
import { useLayout, useSitePasskeysOff } from './hooks';
import { Icon, type IconName } from './icons';
import { Avatar, TEMPLATE_ICON, known } from './ItemRow';
import { FIELD_ACTIONS, FIELD_ROW, SecretView, useCopy } from './Secret';
import { RepeatedNote } from './PasswordHealth';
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
const ICON_BUTTON = `${TARGET} inline-flex min-w-10 shrink-0 items-center justify-center rounded-control text-action hover:bg-subtle`;

/** The same with its text: a field's copy, and on a desktop an attachment's download (D316, D368). */
const LABELLED_BUTTON = `min-h-11 inline-flex shrink-0 items-center rounded-control px-gutter text-base sm:rounded-small sm:px-3 sm:text-copy sm:pointer-fine:min-h-9 font-semibold text-action hover:bg-subtle`;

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
  const labelled = useLayout() === 'desktop';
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
        <span
          className="min-w-0 flex-1 text-sm break-words text-muted"
          data-testid="attachment-file"
        >
          {/* The name once: as the field's label when it has none (attachments.md §7, D312). */}
          {`${name === value.name ? '' : `${value.name} · `}${bytes(language, value.size)} · ${value.mediaType}`}
        </span>
        {held === true ? (
          <button
            type="button"
            aria-label={`${m.items.download}: ${name}`}
            title={labelled ? undefined : m.items.download}
            className={labelled ? LABELLED_BUTTON : ICON_BUTTON}
            onClick={download}
          >
            <Icon name="download" className={labelled ? 'me-2' : ''} />
            {labelled ? m.items.download : null}
          </button>
        ) : null}
      </span>
      {held === false ? (
        <span className="text-sm text-warning">{m.items.attachmentWaiting}</span>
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
      {value.userName !== undefined ? (
        <span className="text-sm break-words">{value.userName}</span>
      ) : null}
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
  row = false,
}: {
  readonly field: Field;
  readonly name: string;
  readonly clearSeconds: number;
  readonly session: VaultSession;
  /** Changes each time a sync writes a blob (attachments.md §7). */
  readonly blobWrites: number;
  /** Inside a `FIELD_ROW`: the parts are the grid's own. */
  readonly row?: boolean;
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
      return <SecretView value={value} label={name} clearSeconds={clearSeconds} row={row} />;
    case 'seed-phrase':
      return (
        <div className={row ? 'contents' : 'flex flex-col gap-1'}>
          <SecretView value={value} label={name} clearSeconds={clearSeconds} words row={row} />
          {seedPhraseChecksumValid(value) ? null : (
            <p className="col-span-2 text-copy text-warning">{m.items.checksum}</p>
          )}
        </div>
      );
    default:
      return (
        <span className={row ? 'contents' : 'flex items-center gap-1'}>
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{value}</span>
          <span className={row ? FIELD_ACTIONS : 'flex items-center gap-1'}>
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
              className={LABELLED_BUTTON}
              onClick={() => {
                copy(value);
              }}
            >
              <Icon
                name={checked ? 'check' : 'copy'}
                className={`me-2 ${checked ? 'text-success motion-safe:animate-pop' : ''}`}
              />
              {m.items.copy}
            </button>
          </span>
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
  const look =
    'inline-flex max-w-full items-center gap-1 rounded-full bg-subtle px-3 py-1 text-xs font-semibold text-action';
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

const CARD = 'rounded-card border border-line bg-raised';

/**
 * A titled card of the detail (D247), its heading above it (D316), or `quiet`: only for a screen
 * reader, as the first card's, which the template's chip already names (D368).
 */
function Section({
  title,
  quiet = false,
  children,
}: {
  readonly title: string;
  readonly quiet?: boolean;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className={quiet ? 'sr-only' : 'text-sm font-medium text-muted'}>
        {title}
      </h2>
      <div className={CARD}>{children}</div>
    </section>
  );
}

/** What a field holds, which decides its card (D316). */
function kind(field: Field): 'text' | 'totp' | 'file' | 'passkey' {
  const { value } = field;
  if (typeof value === 'string') return 'text';
  return 'blobId' in value ? 'file' : 'privateKey' in value ? 'passkey' : 'totp';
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
  const mobile = useLayout() === 'mobile';
  const sitePasskeysOff = useSitePasskeysOff();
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
  const favorite = item !== undefined && isFavorite(item);
  // The item stays open, and the button enabled, so the focus stays on it (D361).
  const toggleFavorite = () => {
    if (working) return;
    setWorking(true);
    setError(undefined);
    const write = favorite
      ? session.removeTag([id], FAVORITE_TAG)
      : session.addTag([id], FAVORITE_TAG);
    write.then(
      () => {
        setWorking(false);
        onChange();
        toast(favorite ? m.items.unfavorited : m.items.favorited);
      },
      (e: unknown) => {
        setWorking(false);
        const full =
          e instanceof BulkBlockedError && e.records.some((r) => r.reason === 'tag-limit');
        setError(full ? m.items.favoriteTagLimit : writeError(e, m));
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
  const all = item?.fields ?? [];
  const password = item && rowPassword(item);
  const alsoIn = alsoUsedIn(session, view, new Intl.Collator(language).compare);
  const fields = (list: readonly Field[]) => (
    <dl className="mx-4 divide-y divide-line">
      {list.map((field) => {
        const name = fieldName(m, item ?? { templateId: '' }, field);
        const shape = kind(field);
        // A file and a passkey are named by a heading line with their icon (D316).
        const titled = shape === 'file' || shape === 'passkey';
        const row = shape === 'text';
        const isRepeated = alsoIn.length > 0 && rated(field) && field.value === password;
        return (
          // Fields have no ID; their order is fixed while the item is shown.
          <div
            key={all.indexOf(field)}
            className={`py-3 ${row ? FIELD_ROW : 'flex flex-col gap-1'}`}
          >
            <dt
              className={`flex items-center gap-2 max-sm:has-[>span]:col-span-2 ${titled ? 'font-semibold' : 'text-sm text-muted'}`}
            >
              {titled ? (
                <Icon
                  name={shape === 'file' ? 'file-text' : 'fingerprint'}
                  className="text-muted"
                />
              ) : null}
              {name}
              {rated(field) && typeof field.value === 'string' ? (
                <WeakBadge value={field.value} />
              ) : null}
              {isRepeated ? (
                <Badge tone="warning" data-testid="repeated-badge">
                  {m.health.badge}
                </Badge>
              ) : null}
            </dt>
            <dd className={`text-value ${row ? 'contents' : titled ? 'ps-6' : ''}`}>
              <FieldValue
                field={field}
                name={name}
                clearSeconds={clearSeconds}
                session={session}
                blobWrites={blobWrites}
                row={row}
              />
              {isRepeated ? (
                <div className="col-span-2">
                  <RepeatedNote titles={alsoIn} nav={nav} />
                </div>
              ) : null}
              {shape === 'passkey' && sitePasskeysOff && !view.inTrash ? (
                // Sites reach it only through the switch (extension.md §7.1, D338).
                <p className="mt-1 text-sm text-muted" data-testid="passkey-not-offered">
                  {m.items.passkeyNotOffered}
                </p>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
  const texts = all.filter((f) => kind(f) === 'text');
  const roles = texts.filter((f) => f.role !== undefined);
  const others = texts.filter((f) => f.role === undefined);
  // A TOTP and a passkey each get a card of their own, the files one titled card (D316).
  const own = all.filter((f) => kind(f) === 'totp' || kind(f) === 'passkey');
  const files = all.filter((f) => kind(f) === 'file');
  const trashable = editable && !view.inTrash;

  return (
    <article
      className="flex w-full max-w-2xl flex-col gap-4 px-gutter pt-1 pb-4 sm:p-4 lg:max-w-3xl lg:p-8"
      aria-label={item?.title}
    >
      <header className="flex flex-wrap items-center gap-3">
        {item ? <Avatar title={item.title} size="large" /> : null}
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-2">
          <h1 className={`${ITEM_TITLE} break-words`}>{item?.title ?? m.items.newerTitle}</h1>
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
              {shownTags(item).map((tag) => (
                <Chip key={tag} icon="tag" label={m.items.tags} text={tag} />
              ))}
            </ul>
          ) : null}
        </div>
        {editable || duplicable ? (
          <div className="ms-auto flex items-center gap-2">
            {!editable ? null : view.inTrash ? (
              // An item in the trash allows only restore from the trash (D143).
              <Button
                variant="secondary"
                disabled={working}
                onClick={() => {
                  act(() => session.restoreItem(id), m.items.restored);
                }}
              >
                {m.items.restore}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  className={mobile ? ICON_ONLY : ''}
                  aria-pressed={favorite}
                  aria-label={mobile ? m.items.favorite : undefined}
                  title={mobile ? m.items.favorite : undefined}
                  onClick={toggleFavorite}
                >
                  <Icon
                    name="star"
                    className={`${mobile ? '' : 'me-2'} ${favorite ? 'fill-current text-accent-text' : ''}`}
                  />
                  {mobile ? null : m.items.favorite}
                </Button>
                <Button
                  variant="secondary"
                  disabled={working}
                  onClick={() => {
                    nav.open({ name: 'edit', id });
                  }}
                >
                  <Icon name="pencil" className="me-2" />
                  {m.items.edit}
                </Button>
              </>
            )}
            {!view.inTrash ? (
              // Out of the trash, History is always there, so the menu is never empty.
              <Overflow label={m.items.moreActions} bordered sheet>
                {duplicable ? (
                  <Button
                    small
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
                  small
                  variant="quiet"
                  className="text-left"
                  onClick={() => {
                    nav.open({ name: 'history', id });
                  }}
                >
                  <Icon name="history" className="me-2" />
                  {m.items.history}
                </Button>
                {trashable ? <hr className="my-1 border-line" /> : null}
                {trashable ? (
                  <Button
                    small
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
      {/* Beside the actions it answers, not below the fields and out of sight. */}
      {error ? <Alert>{error}</Alert> : null}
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
        <Section title={template ? m.templates[template] : m.items.otherFields} quiet={!!template}>
          {fields(roles)}
        </Section>
      ) : null}
      {others.length > 0 ? <Section title={m.items.otherFields}>{fields(others)}</Section> : null}
      {own.map((field) => (
        <div key={all.indexOf(field)} className={CARD}>
          {fields([field])}
        </div>
      ))}
      {files.length > 0 ? <Section title={m.items.attachments}>{fields(files)}</Section> : null}
      {item?.notes !== undefined ? (
        <Section title={m.items.notes}>
          <p className="px-4 pt-1 pb-3 break-words whitespace-pre-wrap">{item.notes}</p>
        </Section>
      ) : null}
      {!view.inTrash ? (
        // Beside the menu's entry (D254).
        <Button
          small
          variant="quiet"
          className="self-start"
          onClick={() => {
            nav.open({ name: 'history', id });
          }}
        >
          <Icon name="history" className="me-2" />
          {m.items.history}
        </Button>
      ) : null}
    </article>
  );
}
