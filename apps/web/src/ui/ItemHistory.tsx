import { type Item, type VaultSession, type VersionView } from '@blindvault/vault';
import { useEffect, useState } from 'react';

import { hex } from '../app/ids';
import { type Navigation } from '../app/nav';
import { useLanguage } from '../i18n/context';
import { format } from '../i18n/messages';
import { Button, ITEM_TITLE, Notice } from './components';
import { writeError } from './errors';
import { Icon } from './icons';
import { FieldValue, fieldName } from './ItemDetail';

function VersionFields({
  item,
  clearSeconds,
  session,
  blobWrites,
}: {
  readonly item: Item;
  readonly clearSeconds: number;
  readonly session: VaultSession;
  readonly blobWrites: number;
}) {
  const m = useLanguage().messages;
  return (
    <dl className="flex flex-col divide-y divide-line border-t border-line [&>div]:pt-3">
      {item.fields.map((field, i) => {
        const name = fieldName(m, item, field);
        return (
          // Fields have no ID; a version never changes.
          <div key={i} className="flex flex-col gap-1">
            <dt className="text-sm text-muted">{name}</dt>
            <dd>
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
      {item.notes !== undefined ? (
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted">{m.items.notes}</dt>
          <dd className="break-words whitespace-pre-wrap">{item.notes}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/**
 * An item's Item Versions, newest first, each restorable as a new edit (D6, D111). It says that
 * old values stay until the original is trashed and purged, and how to remove them (D135).
 */
export function ItemHistory({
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
  // Read again from storage once the versions are verified after unlock (D277).
  const [versions, setVersions] = useState<VersionView[]>();
  useEffect(() => {
    let current = true;
    session.versions(id).then(
      (read) => {
        if (current) setVersions(read);
      },
      (e: unknown) => {
        if (current) setError(writeError(e, m));
      },
    );
    return () => {
      current = false;
    };
  }, [session, id, m]);
  const view = session.item(id);
  if (!view) return null;
  const restorable = view.item !== undefined && view.readOnly === undefined && !view.inTrash;
  const when = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const restore = (versionId: Uint8Array) => {
    setWorking(true);
    setError(undefined);
    const from = nav.current();
    session.restoreVersion(id, versionId).then(
      () => {
        onChange();
        nav.follow(from, () => {
          nav.back();
        });
      },
      (e: unknown) => {
        setWorking(false);
        setError(writeError(e, m));
      },
    );
  };

  return (
    <article className="flex w-full max-w-2xl flex-col gap-4 px-gutter pt-1 pb-4 sm:p-4 lg:max-w-3xl lg:p-8">
      {/* Back on top, as every screen opened from another (D315). */}
      <Button
        small
        variant="quiet"
        className="-ms-gutter self-start sm:-ms-3"
        onClick={() => {
          nav.back();
        }}
      >
        <Icon name="chevron-left" className="me-2" />
        {m.items.backToItem}
      </Button>
      <h1 className={`${ITEM_TITLE} break-words`}>
        {format(m.items.historyTitle, { title: view.item?.title ?? m.items.newerTitle })}
      </h1>
      {versions === undefined ? (
        <p className="text-sm text-muted">{m.items.historyLoading}</p>
      ) : versions.length === 0 ? (
        <p className="text-sm text-muted">{m.items.noHistory}</p>
      ) : null}
      {/* A card per version, newest first and marked (D316). */}
      <ol className="flex flex-col gap-3">
        {(versions ?? []).map((v, i) => (
          <li
            key={hex(v.versionId)}
            className={`flex min-w-0 flex-col gap-3 rounded-card border bg-raised p-4 ${i === 0 ? 'border-accent' : 'border-line'}`}
          >
            <header className="flex flex-wrap items-start gap-3">
              <Icon name="history" className="mt-1 text-muted" />
              <div className="flex min-w-0 flex-1 basis-40 flex-col">
                <h2 className="text-heading">{when.format(v.hlc.physicalMs)}</h2>
                <p className="text-sm break-words text-muted">
                  {v.item?.title ?? m.items.newerTitle}
                </p>
              </div>
              {restorable && v.item && v.readOnly === undefined && session.writable ? (
                <Button
                  small
                  variant="secondary"
                  disabled={working}
                  onClick={() => {
                    restore(v.versionId);
                  }}
                >
                  <Icon name="rotate-ccw" className="me-2" />
                  {m.items.restoreVersion}
                </Button>
              ) : null}
            </header>
            {v.readOnly === 'newer-content' ? <Notice>{m.items.versionNewer}</Notice> : null}
            {v.readOnly === 'future-clock' ? <Notice>{m.items.versionClock}</Notice> : null}
            {v.item ? (
              <VersionFields
                item={v.item}
                clearSeconds={session.preferences.clipboardClearSeconds}
                session={session}
                blobWrites={blobWrites}
              />
            ) : null}
          </li>
        ))}
      </ol>
      <Notice icon="info">{m.items.historyNote}</Notice>
      {error ? (
        <p role="alert" className="text-copy text-danger">
          {error}
        </p>
      ) : null}
    </article>
  );
}
