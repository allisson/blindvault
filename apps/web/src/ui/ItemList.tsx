import {
  type Item,
  type ItemView,
  type TreeItem,
  type VaultSession,
  isFavorite,
} from '@blindvault/vault';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { findNode, treeItems } from '../app/folders';
import { hex } from '../app/ids';
import {
  LIST_ORDERS,
  type ListOrder,
  comparator,
  loadListOrder,
  saveListOrder,
} from '../app/list-order';
import { NO_MARKS, extend, markAll, marked, marksKey, marksScope, toggle } from '../app/marks';
import { type Navigation, isList } from '../app/nav';
import { letter } from '../app/row';
import { type SearchIndex } from '../app/search';
import { commandKey, listMove } from '../app/shortcuts';
import { shortDate } from '../app/short-date';
import { useLanguage } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { platform } from '../platform';
import { BulkActions } from './BulkActions';
import {
  Button,
  describedBy,
  INPUT,
  MainTitle,
  PICKED,
  PILL,
  Pill,
  ROW,
  TARGET,
} from './components';
import { useFinePointer, useLayout } from './hooks';
import { Icon } from './icons';
import { FirstSteps } from './FirstSteps';
import { FolderActions, FolderPane, TrashedFolder } from './Folders';
import { ItemRow } from './ItemRow';
import { useCopy } from './Secret';

interface Row {
  readonly id: Uint8Array;
  readonly name: string;
  readonly hlc: ItemView['hlc'];
  /** Its template, unless the item is from a newer app version. */
  readonly type?: string | undefined;
  /** Its content, unless the item is from a newer app version. */
  readonly item?: Item | undefined;
  /** In the trash: when its purge removes it (Unix ms), as the item's own view says (D318). */
  readonly purgeAt?: number | undefined;
}

type Template = keyof Messages['templates'];
/** A type, or the favorites (D361): one filter at a time. */
type Filter = Template | 'favorites';

const starred = (row: Row) => row.item !== undefined && isFavorite(row.item);

/** The orders, in the sort pill's popover or sheet; its Close button is the sheet's (D361). */
function SortChoices({
  order,
  onOrder,
}: {
  readonly order: ListOrder;
  readonly onOrder: (order: ListOrder) => void;
}) {
  const { messages: m } = useLanguage();
  const sheet = useLayout() === 'mobile';
  const id = useId();
  return (
    <div className="flex flex-col p-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id={id} className={sheet ? 'text-title' : 'px-1 py-1 text-sm text-muted'}>
          {m.vault.sort}
        </h2>
        {sheet ? (
          <Button
            small
            variant="quiet"
            className="px-2!"
            aria-label={m.vault.sortClose}
            data-choice
          >
            <Icon name="x" />
          </Button>
        ) : null}
      </div>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-col divide-y divide-line">
        {LIST_ORDERS.map((o) => (
          <label key={o} className="flex min-h-15 cursor-pointer items-center gap-3 px-1 py-2">
            <input
              type="radio"
              name={id}
              className="size-5 shrink-0 accent-accent"
              aria-label={m.vault.sortOrders[o]}
              aria-describedby={`${id}${o}`}
              checked={order === o}
              onChange={() => {
                onOrder(o);
              }}
            />
            <span className="flex flex-col">
              <span className="font-semibold">{m.vault.sortOrders[o]}</span>
              <span id={`${id}${o}`} className="text-sm text-muted">
                {o === 'name' && !sheet ? m.vault.sortHintName : m.vault.sortHints[o]}
              </span>
            </span>
          </label>
        ))}
      </div>
      <p className="px-1 pt-2 text-sm text-muted">{m.vault.sortNote}</p>
    </div>
  );
}

