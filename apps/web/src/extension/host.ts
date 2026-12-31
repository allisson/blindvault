// The session host's side of the extension's messages (extension.md §3, §4, §6.3, §7.7, D283, D286,
// D289). It answers the popup, the confirmation window and the service worker, and only them: a
// message from any other sender, a content script's included, is ignored. Nothing it answers
// carries a secret but the value the user asked to copy.

import { totpCode } from '@blindvault/crypto';
import {
  type Field,
  type ItemView,
  type VaultSession,
  fillablePage,
  isFavorite,
  matchingUrl,
} from '@blindvault/vault';

import { hex } from '../app/ids';
import { normalizeForSearch } from '../app/search';
import { type TabsPort, type Values, declares, fillDeclaredTab, fillTab } from './fill';
import { type CardValues, type IdentityValues } from './inject';
import { windowToken } from './passkey-browser';
import { type PasskeyHost } from './passkey-host';
import {
  type Answer,
  CARD_FIELDS,
  CONFIRM_PAGE,
  type Copyable,
  type Found,
  HOST_SENDERS,
  HOST_TYPES,
  type HostType,
  IDENTITY_FIELDS,
  type Matched,
  POPUP_PAGE,
  type Request,
  SEARCH_MAX,
  type Sender,
  WORKER_PAGES,
  fromPage,
  nextId,
  parseRequest,
  refusal,
} from './rpc';
import { type HeldOffer, offerOf, readLogin, saveOffer } from './save';
import { type AutomaticOffer } from './save-offer';

/** The part of the app the session host answers from. */
export interface HostApp {
  readonly status: { readonly kind: string; readonly session?: VaultSession };
  lock(): void;
  subscribe(listener: () => void): () => void;
}

export interface HostDeps {
  readonly app: HostApp;
  /** An interaction with the popup, which restarts the auto-lock (D284). */
  readonly activity: () => void;
  /** The popup copied: the session host clears the clipboard after `seconds` (§6.3). */
  readonly copied: (seconds: number) => void;
  /** The popup wrote a copy once the vault locked: the session host clears it now (EX-05). */
  readonly cleared: () => void;
  /** An item was written from the popup or the confirmation window: the app shows it (D372). */
  readonly written: () => void;
  readonly now: () => number;
  /** The browser's tabs, for `matches` and filling; absent outside the extension. */
  readonly tabs?: TabsPort | undefined;
  /** The pending passkey request (§7.7); absent outside the extension. */
  readonly passkeys?: PasskeyHost | undefined;
  /** The automatic save offer (§6.5); absent outside the extension. */
  readonly offers?: AutomaticOffer | undefined;
  /**
   * Opens a new item in the session host and brings it forward (D345); `page` prefills a Login,
   * taken from the browser's tab, never from a message.
   */
  readonly newItem: (page: NewItemPage | undefined) => void;
}

/** What a new Login item starts with, from the tab the popup was opened over (D345). */
export interface NewItemPage {
  /** The page's origin. */
  readonly url: string;
  /** The page's host name. */
  readonly title: string;
}

/** What the popup is showing (§6.4, §6.5, D371, D372): dropped at a lock and when the popup closes. */
export interface PopupSlot {
  /** The page `matches` last answered for: an identity goes to that origin alone. */
  shown?: { readonly tabId: number; readonly origin: string } | undefined;
  /** The one card the user is confirming: used once. */
  asked?:
    | {
        readonly token: string;
        readonly tabId: number;
        readonly itemId: string;
        readonly origin: string;
      }
    | undefined;
  /** The login the user is asked to save, its password included (§6.5). */
  offer?: HeldOffer | undefined;
  /** Counts the ends of the above: a page read across one leaves no offer behind. */
  ended?: number;
}

function endSlot(slot: PopupSlot): void {
  slot.asked = undefined;
  slot.shown = undefined;
  slot.offer = undefined;
  slot.ended = (slot.ended ?? 0) + 1;
}

const LOGIN = 'login';
const CARD = 'card';
const IDENTITY = 'identity';

/**
 * The types that are the user's interaction, each taken only from its sender (`HOST_SENDERS`), so
 * the only ones that restart the auto-lock (§3.2, D284). A passkey request comes from any page the
 * user visits, and the window's details from its loading: never activity, or a site would hold the
 * vault open (E-01). A choice in the window counts once accepted, and only one that uses or saves a
 * passkey: a site opens the window, so its Cancel and "Another authenticator", which take no delay
 * (P-02), are not the user's work in the vault (EX-04, D333).
 */
