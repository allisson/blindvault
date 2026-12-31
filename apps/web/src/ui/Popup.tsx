import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import {
  type PopupRuntime,
  type HostState,
  askCard,
  copy,
  copyWritten,
  fill,
  holdCards,
  lock,
  matches,
  newItem,
  onLocked,
  openHost,
  pendingOffer,
  saveConfirm,
  saveRead,
  saveRefuse,
  saveReveal,
  search,
  shortcutKeys,
  status,
} from '../extension/popup-client';
import {
  CARD_FIELDS,
  type CardAsk,
  type Copyable,
  type Found,
  IDENTITY_FIELDS,
  type PageMatches,
  type Refusal,
  type SaveOffer as Offer,
} from '../extension/rpc';
import { useMessages } from '../i18n/context';
import { format, roleName } from '../i18n/messages';
import { Badge, Brand, Button, INPUT, LiveNotice, Notice, describedBy } from './components';
import { Icon, type IconName } from './icons';
import { Avatar } from './ItemRow';
import { SaveOffer, type SaveTarget } from './SaveOffer';
import { TOAST_MS } from './Toast';

/**
 * The extension's popup (extension.md §6, D283, D286, D287): the vault's state, the Login items that
 * match the tab's page to fill or copy from, the cards and the identities when the page declares
 * fields for one, a card filled after a step that names the site (§6.4, D371), the login typed on the page to save after
 * a confirmation (§6.5, D372), a search of them all to copy from, a new item opened in the session host (D345), Lock and Open, and the fill shortcut's keys. It never unlocks;
 * a locked vault offers only to open the session host. Laid out from the Phase 13 canvas,
 * 380 px wide (D369).
 */
