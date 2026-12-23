import { type VaultSession, shownTags } from '@blindvault/vault';
import { useId, useState } from 'react';

import { folderRows } from '../app/folders';
import { hex } from '../app/ids';
import { useLanguage } from '../i18n/context';
import { format } from '../i18n/messages';
import { platform } from '../platform';
import { Button, INPUT, describedBy } from './components';
import { bulkError } from './errors';
import { Icon } from './icons';
import { useToast } from './Toast';

type Form = 'none' | 'move' | 'add' | 'remove';

/**
 * The bar of selection mode (overview §13.1, D347): how many items are marked, Select all, and the
 * bulk actions on them. Each action is one write of the session, refused as a whole; done, the
 * marks are cleared and the mode is left.
 */
export function BulkActions({
  session,
  trash,
  marked,
  shown,
  onSelectAll,
  onDone,
  onChange,
}: {
  readonly session: VaultSession;
  /** The trash's list, where restore from the trash is the only action. */
  readonly trash: boolean;
  readonly marked: readonly Uint8Array[];
  /** How many rows the list shows. */
  readonly shown: number;
  readonly onSelectAll: () => void;
  /** After a bulk action: the marks are cleared and the mode is left. */
  readonly onDone: (ids: readonly Uint8Array[]) => void;
  readonly onChange: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const toast = useToast();
  const [form, setForm] = useState<Form>('none');
  // The action being written, which shows busy until the session answers.
  const [working, setWorking] = useState<'trash' | 'restore' | 'form'>();
  const [error, setError] = useState<string>();
  const [target, setTarget] = useState('');
  const [tag, setTag] = useState('');
  const fieldLabel = useId();
  const count = marked.length;
  const none = count === 0;

  const run = (
    write: () => Promise<unknown>,
    done: string,
    action: 'trash' | 'restore' | 'form' = 'form',
  ) => {
    setWorking(action);
    setError(undefined);
    const ids = [...marked];
    write().then(
      (changed) => {
        setWorking(undefined);
        setForm('none');
        onChange();
        onDone(ids);
        toast(format(done, { count: String(typeof changed === 'number' ? changed : ids.length) }));
      },
      (e: unknown) => {
        setWorking(undefined);
        setError(bulkError(e, m));
      },
    );
  };
  const open = (next: Form) => {
    setError(undefined);
    setForm(form === next ? 'none' : next);
    setTarget('');
    setTag('');
  };

  const collator = new Intl.Collator(language);
  const folders = form === 'move' ? folderRows(session.tree(collator.compare)) : [];
  // The tags of the marked items, for Remove tag: one per case-insensitive name,
  // without the favorite mark (D361).
  const held = new Map<string, string>();
  if (form === 'remove') {
    for (const id of marked) {
      const item = session.item(id)?.item;
      for (const t of item ? shownTags(item) : []) held.set(t.toLowerCase(), t);
    }
  }
  const tags = [...held.values()].sort(collator.compare);

  return (
    <div
      role="region"
      aria-label={m.bulk.select}
      className="flex flex-col gap-2 rounded-card border border-line bg-raised p-2"
      data-testid="bulk-bar"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="px-2 text-copy font-medium" data-testid="bulk-count">
          {format(m.bulk.count, { count: String(count) })}
        </span>
        {count < shown ? (
          <Button small variant="quiet" onClick={onSelectAll}>
            {m.bulk.selectAll}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {trash ? (
          <Button
            small
            variant="secondary"
            disabled={none || working !== undefined}
            busy={working === 'restore'}
            onClick={() => {
              run(() => session.restoreItems(marked), m.bulk.restored, 'restore');
            }}
          >
            <Icon name="rotate-ccw" className="me-2" />
            {m.items.restore}
          </Button>
        ) : (
          <>
            <Button
              small
              variant="secondary"
              disabled={none || working !== undefined}
              aria-expanded={form === 'move'}
              onClick={() => {
                open('move');
              }}
            >
              <Icon name="folder-input" className="me-2" />
              {m.bulk.moveToFolder}
            </Button>
            <Button
              small
              variant="secondary"
              disabled={none || working !== undefined}
              aria-expanded={form === 'add'}
              onClick={() => {
                open('add');
              }}
            >
              <Icon name="tag" className="me-2" />
              {m.bulk.addTag}
            </Button>
            <Button
              small
              variant="secondary"
              disabled={none || working !== undefined}
              aria-expanded={form === 'remove'}
              onClick={() => {
                open('remove');
              }}
            >
              <Icon name="x" className="me-2" />
              {m.bulk.removeTag}
            </Button>
            <Button
              small
              variant="secondary"
              className="text-danger!"
              disabled={none || working !== undefined}
              busy={working === 'trash'}
              onClick={() => {
                run(() => session.trashItems(marked), m.bulk.trashed, 'trash');
              }}
            >
              <Icon name="trash-2" className="me-2" />
              {m.items.moveToTrash}
            </Button>
          </>
        )}
      </div>
      {form === 'move' ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const to = folders.find((f) => hex(f.folder.id) === target)?.folder.id;
            run(() => session.moveItems(marked, to), m.bulk.moved);
          }}
        >
          <label className="flex flex-1 flex-col gap-1 text-label">
            <span id={fieldLabel}>{m.folders.moveTo}</span>
            <select
              className={INPUT}
              aria-describedby={describedBy(platform.kind, fieldLabel)}
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
              }}
              data-testid="bulk-move-target"
            >
              <option value="">{m.folders.root}</option>
              {folders.map((f) => (
                <option key={hex(f.folder.id)} value={hex(f.folder.id)}>
                  {`${'  '.repeat(f.depth)}${f.folder.name}`}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={none} busy={working === 'form'}>
            {m.folders.move}
          </Button>
        </form>
      ) : null}
      {form === 'add' ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => session.addTag(marked, tag), m.bulk.tagged);
          }}
        >
          <label className="flex flex-1 flex-col gap-1 text-label">
            <span id={fieldLabel}>{m.bulk.tag}</span>
            <input
              className={INPUT}
              aria-describedby={describedBy(platform.kind, fieldLabel)}
              autoComplete="off"
              spellCheck={false}
              value={tag}
              onChange={(e) => {
                setTag(e.target.value);
              }}
              data-testid="bulk-tag"
            />
          </label>
          <Button type="submit" disabled={none || tag.trim() === ''} busy={working === 'form'}>
            {m.bulk.apply}
          </Button>
        </form>
      ) : null}
      {form === 'remove' ? (
        tags.length === 0 ? (
          <p className="text-sm text-muted">{m.bulk.noTags}</p>
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => session.removeTag(marked, target || (tags[0] ?? '')), m.bulk.untagged);
            }}
          >
            <label className="flex flex-1 flex-col gap-1 text-label">
              <span id={fieldLabel}>{m.bulk.tag}</span>
              <select
                className={INPUT}
                aria-describedby={describedBy(platform.kind, fieldLabel)}
                value={target || tags[0]}
                onChange={(e) => {
                  setTarget(e.target.value);
                }}
                data-testid="bulk-remove-tag"
              >
                {tags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={none} busy={working === 'form'}>
              {m.bulk.apply}
            </Button>
          </form>
        )
      ) : null}
      {error ? (
        <p role="alert" className="text-copy text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