const ACTIVITY: ReadonlySet<HostType> = new Set<HostType>([
  'status',
  'search',
  'copy',
  'matches',
  'card-ask',
  'fill',
  'lock',
  'command-fill',
  'new-item',
  'save-confirm',
]);

/**
 * What a popup sends as it opens: no activity in one the automatic offer opened, or a site could hold
 * the vault open (§6.5).
 */
function opening(request: Request): boolean {
  return (
    request.type === 'status' ||
    request.type === 'matches' ||
    (request.type === 'search' && request.query === '')
  );
}

/** A choice of the confirmation window that used or saved a passkey (EX-04). */
function usedVault(request: Request, answered: Answer): boolean {
  return (
    request.type === 'confirm-choice' &&
    answered.ok &&
    ['use', 'save', 'save-new'].includes(request.choice.choice)
  );
}

/** An answer that follows a write to the vault. */
function wrote(request: Request, answered: Answer): boolean {
  if (!answered.ok) return false;
  return (
    request.type === 'save-confirm' ||
    (request.type === 'save-refuse' && request.never) ||
    (request.type === 'confirm-choice' && ['save', 'save-new'].includes(request.choice.choice))
  );
}

function session(app: HostApp): VaultSession | undefined {
  return app.status.kind === 'unlocked' ? app.status.session : undefined;
}

type Readable = ItemView & { item: NonNullable<ItemView['item']> };

/** An item of `template` outside the trash, readable by this app. */
function of(view: ItemView | undefined, template: string): view is Readable {
  return view !== undefined && !view.inTrash && view.item?.templateId === template;
}

function login(view: ItemView): view is Readable {
  return of(view, LOGIN);
}

function text(field: Field | undefined): string | undefined {
  return typeof field?.value === 'string' && field.value !== '' ? field.value : undefined;
}

/** What the popup copies from an item, by its template: from a card, never the PIN (D371). */
const COPIES = new Map<string, readonly Copyable[]>([
  [LOGIN, ['username', 'password', 'totp']],
  [CARD, CARD_FIELDS],
  [IDENTITY, IDENTITY_FIELDS],
]);

function copyable(fields: readonly Field[], what: Copyable): Field | undefined {
  if (what === 'totp') return fields.find((f) => f.type === 'totp');
  const field = fields.find((f) => f.role === what);
  return text(field) === undefined ? undefined : field;
}

/**
 * The Login items whose title, user name or URL holds every term of `query`, favorites
 * first, then in title order. An empty query lists them all. No secret field is read (D132).
 */
export function searchLogins(items: readonly ItemView[], query: string): Found[] {
  return searchOf(items, query, false);
}

/**
 * What the popup's search finds: `searchLogins` and, once something is typed, the cards and
 * identities whose title holds every term (§6.4, D371). None of their values is searched.
 */
export function searchItems(items: readonly ItemView[], query: string): Found[] {
  return searchOf(items, query, query.trim() !== '');
}

function searchOf(items: readonly ItemView[], query: string, others: boolean): Found[] {
  const terms = normalizeForSearch(query)
    .split(/\s+/u)
    .filter((t) => t !== '');
  const found: Found[] = [];
  for (const view of items) {
    if (!login(view) && !(others && (of(view, CARD) || of(view, IDENTITY)))) continue;
    const { title, fields } = view.item;
    const username = text(fields.find((f) => f.role === 'username'));
    const urls = fields.filter((f) => f.type === 'url').map(text);
    const searched = login(view) ? [title, username, ...urls] : [title];
    const haystack = normalizeForSearch(searched.filter(Boolean).join('\n'));
    if (!terms.every((t) => haystack.includes(t))) continue;
    found.push(foundOf(view));
  }
  return byTitle(found, true);
}

/** A card's number or CVV without the spaces and hyphens it is written with (§6.4). */
function digits(value: string | undefined): string | undefined {
  return value?.replace(/[\s-]/gu, '');
}

/** The last four digits of a card's number, none when it has fewer than 12 (§6.4, D371). */
function lastFour(fields: readonly Field[]): string | undefined {
  const number = digits(text(fields.find((f) => f.role === 'number')));
  return number !== undefined && /^\d{12,}$/.test(number) ? number.slice(-4) : undefined;
}