export function Popup({
  runtime,
  tab,
  shortcut,
  close,
}: {
  readonly runtime: PopupRuntime;
  /** The tab the popup was opened over. */
  readonly tab: () => Promise<number | undefined>;
  /** The keys of the fill shortcut, as the browser holds them (§6.2). */
  readonly shortcut: () => Promise<string | undefined>;
  readonly close: () => void;
}) {
  const m = useMessages();
  const [state, setState] = useState<HostState | 'checking'>('checking');
  const [readOnly, setReadOnly] = useState(true);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<readonly Found[]>();
  const [tabId, setTabId] = useState<number>();
  const [matched, setMatched] = useState<PageMatches | 'page'>();
  const [note, setNote] = useState<string>();
  /** The card being confirmed, with what the session host answered (§6.4). */
  const [asked, setAsked] = useState<CardAsk & { readonly item: Found }>();
  /** The login the user is asked to save (§6.5, D372). */
  const [offer, setOffer] = useState<Offer>();
  /** That offer is the automatic one, which the popup starts with. */
  const [automatic, setAutomatic] = useState(false);
  /** Counts the saves: each reads the lists again. */
  const [saves, setSaves] = useState(0);
  const [copied, setCopied] = useState<{ readonly text: string; readonly n: number }>();
  const [keys, setKeys] = useState<readonly string[]>();
  const main = useRef<HTMLElement>(null);
  const searchLabel = useId();
  const askTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    void shortcut().then((s) => {
      setKeys(s === undefined ? undefined : shortcutKeys(s));
    });
  }, [shortcut]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(undefined);
    }, TOAST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const refusedNote = (refusal: Refusal | undefined, kind: Kind = 'login'): string => {
    switch (refusal) {
      case 'page':
        return m.popup.noPage;
      case 'no-match':
        return m.popup.noMatch;
      case 'no-target':
        return {
          login: m.popup.noTarget,
          card: m.popup.noCardTarget,
          identity: m.popup.noIdentityTarget,
        }[kind];
      case 'moved':
        return m.popup.moved;
      default:
        return m.popup.failed;
    }
  };

  useEffect(() => {
    // A lock clears the popup (§3.2).
    onLocked(runtime, close);
    // Opened by the automatic offer, the popup took the keys the user is typing on the page: it closes
    // on the first letter or digit, unless a field of its own has the focus. The key goes nowhere, and
    // one typed before the offer is known counts too (§6.5, D373).
    let opened = false;
    let typed = false;
    const onKey = (e: KeyboardEvent) => {
      if (!/^[\p{L}\p{N}]$/u.test(e.key) || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof HTMLInputElement) return;
      typed = true;
      if (opened) close();
    };
    window.addEventListener('keydown', onKey);
    void Promise.all([status(runtime), tab()]).then(async ([s, id]) => {
      const pending =
        s.state === 'unlocked' && id !== undefined ? await pendingOffer(runtime, id) : undefined;
      opened = pending?.opened ?? false;
      if (opened && typed) {
        close();
        return;
      }
      setOffer(pending?.offer);
      setAutomatic(pending?.offer !== undefined);
      setReadOnly(s.readOnly);
      setState(s.state);
    });
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [runtime, tab, close]);

  useEffect(() => {
    // The popup opens on the user's click, to search at once. Without scrolling: Firefox focuses
    // while its popup is still short, and would open it scrolled past the header.
    // An offer took the focus to its title.
    if (state === 'unlocked') {
      main.current
        ?.querySelector<HTMLElement>('input[type=search]')
        ?.focus({ preventScroll: true });
    }
  }, [state]);

  useEffect(() => {
    return state === 'unlocked' ? holdCards(runtime) : undefined;
  }, [runtime, state]);

  useEffect(() => {
    // The confirmation takes the list's place: a screen reader starts at its question.
    if (asked) askTitle.current?.focus();
  }, [asked]);

  useEffect(() => {
    if (state !== 'unlocked') return;
    let live = true;
    void tab().then(async (id) => {
      const result = id === undefined ? 'page' : await matches(runtime, id);
      if (!live) return;
      setTabId(id);
      if (typeof result === 'object' || result === 'page') setMatched(result);
      else if (result === 'locked') setState('locked');
      else setNote(m.popup.failed);
    });
    return () => {
      live = false;
    };
  }, [runtime, tab, state, saves, m]);

  useEffect(() => {
    if (state !== 'unlocked') return;
    let live = true;
    void search(runtime, query).then((result) => {
      if (!live) return;
      if (Array.isArray(result)) {
        setItems(result);
        return;
      }
      setItems(undefined);
      if (result === 'locked') setState('locked');
      else setNote(m.popup.failed);
    });
    return () => {
      live = false;
    };
  }, [runtime, state, query, saves, m]);

  // With no search, the page's matches are above; the rest follows, favorites first (D361).
  const page = typeof matched === 'object' ? matched : undefined;
  const declared = page?.cards !== undefined || page?.identities !== undefined;
  const above = new Set(page?.items.map((i) => i.itemId));
  const rest = query === '' ? items?.filter((i) => !above.has(i.itemId)) : items;
  const favorites = query === '' ? (rest?.filter((i) => i.favorite) ?? []) : [];
  const others = query === '' ? rest?.filter((i) => !i.favorite) : rest;

  const open = () => {
    void openHost(runtime).then(close);
  };

  // The item is written in the session host, which reads the page of the tab the popup was opened
  // over itself (§3.1, D345).
  const startItem = () => {
    if (tabId === undefined) {
      open();
      return;
    }
    void newItem(runtime, tabId).then((result) => {
      if (result === true) close();
      else if (result === 'locked' || result === undefined) setState('locked');
      else if (result === 'read-only') setReadOnly(true);
      else setNote(m.popup.failed);
    });
  };

  /** What a fill says when it did not write everything: the fields left empty, or why it was refused. */
  const fillNote = (result: Exclude<Awaited<ReturnType<typeof fill>>, true>, kind: Kind) =>
    typeof result === 'object'
      ? format(m.popup.left, { fields: result.map((role) => roleName(m, kind, role)).join(', ') })
      : refusedNote(result, kind);

  const fillItem = (itemId: string, kind: Kind) => {
    if (tabId === undefined) return;
    // Cleared first, so the same answer to a second try is announced again.
    setNote(undefined);
    void fill(runtime, tabId, itemId).then((result) => {
      if (result === true) {
        close();
        return;
      }
      if (result === 'locked') setState('locked');
      else setNote(fillNote(result, kind));
    });
  };

  const confirmCard = (item: Found) => {
    if (tabId === undefined) return;
    setNote(undefined);
    void askCard(runtime, tabId, item.itemId).then((result) => {
      if (typeof result === 'object') setAsked({ ...result, item });
      else if (result === 'locked') setState('locked');
      else setNote(refusedNote(result, 'card'));
    });
  };

  /** Back to the lists, the focus on the button of the card that was asked. */
  const endAsk = (itemId: string) => {
    flushSync(() => {
      setAsked(undefined);
    });
    main.current?.querySelector<HTMLElement>(`[data-card="${itemId}"]`)?.focus();
  };

  const fillCard = ({ item, token }: CardAsk & { readonly item: Found }) => {
    if (tabId === undefined) return;
    void fill(runtime, tabId, item.itemId, token).then((result) => {
      if (result === true) {
        close();
        return;
      }
      if (result === 'locked') {
        setState('locked');
        return;
      }
      endAsk(item.itemId);
      setNote(fillNote(result, 'card'));
    });
  };

  const startSave = () => {
    if (tabId === undefined) return;
    setNote(undefined);
    void saveRead(runtime, tabId).then((result) => {
      if (typeof result === 'object') setOffer(result);
      else if (result === 'locked') setState('locked');
      else setNote(saveNote(result));
    });
  };

  const saveNote = (refusal: Refusal | undefined): string => {
    switch (refusal) {
      case 'page':
        return m.popup.noPage;
      case 'no-login':
        return m.popup.noLogin;
      case 'unclear':
        return m.popup.unclear;
      case 'saved':
        return m.popup.alreadySaved;
      case 'full':
        return m.popup.refusedFull;
      case undefined:
        return m.popup.failed;
      default:
        return m.popup.saveFailed;
    }
  };

  /** Back to the lists, the focus on the search, where the popup starts. */
  const endSave = () => {
    flushSync(() => {
      setOffer(undefined);
      setAutomatic(false);
    });
    main.current?.querySelector('input')?.focus();
  };

  const saveLogin = async ({ token }: Offer, target: SaveTarget) => {
    const result =
      'itemId' in target
        ? await saveConfirm(runtime, token, '', target.itemId)
        : await saveConfirm(runtime, token, target.userName);
    if (result === 'locked') {
      setState('locked');
      return;
    }
    // A refusal ends the offer too: the page still holds what was typed, to start again.
    if (result !== true) void saveRefuse(runtime, token);
    endSave();
    if (result === true) {
      setSaves((n) => n + 1);
      setCopied((last) => ({
        text: 'itemId' in target ? m.popup.updated : m.popup.saved,
        n: (last?.n ?? 0) + 1,
      }));
    } else setNote(saveNote(result));
  };

  const copyField = (itemId: string, field: Copyable) => {
    void copy(runtime, itemId, field).then(async (result) => {
      if (typeof result !== 'object') {
        if (result === 'locked') setState('locked');
        else setNote(m.popup.failed);
        return;
      }
      try {
        await navigator.clipboard.writeText(result.value);
        void copyWritten(runtime);
        setNote(undefined);
        setCopied((last) => ({
          text: format(m.popup.copied, { seconds: String(result.clearSeconds) }),
          n: (last?.n ?? 0) + 1,
        }));
      } catch {
        setNote(m.items.copyFailed);
      }
    });
  };

  return (
    <main ref={main} data-testid="popup" className="flex w-95 flex-col bg-surface text-fg">
      <header className="flex items-center gap-2 border-b border-line px-rail py-3">
        <Brand mark="small" />
        {state === 'unlocked' ? (
          <div className="ms-auto flex shrink-0 items-center">
            {readOnly ? null : (
              <Button
                small="always"
                variant="quiet"
                className="w-9 px-0! pointer-coarse:w-11"
                aria-label={m.items.new}
                title={m.items.new}
                onClick={startItem}
              >
                <Icon name="plus" />
              </Button>
            )}
            <Button
              small="always"
              variant="quiet"
              className="w-9 px-0! pointer-coarse:w-11"
              aria-label={m.popup.open}
              title={m.popup.open}
              onClick={open}
            >
              <Icon name="external-link" />
            </Button>
            <Button
              small="always"
              variant="quiet"
              className="inline-flex items-center gap-2"
              onClick={() => {
                void lock(runtime).then(close);
              }}
            >
              <Icon name="lock" />
              {m.app.lock}
            </Button>
          </div>
        ) : null}
      </header>
      {state === 'locked' ? (
        <section className="flex flex-col items-center gap-3 px-6 py-10 text-center">
          <span className="grid size-12 place-items-center rounded-card bg-subtle text-muted">
            <Icon name="lock" className="size-6!" />
          </span>
          <h1 className="text-title">{m.popup.locked}</h1>
          <p className="text-sm text-muted">{m.popup.lockedIntro}</p>
          <Button className="inline-flex w-full items-center justify-center gap-2" onClick={open}>
            <Icon name="external-link" />
            {m.popup.open}
          </Button>
          <p className="text-xs text-muted">{m.popup.lockedClose}</p>
        </section>
      ) : null}
      {state === 'unlocked' && asked ? (
        <section data-testid="popup-card-ask" className="flex flex-col gap-3 px-4 py-4">
          <h1 ref={askTitle} tabIndex={-1} className="text-title break-words outline-none">
            {format(m.popup.cardTitle, { site: asked.site })}
          </h1>
          <div className="flex items-center gap-2">
            <Avatar title={asked.item.title} size="small" />
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-nav font-semibold break-words">{asked.item.title}</span>
              {asked.last4 === undefined ? null : (
                <span className="text-sm text-muted">
                  {format(m.popup.ending, { digits: asked.last4 })}
                </span>
              )}
            </span>
          </div>
          <p className="text-sm text-muted">{m.popup.cardIntro}</p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                endAsk(asked.item.itemId);
              }}
            >
              {m.popup.cancel}
            </Button>
            <Button
              onClick={() => {
                fillCard(asked);
              }}
            >
              {m.popup.fill}
            </Button>
          </div>
        </section>
      ) : null}
      {state === 'unlocked' && offer ? (
        <SaveOffer
          offer={offer}
          reveal={() => saveReveal(runtime, offer.token)}
          save={(target) => saveLogin(offer, target)}
          refuse={() => {
            void saveRefuse(runtime, offer.token).then(automatic ? close : undefined);
            if (!automatic) endSave();
          }}
          never={
            automatic
              ? () => {
                  void saveRefuse(runtime, offer.token, true).then((result) => {
                    if (result === true) {
                      close();
                      return;
                    }
                    endSave();
                    setNote(result === 'full' ? saveNote(result) : m.popup.failed);
                  });
                }
              : undefined
          }
        />
      ) : null}
      {state === 'unlocked' && !asked && !offer ? (
        <div className="flex flex-col pb-3">
          <span id={searchLabel} hidden>
            {m.popup.search}
          </span>
          <div className="relative mx-rail mt-3 mb-1 flex items-center">
            <Icon name="search" className="pointer-events-none absolute start-rail text-action" />
            <input
              type="search"
              aria-label={m.popup.search}
              aria-describedby={describedBy('extension', searchLabel)}
              placeholder={m.popup.search}
              autoComplete="off"
              spellCheck={false}
              className={`${INPUT} min-h-10! w-full ps-10 pointer-coarse:min-h-11!`}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </div>
          <div className={note === undefined ? '' : 'mx-rail mt-2 mb-1'}>
            <LiveNotice>{note}</LiveNotice>
          </div>
          {query === '' && page?.savable && !readOnly ? (
            <div className="mx-rail mt-2 mb-1">
              <Button
                small="always"
                variant="secondary"
                className="inline-flex w-full items-center justify-center gap-2"
                onClick={startSave}
              >
                <Icon name="plus" />
                {m.popup.saveLogin}
              </Button>
            </div>
          ) : null}
          {query === '' && (matched === 'page' || (page?.items.length === 0 && !declared)) ? (
            <div className="mx-rail mt-2 mb-1">
              <Notice icon="info">{page ? m.popup.noMatch : m.popup.noPage}</Notice>
            </div>
          ) : null}
          {query === '' && page && page.items.length > 0 ? (
            <section className={SECTION}>
              {/* The site beside the heading, not in it: it is cut short, whole in its tooltip. */}
              <div className={HEADING}>
                <h2 className="shrink-0 text-sm font-[650]">{m.popup.onPage}</h2>
                <Badge className="min-w-0 truncate" title={page.site} data-testid="popup-site">
                  {page.site}
                </Badge>
              </div>
              <ul data-testid="popup-matches" className="flex flex-col">
                {page.items.map((item) => (
                  <Row key={item.itemId} item={item}>
                    <CopyButtons item={item} columns={columns(page.items)} copyField={copyField} />
                    {item.fields.length > 0 ? (
                      <Button
                        small="always"
                        className="ms-2 shrink-0"
                        onClick={() => {
                          fillItem(item.itemId, 'login');
                        }}
                      >
                        {m.popup.fill}
                      </Button>
                    ) : null}
                  </Row>
                ))}
              </ul>
            </section>
          ) : null}
          {query === '' && page?.cards ? (
            <section className={SECTION}>
              <div className={HEADING}>
                <h2 className="shrink-0 text-sm font-[650]">{m.popup.cards}</h2>
                {page.items.length > 0 ? null : (
                  <Badge className="min-w-0 truncate" title={page.site} data-testid="popup-site">
                    {page.site}
                  </Badge>
                )}
              </div>
              <ul data-testid="popup-cards" className="flex flex-col">
                {page.cards.map((item) => (
                  <Row
                    key={item.itemId}
                    item={item}
                    below={<CopyButtons item={item} columns={item.fields} copyField={copyField} />}
                  >
                    {item.fields.length > 0 ? (
                      <Button
                        small="always"
                        className="ms-2 shrink-0"
                        aria-label={`${m.popup.fill}: ${item.title}`}
                        data-card={item.itemId}
                        onClick={() => {
                          confirmCard(item);
                        }}
                      >
                        {m.popup.fill}
                      </Button>
                    ) : null}
                  </Row>
                ))}
              </ul>
            </section>
          ) : null}
          {query === '' && page?.identities ? (
            <section className={SECTION}>
              <div className={HEADING}>
                <h2 className="shrink-0 text-sm font-[650]">{m.popup.identities}</h2>
                {page.items.length > 0 || page.cards ? null : (
                  <Badge className="min-w-0 truncate" title={page.site} data-testid="popup-site">
                    {page.site}
                  </Badge>
                )}
              </div>
              <ul data-testid="popup-identities" className="flex flex-col">
                {page.identities.map((item) => (
                  <Row
                    key={item.itemId}
                    item={item}
                    below={<CopyButtons item={item} columns={item.fields} copyField={copyField} />}
                  >
                    {item.fields.length > 0 ? (
                      <Button
                        small="always"
                        className="ms-2 shrink-0"
                        aria-label={`${m.popup.fill}: ${item.title}`}
                        onClick={() => {
                          fillItem(item.itemId, 'identity');
                        }}
                      >
                        {m.popup.fill}
                      </Button>
                    ) : null}
                  </Row>
                ))}
              </ul>
            </section>
          ) : null}
          {items?.length === 0 && !(query === '' && declared) ? (
            <p className="mx-4 mt-3 text-sm text-muted">{m.popup.none}</p>
          ) : null}
          {favorites.length > 0 ? (
            <section className={SECTION}>
              <h2 className={`${HEADING} text-sm font-[650]`}>
                {m.popup.favorites}
                <span className="font-normal text-muted">{m.popup.allHint}</span>
              </h2>
              <ul data-testid="popup-favorites" className="flex flex-col">
                {favorites.map((item) => (
                  <Row key={item.itemId} item={item}>
                    <CopyButtons item={item} columns={columns(favorites)} copyField={copyField} />
                  </Row>
                ))}
              </ul>
            </section>
          ) : null}
          {others === undefined || others.length === 0 ? null : (
            <section className={SECTION}>
              {/* The other Login items, named by what is above them (D313, D361). */}
              {query === '' ? (
                <h2 className={`${HEADING} text-sm font-[650]`}>
                  {above.size + favorites.length > 0 ? m.popup.others : m.popup.all}
                  <span className="font-normal text-muted">{m.popup.allHint}</span>
                </h2>
              ) : null}
              <ul data-testid="popup-items" className="flex flex-col">
                {others.map((item) =>
                  item.identity ? (
                    <Row
                      key={item.itemId}
                      item={item}
                      below={
                        <CopyButtons item={item} columns={item.fields} copyField={copyField} />
                      }
                    />
                  ) : (
                    <Row key={item.itemId} item={item}>
                      <CopyButtons
                        item={item}
                        columns={columns(others.filter((o) => o.card === item.card && !o.identity))}
                        copyField={copyField}
                      />
                    </Row>
                  ),
                )}
              </ul>
            </section>
          )}
        </div>
      ) : null}
      {state === 'unlocked' && keys !== undefined ? (
        // The shortcut fills only when exactly one login matches (D283); its keys are the browser's.
        <footer
          data-testid="popup-shortcut"
          className="flex flex-wrap items-center gap-1 border-t border-line bg-raised px-4 py-3 text-xs text-muted"
        >
          {keys.map((key, i) => (
            <kbd
              key={`${String(i)}${key}`}
              className="rounded-control border border-line bg-surface px-2 py-1 font-mono font-semibold text-fg"
            >
              {key}
            </kbd>
          ))}
          <span className="ms-1">{m.popup.shortcut}</span>
        </footer>
      ) : null}
      {/* The copy toast says clearing is not guaranteed (D54). */}
      <div role="status" className="pointer-events-none fixed inset-x-3 bottom-3 flex">
        {copied ? (
          <p
            key={copied.n}
            data-testid="toast"
            className="flex w-full items-start gap-2 rounded-card bg-fg px-4 py-3 text-copy text-surface shadow-raised motion-safe:animate-enter"
          >
            <Icon name="check" className="mt-1 shrink-0" />
            {copied.text}
          </p>
        ) : null}
      </div>
    </main>
  );
}