/** The list shown: every item not in the trash, one folder's contents, or the trash. */
export function ItemList({
  session,
  nav,
  onChange,
  index,
  query,
  onQuery,
  searchRef,
  status,
}: {
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly onChange: () => void;
  readonly index: SearchIndex;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  /** A phone's status line, under the filters (D316). */
  readonly status?: ReactNode;
}) {
  const { messages: m, language } = useLanguage();
  const searchLabel = useId();
  const layout = useLayout();
  const fine = useFinePointer();
  // In memory, kept across lists; a type the list shown lacks falls back to all (D245).
  const [type, setType] = useState<Filter>();
  const [order, setOrder] = useState(loadListOrder);
  const { copy } = useCopy(session.preferences.clipboardClearSeconds);
  const screen = useSyncExternalStore(nav.subscribe, nav.current);
  const list = useSyncExternalStore(nav.subscribe, nav.list);
  const rowsRef = useRef<HTMLUListElement>(null);
  // Selection mode and its marks, in memory only; the shell goes on lock (D347).
  const [selecting, setSelecting] = useState(false);
  const [marks, setMarks] = useState(NO_MARKS);
  // Where the folder's overflow menu goes, beside New item (D315).
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  // The items' own buttons, in the order shown; a row's Copy is reached with Tab.
  const rows = () => [...(rowsRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
  const collator = new Intl.Collator(language);
  const tree = session.tree(collator.compare);
  const inOrder = comparator(order, collator.compare);
  const named = (t: TreeItem): Row => ({
    id: t.id,
    hlc: t.hlc,
    name: t.name === '' ? m.items.newerTitle : t.name,
    type: t.item?.templateId,
    item: t.item,
  });

  // A phone's tab says Items; the sidebar beside a wider list, All items (D369).
  let heading = layout === 'mobile' ? m.vault.items : m.vault.allItems;
  // All items with nothing in them shows the first steps (D250).
  let empty: string | undefined;
  let items: Row[];
  let subfolders: (Pick<Row, 'id' | 'name'> & { readonly count: number })[] = [];
  let trashedFolders: Pick<Row, 'id' | 'name' | 'purgeAt'>[] = [];
  const searching = list.name !== 'trash' && query.trim() !== '';
  // Nothing stays indexed while no search runs.
  if (!searching) index.clear();
  if (searching) {
    // Across every item, whatever folder is shown (D132).
    heading = m.vault.results;
    empty = format(m.vault.noResultsFor, { query: query.trim() });
    index.build(tree);
    const found = new Set(index.search(query).map(hex));
    items = treeItems(tree)
      .filter((t) => found.has(hex(t.id)))
      .map(named);
    items.sort(inOrder);
  } else if (list.name === 'trash') {
    heading = m.vault.trash;
    empty = m.vault.trashEmpty;
    items = session
      .items()
      .filter((v) => v.inTrash)
      .map((v) => ({
        id: v.id,
        hlc: v.hlc,
        name: v.item?.title ?? m.items.newerTitle,
        type: v.item?.templateId,
        item: v.item,
        purgeAt: v.purgeAt,
      }));
    trashedFolders = session
      .folders()
      .filter((f) => f.inTrash)
      .map((f) => ({ id: f.id, name: f.name, purgeAt: f.purgeAt }));
    items.sort((a, b) => collator.compare(a.name, b.name));
    trashedFolders.sort((a, b) => collator.compare(a.name, b.name));
  } else if (list.name === 'folder') {
    const node = findNode(tree, list.id);
    heading = node?.folder?.name ?? m.vault.items;
    empty = m.folders.empty;
    // By name, the tree is already in display order (D14).
    items = (node?.items ?? []).map(named);
    if (order !== 'name') items.sort(inOrder);
    subfolders = (node?.folders ?? []).flatMap((n) =>
      n.folder ? [{ id: n.folder.id, name: n.folder.name, count: n.items.length }] : [],
    );
  } else {
    items = treeItems(tree).map(named);
    // Favorites first (D361).
    items.sort((a, b) => Number(starred(b)) - Number(starred(a)) || inOrder(a, b));
  }
  const selected =
    screen.name === 'item' || screen.name === 'edit' || screen.name === 'history'
      ? hex(screen.id)
      : undefined;
  const counts = new Map<string, number>();
  for (const { type: t } of items) if (t !== undefined) counts.set(t, (counts.get(t) ?? 0) + 1);
  // In the templates' order; an unknown template is counted in All only.
  const types = (Object.keys(m.templates) as Template[]).filter((t) => counts.has(t));
  // Applied only while its pill shows, so no item is ever hidden by a filter out of sight.
  const all = items.length;
  // Favorites have their place, and their filter, in All items only (D361). A phone's pill stays
  // with no favorite, to say how to mark one.
  const everything = list.name === 'vault' && !searching;
  const favorites = everything ? items.filter(starred).length : 0;
  const favoritesFilter = favorites > 0 || (everything && all > 0 && layout === 'mobile');
  const filterShown =
    type === 'favorites'
      ? favoritesFilter
      : types.length > 1 && type !== undefined && counts.has(type);
  const filter = filterShown ? type : undefined;
  if (filter === 'favorites') items = items.filter(starred);
  else if (filter !== undefined) items = items.filter((row) => row.type === filter);
  const sections = everything && filter !== 'favorites' && items.some(starred);
  const nothing = items.length + subfolders.length + trashedFolders.length === 0;
  // Marks belong to the list as shown: another list, search or filter starts with none (D347).
  const scope = marksScope(list, query, filter);
  const shown = items.map((row) => hex(row.id));
  const ids = new Map(items.map((row) => [hex(row.id), row.id]));
  const markedIds = marked(marks, scope, shown);
  const bulk = session.writable && items.length > 0;
  const selectMode = selecting && bulk;
  const leave = () => {
    setSelecting(false);
    setMarks(NO_MARKS);
  };
  // Esc leaves the mode wherever the focus is, as a click gives a row no focus in Safari; a search
  // that clears on Esc keeps it (D347).
  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || marksKey(e) !== 'exit') return;
      setSelecting(false);
      setMarks(NO_MARKS);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [selectMode]);
  const markRow = (id: string, range: boolean) => {
    setSelecting(true);
    setMarks(range ? extend(marks, scope, shown, id) : toggle(marks, scope, shown, id));
  };
  // On a phone the folders are a pill's sheet, not a screen of their own (D254).
  const folderPill = layout === 'mobile' && list.name !== 'trash';
  // Letters head a phone's list only while they are its order (D361).
  const lettered = layout === 'mobile' && order === 'name';
  // A desktop shows the types as chips, always in sight; a tablet and a phone as a pill (D316).
  const chips = layout === 'desktop';
  const typeName = (t: Filter | undefined) =>
    t === undefined ? m.vault.allTypes : t === 'favorites' ? m.vault.favorites : m.templates[t];
  // A chip's shorter name, so the chips take fewer lines (D368).
  const chipName = (t: Filter | undefined) =>
    t === undefined ? m.vault.chipAll : t === 'card' ? m.vault.chipCard : typeName(t);
  const typeCount = (t: Filter | undefined) =>
    t === undefined ? all : t === 'favorites' ? favorites : counts.get(t);
  const chipList: readonly (Filter | undefined)[] = [
    undefined,
    ...(favorites > 0 ? (['favorites'] as const) : []),
    ...(types.length > 1 ? types : []),
  ];
  // The trash keeps its order by name, and one item has none to choose (D361).
  const sort =
    list.name !== 'trash' && all > 1 ? (
      <Pill
        data-testid="sort-pill"
        icon="arrow-down-wide-narrow"
        label={m.vault.sortOrders[order]}
        aria-label={format(m.vault.sortNow, { order: m.vault.sortOrders[order] })}
        title={m.vault.sort}
        // A phone's row of pills has room for the icon only.
        bare={layout === 'mobile'}
        on={false}
        className={`${TARGET} inline-flex shrink-0 items-center justify-center gap-2 rounded-control px-3 text-sm font-semibold text-muted hover:bg-subtle hover:text-fg max-sm:min-w-11`}
      >
        <SortChoices
          order={order}
          onOrder={(next) => {
            setOrder(next);
            saveListOrder(next);
          }}
        />
      </Pill>
    ) : null;
  // A trashed record's purge date, short (D318).
  const purged = (at: number | undefined) =>
    at === undefined ? undefined : format(m.vault.purgedOn, { date: shortDate(language, at) });
  // A phone's title shares its line with Lock and New item, so the folder's menu and Select sit
  // beside the search; the trash has no search and no New item (D365).
  const besideSearch = layout === 'mobile' && list.name !== 'trash';
  const tools = (
    <>
      <span ref={setMenu} className="contents" />
      {bulk ? (
        // An icon out of the mode, so a narrow pane keeps its heading; Done in it (D347).
        <Button
          small
          variant={selectMode ? 'primary' : 'quiet'}
          className={selectMode ? '' : 'px-2!'}
          aria-label={selectMode ? undefined : m.bulk.select}
          title={selectMode ? undefined : m.bulk.select}
          data-testid="select-mode"
          onClick={() => {
            if (selectMode) leave();
            else setSelecting(true);
          }}
        >
          {selectMode ? m.bulk.done : <Icon name="square-check" />}
        </Button>
      ) : null}
    </>
  );
  return (
    <section
      aria-label={heading}
      className="flex min-w-0 flex-col gap-2 px-gutter pb-4 sm:gap-3 sm:p-4 sm:pt-[1.375rem]"
    >
      {/* Stays at the top of its scrolling pane, so New item and search are always at hand. */}
      <div className="sticky top-0 z-10 -mx-gutter flex flex-col gap-3 bg-surface px-gutter pt-1 pb-2 sm:-mx-4 sm:-mt-[1.375rem] sm:bg-raised sm:px-4 sm:pt-[1.375rem] sm:pb-0">
        <MainTitle shown={isList(screen)}>
          <div className="flex items-center gap-2">
            <h2 className="min-w-0 flex-1 truncate max-sm:text-screen sm:ps-1 sm:text-[1.125rem] sm:font-[650]">
              {heading}
            </h2>
            {besideSearch ? null : tools}
            {/* On mobile, New item is the header's action (D245). */}
            {list.name !== 'trash' && session.writable && layout !== 'mobile' && !selectMode ? (
              // An icon over the tablet's narrow list, so the heading keeps its room (D364).
              <Button
                small
                className={layout === 'tablet' ? 'shrink-0' : ''}
                aria-label={m.items.new}
                title={`${m.items.new} (N)`}
                aria-keyshortcuts="N"
                onClick={() => {
                  nav.select({ name: 'new' });
                }}
              >
                <Icon name="plus" className={layout === 'tablet' ? '' : 'me-2'} />
                {layout === 'tablet' ? null : m.items.new}
              </Button>
            ) : null}
          </div>
        </MainTitle>
        {list.name !== 'trash' ? (
          <>
            {/* Read only as the search's description, on Android (D299). */}
            <span hidden id={searchLabel}>
              {m.vault.search}
            </span>
            <div className="flex items-center gap-2">
              <div className="relative flex min-w-0 flex-1 items-center">
                <Icon
                  name="search"
                  className="pointer-events-none absolute start-rail text-action"
                />
                <input
                  ref={searchRef}
                  type="search"
                  aria-label={m.vault.search}
                  aria-describedby={describedBy(platform.kind, searchLabel)}
                  title={m.vault.searchHint}
                  placeholder={m.vault.search}
                  aria-keyshortcuts="Control+K Meta+K"
                  autoComplete="off"
                  spellCheck={false}
                  className={`${INPUT} w-full ps-10 sm:pointer-fine:min-h-[2.625rem] ${fine ? 'pe-20' : ''}`}
                  value={query}
                  onChange={(e) => {
                    onQuery(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    // ↓ moves into the list; Esc clears the search, in every browser (D251).
                    if (e.key === 'ArrowDown' && !e.altKey) {
                      const first = rows()[0];
                      if (!first) return;
                      e.preventDefault();
                      first.focus();
                    } else if (e.key === 'Escape' && query !== '') {
                      e.preventDefault();
                      onQuery('');
                    }
                  }}
                  data-testid="search"
                />
                {/* Seen only: aria-keyshortcuts says it; the field's own clear button takes its place. */}
                {fine && query === '' ? (
                  <kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute end-3 inline-flex min-h-[1.375rem] items-center rounded-full bg-subtle px-chip font-mono text-[0.71875rem] font-semibold text-action"
                  >
                    {commandKey(navigator.userAgent)} K
                  </kbd>
                ) : null}
              </div>
              {besideSearch ? tools : null}
            </div>
          </>
        ) : null}
        {chips && chipList.length > 1 ? (
          <div
            role="group"
            aria-label={m.vault.filterType}
            className="flex flex-wrap gap-[0.375rem]"
          >
            {chipList.map((t) => (
              <button
                key={t ?? ''}
                type="button"
                aria-pressed={filter === t}
                className="inline-flex min-h-[1.875rem] pointer-coarse:min-h-11 items-center gap-[0.375rem] rounded-full bg-subtle px-chip text-xs font-semibold text-action hover:text-fg aria-pressed:bg-accent-soft aria-pressed:text-accent-text"
                onClick={() => {
                  setType(t);
                }}
              >
                {t === 'favorites' ? <Icon name="star" className="size-3.5!" /> : null}
                {/* The count is in the name, as seen, so a chip is never named as a template is. */}
                {chipName(t)} {typeCount(t)}
              </button>
            ))}
          </div>
        ) : null}
        {folderPill || ((types.length > 1 || favoritesFilter) && !chips) ? (
          <div className="flex gap-[0.375rem]">
            {favoritesFilter ? (
              <button
                type="button"
                data-testid="favorites-pill"
                aria-pressed={filter === 'favorites'}
                className={`${PILL} shrink-0 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text`}
                onClick={() => {
                  setType(filter === 'favorites' ? undefined : 'favorites');
                }}
              >
                <Icon name="star" className="shrink-0" />
                <span className="truncate">{m.vault.favorites}</span>
              </button>
            ) : null}
            {folderPill ? (
              <Pill
                // A new list closes the sheet, a folder just created included.
                key={list.name === 'folder' ? hex(list.id) : list.name}
                data-testid="folder-pill"
                label={
                  list.name === 'folder'
                    ? (findNode(tree, list.id)?.folder?.name ?? m.vault.folders)
                    : m.vault.folders
                }
                on={list.name === 'folder'}
              >
                <FolderPane session={session} nav={nav} onChange={onChange} />
              </Pill>
            ) : null}
            {types.length > 1 && !chips ? (
              <Pill
                data-testid="type-pill"
                // Short, so three pills fit a phone (D361); its choices say All types.
                label={
                  filter === undefined || filter === 'favorites' ? m.vault.types : typeName(filter)
                }
                on={filter !== undefined && filter !== 'favorites'}
              >
                {/* The counts are seen only: the list read next announces its length (D245). */}
                <div role="group" aria-label={m.vault.filterType} className="flex flex-col gap-1">
                  {/* A sheet is titled, as the folders' (D254). */}
                  {layout === 'mobile' ? (
                    <h2 aria-hidden="true" className="px-2 py-2 text-sm font-medium text-muted">
                      {m.vault.filterType}
                    </h2>
                  ) : null}
                  {[undefined, ...types].map((t) => (
                    <button
                      key={t ?? ''}
                      type="button"
                      data-choice
                      className={`${ROW} ${PICKED} flex items-center justify-between gap-4 ${
                        layout === 'mobile'
                          ? 'min-h-12 text-base font-medium'
                          : 'aria-pressed:bg-accent-soft aria-pressed:font-medium'
                      }`}
                      aria-pressed={filter === t}
                      onClick={() => {
                        setType(t);
                      }}
                    >
                      {typeName(t)}
                      {/* A sheet marks the choice in force with a check, as the prototype. */}
                      {layout === 'mobile' ? (
                        filter === t ? (
                          <Icon name="check" className="text-accent-text" />
                        ) : null
                      ) : (
                        <span aria-hidden="true" className="text-xs text-muted">
                          {typeCount(t)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </Pill>
            ) : null}
            {layout === 'mobile' ? sort : null}
          </div>
        ) : null}
        {layout !== 'mobile' && sort ? (
          <div className="flex items-center justify-between gap-2 px-1">
            {/* Seen only: the list read next announces its length (D245). */}
            <span aria-hidden="true" className="text-sm text-muted">
              {format(m.vault.itemCount, { count: String(items.length) })}
            </span>
            {sort}
          </div>
        ) : null}
      </div>
      {status}
      {selectMode ? (
        <BulkActions
          session={session}
          trash={list.name === 'trash'}
          marked={markedIds.flatMap((id) => {
            const bytes = ids.get(id);
            return bytes ? [bytes] : [];
          })}
          shown={shown.length}
          onSelectAll={() => {
            setMarks(markAll(scope, shown));
          }}
          onDone={(done) => {
            leave();
            for (const id of done) nav.close(id);
          }}
          onChange={onChange}
        />
      ) : null}
      {/* What the trash does with its records (D7, D94, D143), above what it holds. */}
      {list.name === 'trash' && !nothing ? (
        <p className="text-sm text-muted" data-testid="trash-intro">
          {m.vault.trashIntro}
        </p>
      ) : null}
      {list.name === 'folder' && !searching ? (
        <FolderActions
          // Keyed by folder: an open form never carries to another folder.
          key={hex(list.id)}
          session={session}
          nav={nav}
          id={list.id}
          onChange={onChange}
          menu={menu}
        />
      ) : null}
      {!nothing ? null : filter === 'favorites' ? (
        <div className="flex flex-col items-center gap-rail px-4 py-20 text-center">
          <span className="flex size-14 items-center justify-center rounded-card bg-accent-soft text-accent-text">
            <Icon name="star" className="size-6!" />
          </span>
          <p className="text-title">{m.vault.noFavorites}</p>
          <p className="text-base text-action">{m.vault.noFavoritesHint}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setType(undefined);
            }}
          >
            {m.vault.showAll}
          </Button>
        </div>
      ) : empty === undefined ? (
        // A phone's list holds the first steps; a wider screen shows them in the detail (D316).
        layout === 'mobile' ? (
          <FirstSteps session={session} nav={nav} />
        ) : (
          <p className="py-4 text-center text-sm text-muted">{m.vault.noItems}</p>
        )
      ) : searching ? (
        // The empty state's way on (D315): clear the search, or add the item not found.
        <div className="flex flex-col items-center gap-rail px-4 py-20 text-center">
          <span className="flex size-14 items-center justify-center rounded-card bg-subtle text-muted">
            <Icon name="search" className="size-6!" />
          </span>
          <p className="text-title">{empty}</p>
          <p className="text-base text-action">{m.vault.noResultsHint}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              small
              variant="secondary"
              onClick={() => {
                onQuery('');
                searchRef.current?.focus();
              }}
            >
              {m.vault.clearSearch}
            </Button>
            {session.writable ? (
              <Button
                small
                onClick={() => {
                  nav.select({ name: 'new' });
                }}
              >
                <Icon name="plus" className="me-2" />
                {m.items.new}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted">{empty}</p>
          {/* The empty state's way on (D315). */}
          {list.name === 'folder' && session.writable ? (
            <Button
              small
              variant="secondary"
              onClick={() => {
                nav.select({ name: 'new' });
              }}
            >
              <Icon name="plus" className="me-2" />
              {m.folders.addHere}
            </Button>
          ) : null}
        </div>
      )}
      {subfolders.length > 0 ? (
        <ul className="flex flex-col" aria-label={m.vault.folders}>
          {subfolders.map((row) => (
            <li key={hex(row.id)}>
              <button
                type="button"
                className={`${ROW} ${PICKED} flex min-h-[3.625rem] items-center gap-3 rounded-[0.75rem]! px-0! text-base! font-semibold! sm:px-3!`}
                onClick={() => {
                  nav.showList({ name: 'folder', id: row.id });
                }}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-text">
                  <Icon name="folder" />
                </span>
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                {/* Seen only: the list it opens announces its length (D245). */}
                <span aria-hidden="true" className="text-xs font-normal text-muted">
                  {row.count}
                </span>
                <Icon name="chevron-right" className="shrink-0 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {trashedFolders.length > 0 ? (
        <ul className="flex flex-col">
          {trashedFolders.map((row) => (
            <li key={hex(row.id)}>
              <TrashedFolder
                session={session}
                id={row.id}
                name={row.name}
                purge={purged(row.purgeAt)}
                onChange={onChange}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {items.length > 0 ? (
        <ul
          ref={rowsRef}
          className="flex flex-col"
          onKeyUp={(e) => {
            // A button acts on Space's release: cancelling it there keeps the item closed and
            // marks the row instead (D347). In the mode the row's own click marks it.
            const el = e.target instanceof HTMLElement ? e.target : undefined;
            const row = el?.hasAttribute('data-row') ? el.closest('li')?.dataset.id : undefined;
            if (!bulk || selectMode || row === undefined || marksKey(e) !== 'toggle') return;
            e.preventDefault();
            markRow(row, false);
          }}
          onKeyDown={(e) => {
            const { target } = e;
            // Selection mode's keys on a row (D347): Space marks, Ctrl/⌘ + A marks all.
            const el = target instanceof HTMLElement ? target : undefined;
            const key = bulk && el ? marksKey(e) : undefined;
            if (key === 'all') {
              e.preventDefault();
              setSelecting(true);
              setMarks(markAll(scope, shown));
              return;
            }
            // Out of the mode, Space marks the row on its release, not opening it: see onKeyUp.
            if (key === 'toggle' && !selectMode && el?.hasAttribute('data-row')) {
              e.preventDefault();
              return;
            }
            // ↑/↓ and J/K move between the rows; above the first is the search (D251).
            const move = listMove(e);
            if (move === undefined || !(target instanceof HTMLElement)) return;
            const all = rows();
            const at = all.findIndex((row) => row.closest('li') === target.closest('li'));
            if (at < 0) return;
            e.preventDefault();
            const next = at + move;
            if (next < 0) searchRef.current?.focus();
            else all[next]?.focus();
          }}
        >
          {items.flatMap((row, i) => {
            const id = hex(row.id);
            const group = letter(row.name);
            const entry = (
              <li key={id} data-id={id}>
                <ItemRow
                  name={row.name}
                  item={row.item}
                  selected={selected === id}
                  note={purged(row.purgeAt)}
                  mark={selectMode ? { checked: markedIds.includes(id) } : undefined}
                  onSelect={(e) => {
                    // Ctrl/⌘ + click and Shift + click mark rows, in or out of the mode (D347).
                    const mod = e.ctrlKey || e.metaKey;
                    if (bulk && (selectMode || mod || e.shiftKey)) {
                      markRow(id, e.shiftKey);
                      return;
                    }
                    // Opening an item clears the marks.
                    setMarks(NO_MARKS);
                    nav.select({ name: 'item', id: row.id });
                  }}
                  onCopy={copy}
                />
              </li>
            );
            // Favorites fall under their own heading, and on a phone the other items under their first
            // letter; seen only, as the list is read, where the row's star says it (D361).
            const before = items[i - 1];
            const inFavorites = sections && starred(row);
            const first = before === undefined || (sections && starred(before) !== inFavorites);
            const title = inFavorites
              ? m.vault.favorites
              : lettered
                ? group
                : sections
                  ? m.vault.otherItems
                  : undefined;
            const starts = first || (lettered && !inFavorites && letter(before.name) !== group);
            return title !== undefined && starts
              ? [
                  <li
                    key={`letter-${id}`}
                    aria-hidden="true"
                    className="px-1 pt-2 pb-1 text-sm font-[650] text-muted"
                  >
                    {title}
                  </li>,
                  entry,
                ]
              : [entry];
          })}
        </ul>
      ) : null}
    </section>
  );
}