function foundOf(view: Readable): Found {
  const { title, fields, templateId } = view.item;
  const isCard = templateId === CARD;
  const username =
    templateId === LOGIN ? text(fields.find((f) => f.role === 'username')) : undefined;
  const last4 = isCard ? lastFour(fields) : undefined;
  return {
    itemId: hex(view.id),
    title,
    ...(username === undefined ? {} : { username }),
    ...(isFavorite(view.item) ? { favorite: true as const } : {}),
    ...(isCard ? { card: true as const } : {}),
    ...(templateId === IDENTITY ? { identity: true as const } : {}),
    ...(last4 === undefined ? {} : { last4 }),
    fields: (COPIES.get(templateId) ?? []).filter((c) => copyable(fields, c) !== undefined),
  };
}

/** The vault's cards outside the trash, favorites first (§6.4, `android.md` §8, D371). */
export function foundCards(items: readonly ItemView[]): Found[] {
  return byTitle(items.filter((view) => of(view, CARD)).map(foundOf), true);
}

/** The vault's identities outside the trash, favorites first (§6.4, D371). */
export function foundIdentities(items: readonly ItemView[]): Found[] {
  return byTitle(items.filter((view) => of(view, IDENTITY)).map(foundOf), true);
}

/** In title order, `favoritesFirst` before the cut, so a large vault never drops one (D361). */
function byTitle<T extends Found>(found: T[], favoritesFirst = false): T[] {
  const collator = new Intl.Collator();
  const rank = (f: Found) => (favoritesFirst && f.favorite ? 0 : 1);
  return found
    .sort((a, b) => rank(a) - rank(b) || collator.compare(a.title, b.title))
    .slice(0, SEARCH_MAX);
}

/** The Login items that match a page (§5, D287), with the URL that matched, in title order. */
export function matchingLogins(items: readonly ItemView[], pageUrl: string): Matched[] {
  const matched: Matched[] = [];
  for (const view of items) {
    if (!login(view)) continue;
    const url = matchingUrl(view.item, pageUrl);
    if (url !== null) matched.push({ ...foundOf(view), url });
  }
  return byTitle(matched);
}

/** The tab's page when it can match (§5.1), read from the browser, never from a message. */
async function pageOf(tabs: TabsPort | undefined, tabId: number): Promise<URL | undefined> {
  const url = tabs ? await tabs.url(tabId) : undefined;
  return (url === undefined ? null : fillablePage(url)) ?? undefined;
}

/** The current code of the item's first TOTP field, for a copy or a fill (D371). */
async function codeOf(field: Field | undefined, now: number): Promise<string | undefined> {
  const value = field?.value;
  return typeof value === 'object' && 'secret' in value ? totpCode(value, now) : undefined;
}

/** What a fill writes: the user name, the password and the current code the item has (D371). */
export async function valuesOf(fields: readonly Field[], now: number): Promise<Values> {
  const username = text(fields.find((f) => f.role === 'username'));
  const password = text(fields.find((f) => f.role === 'password'));
  const code = await codeOf(copyable(fields, 'totp'), now);
  return {
    ...(username === undefined ? {} : { username }),
    ...(password === undefined ? {} : { password }),
    ...(code === undefined ? {} : { code }),
  };
}