type Kind = 'login' | 'card' | 'identity';

/** A list under its heading, with a line over it when another list is above (D369). */
const SECTION =
  'mx-4 flex flex-col [section+&]:mt-[0.375rem] [section+&]:border-t [section+&]:border-line [section+&]:pt-[0.375rem]';
const HEADING = 'flex min-w-0 items-center gap-2 pt-2 pb-1';

/**
 * One item of a list: its title and user name, or a card's last four digits, then its copies and fill
 * on the same line; a card's four copies beside a Fill, and an identity's six, go `below` its title. The user name is cut
 * short, whole in its tooltip (D331).
 */
function Row({
  item,
  below,
  children,
}: {
  readonly item: Found;
  readonly below?: ReactNode;
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  return (
    <li className="flex items-center gap-2 py-[0.4375rem]">
      <Avatar title={item.title} size="small" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-nav font-semibold break-words">
          {item.title}
          {item.favorite ? (
            <Icon
              name="star"
              label={m.items.favorite}
              className="ms-[0.375rem] fill-current text-accent-text"
            />
          ) : null}
        </span>
        {item.username === undefined ? null : (
          <span className="truncate text-sm text-muted" title={item.username}>
            {item.username}
          </span>
        )}
        {item.last4 === undefined ? null : (
          <span className="text-sm text-muted">
            {format(m.popup.ending, { digits: item.last4 })}
          </span>
        )}
        {below === undefined ? null : (
          <span className="-ms-2 -me-4 flex flex-wrap items-center">{below}</span>
        )}
      </span>
      <span className="flex shrink-0 items-center">{children}</span>
    </li>
  );
}

/** The fields a list copies, in a fixed order: one column each, so the icons line up (D331). */
const COPYABLE: readonly Copyable[] = [
  'username',
  'password',
  'totp',
  ...CARD_FIELDS,
  ...IDENTITY_FIELDS,
];

function columns(list: readonly Found[]): readonly Copyable[] {
  return COPYABLE.filter((field) => list.some((item) => item.fields.includes(field)));
}

/**
 * The copies of one item, an icon each, named "<label>: <title>" with the label as its tooltip; an
 * empty cell where the item lacks a field another item of the list has (D331).
 */
function CopyButtons({
  item,
  columns,
  copyField,
}: {
  readonly item: Found;
  readonly columns: readonly Copyable[];
  readonly copyField: (itemId: string, field: Copyable) => void;
}) {
  const m = useMessages();
  return columns.map((field) => {
    if (!item.fields.includes(field)) {
      return <span key={field} aria-hidden="true" className="w-9 shrink-0 pointer-coarse:w-11" />;
    }
    const label = COPY[field].label(m);
    return (
      <Button
        small="always"
        key={field}
        variant="quiet"
        className="inline-flex w-9 shrink-0 items-center justify-center p-0! pointer-coarse:w-11"
        aria-label={`${label}: ${item.title}`}
        title={label}
        onClick={() => {
          copyField(item.itemId, field);
        }}
      >
        <Icon name={COPY[field].icon} />
      </Button>
    );
  });
}

const COPY: Record<
  Copyable,
  { readonly label: (m: ReturnType<typeof useMessages>) => string; readonly icon: IconName }
> = {
  username: { label: (m) => m.popup.copyUsername, icon: 'copy' },
  password: { label: (m) => m.popup.copyPassword, icon: 'key' },
  totp: { label: (m) => m.popup.copyCode, icon: 'timer' },
  number: { label: (m) => m.popup.copyNumber, icon: 'credit-card' },
  cardholder: { label: (m) => m.popup.copyCardholder, icon: 'id-card' },
  expiry: { label: (m) => m.popup.copyExpiry, icon: 'clock' },
  cvv: { label: (m) => m.popup.copyCvv, icon: 'key' },
  firstName: { label: (m) => m.popup.copyFirstName, icon: 'user' },
  lastName: { label: (m) => m.popup.copyLastName, icon: 'id-card' },
  email: { label: (m) => m.popup.copyEmail, icon: 'mail' },
  phone: { label: (m) => m.popup.copyPhone, icon: 'smartphone' },
  birthDate: { label: (m) => m.popup.copyBirthDate, icon: 'calendar' },
  address: { label: (m) => m.popup.copyAddress, icon: 'map-pin' },
};
