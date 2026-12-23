import { type BlockedRecord, type VaultSession } from '@blindvault/vault';
import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import {
  type FolderFailure,
  folderFailure,
  folderNameOf,
  folderRows,
  moveTargets,
  treeItems,
} from '../app/folders';
import { hex } from '../app/ids';
import { type ListScreen, type Navigation, isMain } from '../app/nav';
import { useLanguage, useMessages } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { platform } from '../platform';
import {
  Button,
  describedBy,
  DESTINATION,
  Field,
  INPUT,
  Notice,
  Overflow,
  ROW,
} from './components';
import { useLayout } from './hooks';
import { Icon, type IconName } from './icons';

function recordName(session: VaultSession, r: BlockedRecord, m: Messages): string {
  const folder = session.folder(r.recordId);
  if (folder) return folder.name;
  return session.item(r.recordId)?.item?.title ?? m.items.newerTitle;
}

export function FailureMessage({
  session,
  failure,
}: {
  readonly session: VaultSession;
  readonly failure: FolderFailure | undefined;
}) {
  const m = useMessages();
  if (!failure) return null;
  return (
    <div role="alert" className="flex flex-col gap-1 text-copy text-danger">
      {failure.kind === 'message' ? (
        <p>{failure.text}</p>
      ) : (
        <>
          <p>{m.folders.blocked}</p>
          <ul className="list-disc pl-5">
            {failure.records.map((r) => (
              <li key={hex(r.recordId)}>
                {recordName(session, r, m)}:{' '}
                {r.reason === 'future-clock'
                  ? m.folders['future-clock']
                  : m.folders['newer-content']}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** A one-field form for a folder name: create or rename. */
function NameForm({
  initial,
  submit,
  onDone,
  session,
}: {
  readonly initial: string;
  readonly submit: (name: string) => Promise<unknown>;
  readonly onDone: () => void;
  readonly session: VaultSession;
}) {
  const m = useMessages();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<FolderFailure>();
  return (
    <form
      noValidate
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const result = folderNameOf(name);
        if (!result.ok) {
          setError(
            result.error === 'required'
              ? m.folders.nameRequired
              : result.error === 'too-long'
                ? m.folders.nameTooLong
                : m.folders.nameSingleLine,
          );
          return;
        }
        submit(result.name).then(onDone, (err: unknown) => {
          setFailure(folderFailure(err, m));
        });
      }}
    >
      <Field
        label={m.folders.name}
        value={name}
        error={error}
        autoFocus
        onChange={(e) => {
          setName(e.target.value);
          setError(undefined);
        }}
        data-testid="folder-name"
      />
      <FailureMessage session={session} failure={failure} />
      <div className="flex gap-2">
        <Button type="submit">{initial === '' ? m.folders.create : m.folders.rename}</Button>
        <Button variant="quiet" onClick={onDone}>
          {m.items.cancel}
        </Button>
      </div>
    </form>
  );
}

function ListEntry({
  nav,
  list,
  icon,
  count,
  depth = 0,
  children,
}: {
  readonly nav: Navigation;
  readonly list: ListScreen;
  readonly icon: IconName;
  /** Seen only: the list it opens announces its length (D245). */
  readonly count: number;
  readonly depth?: number;
  readonly children: ReactNode;
}) {
  const current = useSyncExternalStore(nav.subscribe, nav.list);
  // Devices, Notices or Settings open: no list is the current place (D316).
  const main = isMain(useSyncExternalStore(nav.subscribe, nav.current));
  const selected =
    !main &&
    current.name === list.name &&
    (current.name !== 'folder' || list.name !== 'folder' || hex(current.id) === hex(list.id));
  return (
    <button
      type="button"
      className={`${ROW} ${DESTINATION}`}
      aria-current={selected ? 'true' : undefined}
      data-choice
      onClick={() => {
        nav.showList(list);
      }}
    >
      <span className="flex shrink-0" style={{ marginInlineStart: `${String(depth)}rem` }}>
        <Icon name={icon} className="size-5!" />
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span aria-hidden="true" className="text-sm font-medium text-muted">
        {count}
      </span>
    </button>
  );
}

/** All items, the trash, then the folder tree as derived (D14), as the sidebar shows them (D316). */
export function FolderPane({
  session,
  nav,
  onChange,
}: {
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly onChange: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const [creating, setCreating] = useState(false);
  const layout = useLayout();
  const tree = session.tree(new Intl.Collator(language).compare);
  const rows = folderRows(tree);
  return (
    <nav aria-label={m.vault.folders} className="flex flex-col gap-1 px-rail py-3">
      <ListEntry nav={nav} list={{ name: 'vault' }} icon="list" count={treeItems(tree).length}>
        {m.vault.allItems}
      </ListEntry>
      {/* On mobile, the Trash is in the bottom navigation (D245, D316). */}
      {layout === 'mobile' ? null : (
        <ListEntry
          nav={nav}
          list={{ name: 'trash' }}
          icon="trash-2"
          count={session.items().filter((v) => v.inTrash).length}
        >
          {m.vault.trash}
        </ListEntry>
      )}
      <h2 className="px-3 pt-4 pb-1 text-sm font-semibold text-muted">{m.vault.folders}</h2>
      {rows.map(({ folder, depth, items }) => (
        <ListEntry
          key={hex(folder.id)}
          nav={nav}
          list={{ name: 'folder', id: folder.id }}
          icon="folder"
          count={items}
          depth={depth}
        >
          {folder.name}
        </ListEntry>
      ))}
      {session.writable ? (
        creating ? (
          <NameForm
            initial=""
            session={session}
            submit={(name) => {
              const from = nav.current();
              return session.createFolder(name).then((id) => {
                onChange();
                nav.follow(from, () => {
                  nav.showList({ name: 'folder', id });
                });
              });
            }}
            onDone={() => {
              setCreating(false);
            }}
          />
        ) : (
          <Button
            small
            variant="quiet"
            className="flex items-center gap-3 px-3! min-h-10! pointer-coarse:min-h-11! text-left text-nav! font-[550]!"
            onClick={() => {
              setCreating(true);
            }}
          >
            <Icon name="plus" className="size-5!" />
            {m.folders.new}
          </Button>
        )
      ) : null}
    </nav>
  );
}

type Action = 'none' | 'subfolder' | 'rename' | 'move';

/**
 * The actions of the folder shown as the list: new subfolder, rename, move, trash. They sit in the
 * folder's overflow menu, placed in the list's head (`menu`), their forms below it (D315).
 */
export function FolderActions({
  session,
  nav,
  id,
  onChange,
  menu,
}: {
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly id: Uint8Array;
  readonly onChange: () => void;
  readonly menu: HTMLElement | null;
}) {
  const { messages: m, language } = useLanguage();
  const moveToLabel = useId();
  const trashNote = useId();
  const [action, setAction] = useState<Action>('none');
  const [failure, setFailure] = useState<FolderFailure>();
  const [target, setTarget] = useState<string>();
  const folder = session.folder(id);
  if (!folder || folder.inTrash) return null;
  const tree = session.tree(new Intl.Collator(language).compare);
  const editable = session.writable && folder.readOnly === undefined;
  const done = () => {
    setAction('none');
  };
  const run = (write: Promise<unknown>, after: () => void) => {
    setFailure(undefined);
    write.then(
      () => {
        onChange();
        after();
      },
      (err: unknown) => {
        setFailure(folderFailure(err, m));
      },
    );
  };
  if (!editable) {
    return folder.readOnly === 'future-clock' ? <Notice>{m.items.readOnlyClock}</Notice> : null;
  }
  const targets = moveTargets(tree, id);
  const stored = folder.parentId ? hex(folder.parentId) : '';
  // An orphan shown at the root (D14) starts from the root.
  const parent = targets.some((t) => t.folder && hex(t.folder.id) === stored) ? stored : '';
  return (
    <div className="flex flex-col gap-2 empty:hidden">
      {menu
        ? createPortal(
            <Overflow label={m.folders.actions}>
              <Button
                small
                variant="quiet"
                className="text-left"
                onClick={() => {
                  nav.select({ name: 'new' });
                }}
              >
                <Icon name="plus" className="me-2" />
                {m.folders.addHere}
              </Button>
              {(['subfolder', 'rename', 'move'] as const).map((a) => (
                <Button
                  small
                  key={a}
                  variant="quiet"
                  className="text-left"
                  aria-expanded={action === a}
                  onClick={() => {
                    setFailure(undefined);
                    setAction(action === a ? 'none' : a);
                    setTarget(parent);
                  }}
                >
                  <Icon
                    name={a === 'subfolder' ? 'folder' : a === 'rename' ? 'pencil' : 'folder-input'}
                    className="me-2"
                  />
                  {a === 'subfolder'
                    ? m.folders.newSubfolder
                    : a === 'rename'
                      ? m.folders.rename
                      : m.folders.move}
                </Button>
              ))}
              <hr className="my-1 border-line" />
              <Button
                small
                variant="quiet"
                className="text-left text-danger!"
                aria-describedby={trashNote}
                onClick={() => {
                  run(session.trashFolder(id), () => {
                    nav.closeFolder(id);
                  });
                }}
              >
                <Icon name="trash-2" className="me-2" />
                {m.items.moveToTrash}
              </Button>
              <p id={trashNote} className="max-w-64 px-4 pb-2 text-xs text-muted">
                {m.folders.trashNote}
              </p>
            </Overflow>,
            menu,
          )
        : null}
      {action === 'subfolder' ? (
        <NameForm
          initial=""
          session={session}
          submit={(name) => {
            const from = nav.current();
            return session.createFolder(name, id).then((child) => {
              onChange();
              nav.follow(from, () => {
                nav.showList({ name: 'folder', id: child });
              });
            });
          }}
          onDone={done}
        />
      ) : null}
      {action === 'rename' ? (
        <NameForm
          initial={folder.name}
          session={session}
          submit={(name) => session.renameFolder(id, name).then(onChange)}
          onDone={done}
        />
      ) : null}
      {action === 'move' ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const to = targets.find((t) => (t.folder ? hex(t.folder.id) : '') === target);
            if (!to) return;
            run(session.moveFolder(id, to.folder?.id), done);
          }}
        >
          <label className="flex flex-1 flex-col gap-1 text-label">
            <span id={moveToLabel}>{m.folders.moveTo}</span>
            <select
              className={INPUT}
              aria-describedby={describedBy(platform.kind, moveToLabel)}
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
              }}
              data-testid="move-target"
            >
              {targets.map((t) => (
                <option
                  key={t.folder ? hex(t.folder.id) : ''}
                  value={t.folder ? hex(t.folder.id) : ''}
                >
                  {t.folder ? `${'  '.repeat(t.depth)}${t.folder.name}` : m.folders.root}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit">{m.folders.move}</Button>
        </form>
      ) : null}
      <FailureMessage session={session} failure={failure} />
    </div>
  );
}

/** A folder in the trash: restore only (D143), with what it brings back. */
export function TrashedFolder({
  session,
  id,
  name,
  purge,
  onChange,
}: {
  readonly session: VaultSession;
  readonly id: Uint8Array;
  readonly name: string;
  /** When the purge removes it, as a line (D318). */
  readonly purge?: string | undefined;
  readonly onChange: () => void;
}) {
  const m = useMessages();
  const [failure, setFailure] = useState<FolderFailure>();
  const folder = session.folder(id);
  const restorable = session.writable && folder?.readOnly === undefined;
  return (
    <div className="flex flex-col gap-1 py-2 sm:px-3">
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-control border border-line bg-subtle text-muted"
        >
          <Icon name="folder" />
        </span>
        <span className="flex min-w-24 flex-1 flex-col text-sm">
          <span className="truncate font-medium">{name}</span>
          <span className="truncate text-xs text-muted">
            <span>{m.folders.folder}</span>
            {purge === undefined ? null : <span> · {purge}</span>}
          </span>
        </span>
        {restorable ? (
          <Button
            small
            variant="secondary"
            className="shrink-0"
            title={m.folders.restoreNote}
            aria-label={format(m.folders.restoreNamed, { name })}
            onClick={() => {
              setFailure(undefined);
              session.restoreFolder(id).then(onChange, (err: unknown) => {
                setFailure(folderFailure(err, m));
              });
            }}
          >
            <Icon name="rotate-ccw" className="me-2" />
            {m.folders.restoreShort}
          </Button>
        ) : null}
      </div>
      <FailureMessage session={session} failure={failure} />
    </div>
  );
}