/** What a card's fill writes: never the PIN (§6.4, D371). */
export function cardValues(fields: readonly Field[]): CardValues {
  const of = (role: string) => text(fields.find((f) => f.role === role));
  const values = {
    number: digits(of('number')),
    cardholder: of('cardholder'),
    expiry: of('expiry'),
    cvv: digits(of('cvv')),
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

/** What an identity's fill writes, each value as the vault holds it (§6.4, D371). */
export function identityValues(fields: readonly Field[]): IdentityValues {
  const values = IDENTITY_FIELDS.map((role) => [role, text(fields.find((f) => f.role === role))]);
  return Object.fromEntries(values.filter(([, value]) => value !== undefined)) as IdentityValues;
}

/** The first step of a card's fill: nothing is written before the user confirms it (§6.4). */
async function askCard(
  request: Request & { type: 'card-ask' },
  s: VaultSession,
  deps: HostDeps,
  slot: PopupSlot,
): Promise<Answer> {
  const { id, tabId, itemId } = request;
  slot.asked = undefined;
  const view = s.items().find((v) => hex(v.id) === itemId);
  if (!of(view, CARD)) return refusal(id, 'not-found');
  if (Object.keys(cardValues(view.item.fields)).length === 0) return refusal(id, 'no-field');
  const page = await pageOf(deps.tabs, tabId);
  if (session(deps.app) !== s) return refusal(id, 'locked');
  if (!page) return refusal(id, 'page');
  const last4 = lastFour(view.item.fields);
  const token = windowToken();
  slot.asked = { token, tabId, itemId, origin: page.origin };
  return { v: 1, id, ok: true, site: page.host, ...(last4 === undefined ? {} : { last4 }), token };
}

/** Fills the card the user confirmed, once, only while the tab is still on the origin shown (§6.4). */
async function fillCard(
  request: Request & { type: 'fill' },
  view: Readable,
  s: VaultSession,
  deps: HostDeps,
  slot: PopupSlot,
): Promise<Answer> {
  const { id, tabId, itemId, token } = request;
  const { asked } = slot;
  slot.asked = undefined;
  if (asked?.token !== token || asked?.tabId !== tabId || asked.itemId !== itemId) {
    return refusal(id, 'invalid');
  }
  const page = await pageOf(deps.tabs, tabId);
  if (session(deps.app) !== s) return refusal(id, 'locked');
  if (!deps.tabs || page?.origin !== asked.origin) return refusal(id, 'moved');
  const values = cardValues(view.item.fields);
  const left = await fillDeclaredTab(deps.tabs, tabId, asked.origin, { kind: 'card', values });
  return typeof left === 'string' ? refusal(id, left) : { v: 1, id, ok: true, left };
}

/** Reads the login typed on the tab's page and holds it until the user answers (§6.5, D372). */
async function readOffer(
  request: Request & { type: 'save-read' },
  s: VaultSession,
  deps: HostDeps,
  slot: PopupSlot,
): Promise<Answer> {
  const { id, tabId } = request;
  if (!s.writable) return refusal(id, 'read-only');
  slot.offer = undefined;
  const { ended } = slot;
  const page = await pageOf(deps.tabs, tabId);
  const typed = deps.tabs && page ? await readLogin(deps.tabs, tabId, page.origin) : undefined;
  if (session(deps.app) !== s) return refusal(id, 'locked');
  if (!page || typed === undefined) return refusal(id, 'page');
  if (typeof typed === 'string') return refusal(id, typed);
  // The popup closed meanwhile: nothing it could confirm stays in memory.
  if (slot.ended !== ended) return refusal(id, 'not-found');
  const made = offerOf(s.items(), page, typed);
  if (made === 'saved') return refusal(id, made);
  slot.offer = made.held;
  return { v: 1, id, ok: true, ...made.offer };
}

/** Writes the login the user confirmed, once (§6.5, D372). */
async function confirmOffer(
  request: Request & { type: 'save-confirm' },
  s: VaultSession,
  slot: PopupSlot,
  offers: AutomaticOffer | undefined,
): Promise<Answer> {
  const { id, token, userName, itemId } = request;
  if (!s.writable) return refusal(id, 'read-only');
  const automatic = offers?.held(token);
  if (offers && automatic) {
    offers.drop();
    const saved = await saveOffer(s, automatic, userName, itemId);
    return saved === true ? { v: 1, id, ok: true } : refusal(id, saved);
  }
  const { offer } = slot;
  if (offer?.token !== token) return refusal(id, 'not-found');
  // Taken before the write, so a second click writes nothing.
  slot.offer = undefined;
  const { ended } = slot;
  const saved = await saveOffer(s, offer, userName, itemId);
  if (saved === true) return { v: 1, id, ok: true };
  if (slot.ended === ended) slot.offer = offer;
  return refusal(id, saved);
}

/** "Not now", or "Do not offer on this site" for the automatic offer alone (§6.5, D372). */
async function refuseOffer(
  request: Request & { type: 'save-refuse' },
  s: VaultSession | undefined,
  slot: PopupSlot,
  offers: AutomaticOffer | undefined,
): Promise<Answer> {
  const { id, token, never } = request;
  if (slot.offer?.token === token) slot.offer = undefined;
  const automatic = offers?.held(token);
  if (automatic) offers?.drop();
  if (!never) return { v: 1, id, ok: true };
  if (!s) return refusal(id, 'locked');
  if (!automatic) return refusal(id, 'not-found');
  try {
    await s.setSaveRefused(automatic.origin, true);
    return { v: 1, id, ok: true };
  } catch (error) {
    if (error instanceof RangeError) return refusal(id, 'full');
    throw error;
  }
}

/** Fills an identity the popup listed, only while the tab is still on the origin it showed (§6.4). */
async function fillIdentity(
  request: Request & { type: 'fill' },
  view: Readable,
  s: VaultSession,
  deps: HostDeps,
  slot: PopupSlot,
): Promise<Answer> {
  const { id, tabId } = request;
  const { shown } = slot;
  if (shown?.tabId !== tabId) return refusal(id, 'invalid');
  const values = identityValues(view.item.fields);
  if (Object.keys(values).length === 0) return refusal(id, 'no-field');
  const page = await pageOf(deps.tabs, tabId);
  if (session(deps.app) !== s) return refusal(id, 'locked');
  if (!deps.tabs || page?.origin !== shown.origin) return refusal(id, 'moved');
  const left = await fillDeclaredTab(deps.tabs, tabId, shown.origin, { kind: 'identity', values });
  return typeof left === 'string' ? refusal(id, left) : { v: 1, id, ok: true, left };
}

type FillOutcome =
  'filled' | 'locked' | 'not-found' | 'page' | 'no-match' | 'no-field' | 'no-target' | 'moved';

/** Fills a Login item into a tab, after checking again that it matches the tab's page (§6.1). */
async function fillItem(
  s: VaultSession,
  tabs: TabsPort | undefined,
  tabId: number,
  itemId: string,
  now: number,
): Promise<FillOutcome> {
  const view = s.items().find((v) => hex(v.id) === itemId);
  if (!view || !login(view)) return 'not-found';
  const page = await pageOf(tabs, tabId);
  if (!tabs || !page) return 'page';
  if (matchingUrl(view.item, page.href) === null) return 'no-match';
  const values = await valuesOf(view.item.fields, now);
  if (Object.keys(values).length === 0) return 'no-field';
  return fillTab(tabs, tabId, page.origin, values);
}

/** The answer to one request of the popup or the service worker. */
export async function answer(
  request: Request,
  deps: HostDeps,
  slot: PopupSlot = {},
): Promise<Answer> {
  const { id } = request;
  const s = session(deps.app);
  switch (request.type) {
    case 'status':
      return s
        ? { v: 1, id, ok: true, state: 'unlocked', readOnly: !s.writable }
        : { v: 1, id, ok: true, state: 'locked' };
    case 'lock':
      deps.app.lock();
      return { v: 1, id, ok: true };
    case 'search':
      if (!s) return refusal(id, 'locked');
      return { v: 1, id, ok: true, items: searchItems(s.items(), request.query) };
    case 'copy': {
      if (!s) return refusal(id, 'locked');
      const view = s.items().find((v) => hex(v.id) === request.itemId);
      if (!of(view, LOGIN) && !of(view, CARD) && !of(view, IDENTITY)) {
        return refusal(id, 'not-found');
      }
      if (!COPIES.get(view.item.templateId)?.includes(request.field))
        return refusal(id, 'no-field');
      const field = copyable(view.item.fields, request.field);
      if (!field) return refusal(id, 'no-field');
      let value = typeof field.value === 'string' ? field.value : await codeOf(field, deps.now());
      // As a payment form asks for it, where the popup's copy is the only way in (§6.4).
      if (request.field === 'expiry') value = value?.replace(/^\d\d(\d\d)-(\d\d)$/, '$2/$1');
      if (value === undefined) return refusal(id, 'no-field');
      const clearSeconds = s.preferences.clipboardClearSeconds;
      deps.copied(clearSeconds);
      return { v: 1, id, ok: true, value, clearSeconds };
    }
    case 'copy-written':
      // The timer runs from the write; a lock between the answer and the write already cleared,
      // before the popup wrote, so the copy is cleared now (§6.3, EX-05, D333).
      if (s) deps.copied(s.preferences.clipboardClearSeconds);
      else deps.cleared();
      return { v: 1, id, ok: true };
    case 'matches': {
      if (!s) return refusal(id, 'locked');
      slot.shown = undefined;
      const page = await pageOf(deps.tabs, request.tabId);
      if (!page) return refusal(id, 'page');
      const all = s.items();
      const cards = foundCards(all);
      const identities = foundIdentities(all);
      const declared =
        deps.tabs !== undefined && (s.writable || cards.length + identities.length > 0)
          ? await declares(deps.tabs, request.tabId, page.origin)
          : undefined;
      if (session(deps.app) !== s) return refusal(id, 'locked');
      slot.shown = { tabId: request.tabId, origin: page.origin };
      return {
        v: 1,
        id,
        ok: true,
        site: page.host,
        items: matchingLogins(all, page.href),
        ...(cards.length > 0 && declared?.has('card') ? { cards } : {}),
        ...(identities.length > 0 && declared?.has('identity') ? { identities } : {}),
        ...(s.writable && declared?.has('typed') ? { savable: true } : {}),
      };
    }
    case 'card-ask':
      return s ? askCard(request, s, deps, slot) : refusal(id, 'locked');
    case 'fill': {
      if (!s) return refusal(id, 'locked');
      const view = s.items().find((v) => hex(v.id) === request.itemId);
      if (of(view, CARD)) return fillCard(request, view, s, deps, slot);
      if (of(view, IDENTITY)) return fillIdentity(request, view, s, deps, slot);
      const outcome = await fillItem(s, deps.tabs, request.tabId, request.itemId, deps.now());
      return outcome === 'filled' ? { v: 1, id, ok: true } : refusal(id, outcome);
    }
    case 'command-fill': {
      // The shortcut fills when exactly one item matches; otherwise the popup opens (§6.2).
      const page = s ? await pageOf(deps.tabs, request.tabId) : undefined;
      const matched = s && page ? matchingLogins(s.items(), page.href) : [];
      const [only] = matched;
      const outcome =
        s && only && matched.length === 1
          ? await fillItem(s, deps.tabs, request.tabId, only.itemId, deps.now())
          : 'popup';
      return { v: 1, id, ok: true, result: outcome === 'filled' ? 'filled' : 'popup' };
    }
    case 'new-item': {
      // The item is written in the session host's editor, never in the popup (§3.1, D345).
      if (!s) return refusal(id, 'locked');
      if (!s.writable) return refusal(id, 'read-only');
      const page = await pageOf(deps.tabs, request.tabId);
      deps.newItem(page ? { url: page.origin, title: page.hostname } : undefined);
      return { v: 1, id, ok: true };
    }
    case 'save-read':
      return s ? readOffer(request, s, deps, slot) : refusal(id, 'locked');
    case 'save-offer':
      if (!s) return refusal(id, 'locked');
      return {
        v: 1,
        id,
        ok: true,
        ...(deps.offers?.pending(request.tabId, s) ?? { opened: false }),
      };
    case 'save-reveal': {
      if (!s) return refusal(id, 'locked');
      const { token } = request;
      const offer = slot.offer?.token === token ? slot.offer : deps.offers?.held(token);
      return offer ? { v: 1, id, ok: true, password: offer.password } : refusal(id, 'not-found');
    }
    case 'save-confirm':
      return s ? confirmOffer(request, s, slot, deps.offers) : refusal(id, 'locked');
    case 'save-refuse':
      return refuseOffer(request, s, slot, deps.offers);
    case 'save-arm':
      return { v: 1, id, ok: true, armed: (await deps.offers?.arm(request)) ?? false };
    case 'save-sent':
      await deps.offers?.sent(request, request);
      return { v: 1, id, ok: true };
    case 'passkey-create':
    case 'passkey-get':
      // Acknowledged at once; the result follows in `passkey-answer` (§7.7 Route, D289).
      if (!deps.passkeys) return refusal(id, 'invalid');
      deps.passkeys.start(request.passkey);
      return { v: 1, id, ok: true };
    case 'passkey-cancel':
      // The page aborted its call: its request ends, if still pending (§7.7 Route, P-03).
      deps.passkeys?.cancel(request.tabId, request.frameId, request.request);
      return { v: 1, id, ok: true };
    case 'confirm-details': {
      const state = deps.passkeys?.details(request.token) ?? 'not-found';
      return state === 'not-found' ? refusal(id, state) : { v: 1, id, ok: true, state };
    }
    case 'confirm-choice': {
      const outcome = deps.passkeys
        ? await deps.passkeys.choose(request.token, request.choice)
        : 'not-found';
      return outcome === true ? { v: 1, id, ok: true } : refusal(id, outcome);
    }
    default:
      return refusal(id, 'invalid');
  }
}

interface OwnTab {
  tabs: {
    getCurrent(): Promise<{ id?: number; windowId: number } | undefined>;
    update(tabId: number, properties: { active: boolean }): Promise<unknown>;
  };
  windows: { update(windowId: number, properties: { focused: boolean }): Promise<unknown> };
}

/** Brings the session host's own tab and window forward, for a new item (D345). */
export async function focusHost(): Promise<void> {
  const api = (globalThis as { chrome?: Partial<OwnTab> }).chrome;
  const tabs = api?.tabs;
  const windows = api?.windows;
  if (!tabs || !windows) return;
  const tab = await tabs.getCurrent();
  if (tab?.id === undefined) return;
  await tabs.update(tab.id, { active: true });
  await windows.update(tab.windowId, { focused: true });
}

/** The part of `chrome.runtime` the session host's messages use. */
export interface HostRuntime {
  readonly id: string;
  getURL(path: string): string;
  readonly onMessage: {
    addListener(
      listener: (message: unknown, sender: Sender, respond: (answer: Answer) => void) => boolean,
    ): void;
  };
  readonly onConnect: {
    addListener(
      listener: (port: {
        readonly sender?: Sender;
        readonly onDisconnect: { addListener(listener: () => void): void };
      }) => void,
    ): void;
  };
  sendMessage(message: unknown): Promise<unknown>;
}

/** The extension's runtime; `undefined` outside an extension page (the tests, the dev server). */
export function hostRuntime(): HostRuntime | undefined {
  const runtime = (globalThis as { chrome?: { runtime?: Partial<HostRuntime> } }).chrome?.runtime;
  return runtime?.id && runtime.onMessage ? (runtime as HostRuntime) : undefined;
}

/** Answers the popup and the service worker, and tells the popup when the vault locks. */
export function serveHost(runtime: HostRuntime, deps: HostDeps): void {
  const slot: PopupSlot = {};
  runtime.onConnect.addListener((port) => {
    // The popup holds a connection while it is open: what it showed and asked ends with it (§6.4, §6.5).
    if (!port.sender || !fromPage(port.sender, runtime, [POPUP_PAGE])) return;
    port.onDisconnect.addListener(() => {
      endSlot(slot);
      deps.offers?.popupClosed();
    });
  });
  runtime.onMessage.addListener((message, sender, respond) => {
    if (!fromPage(sender, runtime, [POPUP_PAGE, CONFIRM_PAGE, ...WORKER_PAGES])) return false;
    // A second extension tab holds no vault (§3.1): the session host answers alone. A tab still
    // starting does not know yet whether it is that second tab.
    if (['elsewhere', 'starting'].includes(deps.app.status.kind)) return false;
    const parsed = parseRequest(message, HOST_TYPES);
    if (parsed.kind === 'other') return false;
    // Each type from the pages that send it: `command-fill` from the service worker only (§4).
    if (
      parsed.kind === 'invalid' ||
      !fromPage(sender, runtime, HOST_SENDERS[parsed.request.type as keyof typeof HOST_SENDERS])
    ) {
      respond(refusal(parsed.kind === 'invalid' ? parsed.id : parsed.request.id, 'invalid'));
      return false;
    }
    const { request } = parsed;
    if (ACTIVITY.has(request.type as HostType) && !(deps.offers?.selfOpened && opening(request))) {
      deps.activity();
    }
    answer(request, deps, slot).then(
      (answered) => {
        if (usedVault(request, answered)) deps.activity();
        if (wrote(request, answered)) deps.written();
        respond(answered);
      },
      () => {
        respond(refusal(request.id, 'invalid'));
      },
    );
    return true;
  });
  let unlocked = session(deps.app) !== undefined;
  deps.app.subscribe(() => {
    const now = session(deps.app) !== undefined;
    if (!now) {
      endSlot(slot);
      deps.offers?.drop();
    }
    if (unlocked && !now) {
      // No popup open: no receiver, and nothing to close.
      runtime.sendMessage({ v: 1, type: 'locked', id: nextId() }).catch(() => undefined);
    }
    unlocked = now;
  });
}
