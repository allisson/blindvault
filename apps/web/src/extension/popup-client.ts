// The popup's side of the extension's messages (extension.md §4, §6, D283, D286). The popup holds no
// key and never unlocks: it asks the session host, and the service worker for `open-host`. Answers
// are checked as strictly as requests, and an answer that does not fit is treated as none.

import { type CardField, type IdentityField } from './inject';
import {
  CARD_FIELDS,
  COPYABLE,
  type CardAsk,
  type Copyable,
  type Found,
  HOST_PAGE,
  IDENTITY_FIELDS,
  type Matched,
  type PageMatches,
  POPUP_TYPES,
  REFUSALS,
  type Refusal,
  type SaveOffer,
  type Sender,
  fromPage,
  nextId,
  parseRequest,
} from './rpc';

/** The part of `chrome.runtime` the popup uses. */
export interface PopupRuntime {
  readonly id: string;
  getURL(path: string): string;
  sendMessage(message: unknown): Promise<unknown>;
  readonly onMessage: {
    addListener(listener: (message: unknown, sender: Sender) => boolean): void;
  };
  connect(): { disconnect(): void };
}

/** The extension's runtime; `undefined` outside an extension page. */
export function popupRuntime(): PopupRuntime | undefined {
  const runtime = (globalThis as { chrome?: { runtime?: Partial<PopupRuntime> } }).chrome?.runtime;
  return runtime?.id && runtime.sendMessage ? (runtime as PopupRuntime) : undefined;
}

export type Fields = Record<string, unknown>;

/** Sends one request; the answer when it is ours and well formed, else `undefined`. */
export async function ask(
  runtime: PopupRuntime,
  request: Fields & { readonly type: string },
): Promise<Fields | undefined> {
  const id = nextId();
  let answer: unknown;
  try {
    answer = await runtime.sendMessage({ v: 1, id, ...request });
  } catch {
    // No session host: no receiver.
    return undefined;
  }
  if (typeof answer !== 'object' || answer === null) return undefined;
  const a = answer as Fields;
  return a.v === 1 && a.id === id && typeof a.ok === 'boolean' ? a : undefined;
}

export function refused(a: Fields): Refusal | undefined {
  return a.ok === false &&
    typeof a.error === 'string' &&
    (REFUSALS as readonly string[]).includes(a.error)
    ? (a.error as Refusal)
    : undefined;
}

export type HostState = 'unlocked' | 'locked';

export interface HostStatus {
  readonly state: HostState;
  /** The vault cannot be written: no "+" (D345). */
  readonly readOnly: boolean;
}

/**
 * No answer means no session host, so the vault is locked here (D286). An unlocked vault is
 * writable only when the answer says so (D345).
 */
export async function status(runtime: PopupRuntime): Promise<HostStatus> {
  const a = await ask(runtime, { type: 'status' });
  return a?.ok === true && a.state === 'unlocked'
    ? { state: 'unlocked', readOnly: a.readOnly !== false }
    : { state: 'locked', readOnly: false };
}

/** A card's last four digits, or none: never more of its number (D371). */
function lastFour(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === 'string' && /^\d{4}$/.test(value));
}

function found(value: unknown): value is Found {
  if (typeof value !== 'object' || value === null) return false;
  const f = value as Fields;
  return (
    typeof f.itemId === 'string' &&
    typeof f.title === 'string' &&
    (f.username === undefined || typeof f.username === 'string') &&
    (f.favorite === undefined || f.favorite === true) &&
    (f.card === undefined || f.card === true) &&
    (f.identity === undefined || f.identity === true) &&
    lastFour(f.last4) &&
    Array.isArray(f.fields) &&
    f.fields.every((c) => (COPYABLE as readonly unknown[]).includes(c))
  );
}

export async function search(
  runtime: PopupRuntime,
  query: string,
): Promise<readonly Found[] | Refusal | undefined> {
  const a = await ask(runtime, { type: 'search', query });
  if (!a) return undefined;
  if (a.ok === true && Array.isArray(a.items) && a.items.every(found)) return a.items;
  return refused(a);
}

function matched(value: unknown): value is Matched {
  return found(value) && typeof (value as unknown as Fields).url === 'string';
}

/** The cards or the identities of an answer, or none. */
function foundList(value: unknown): value is readonly Found[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every(found));
}

/** The tab's page and the Login items that match it (§6.1), or why none can. */
export async function matches(
  runtime: PopupRuntime,
  tabId: number,
): Promise<PageMatches | Refusal | undefined> {
  const a = await ask(runtime, { type: 'matches', tabId });
  if (!a) return undefined;
  if (
    a.ok === true &&
    typeof a.site === 'string' &&
    Array.isArray(a.items) &&
    a.items.every(matched) &&
    foundList(a.cards) &&
    foundList(a.identities) &&
    (a.savable === undefined || a.savable === true)
  ) {
    return {
      site: a.site,
      items: a.items,
      ...(a.cards === undefined ? {} : { cards: a.cards }),
      ...(a.identities === undefined ? {} : { identities: a.identities }),
      ...(a.savable === undefined ? {} : { savable: true }),
    };
  }
  return refused(a);
}

/**
 * Fills a matching login, an identity, or the card `token` confirms, into the tab: `true` once done,
 * the fields whose value the page does not take, or why it was refused.
 */
export async function fill(
  runtime: PopupRuntime,
  tabId: number,
  itemId: string,
  token?: string,
): Promise<true | readonly (CardField | IdentityField)[] | Refusal | undefined> {
  const a = await ask(runtime, {
    type: 'fill',
    tabId,
    itemId,
    ...(token === undefined ? {} : { token }),
  });
  if (!a) return undefined;
  if (a.ok !== true) return refused(a);
  if (a.left === undefined) return true;
  if (!Array.isArray(a.left)) return undefined;
  const left: readonly unknown[] = a.left;
  const fields: readonly unknown[] = [...CARD_FIELDS, ...IDENTITY_FIELDS];
  if (!left.every((f) => fields.includes(f))) return undefined;
  return left.length === 0 ? true : (left as readonly (CardField | IdentityField)[]);
}

/** What the user confirms before a card is filled (§6.4, D371), or why it cannot be. */
export async function askCard(
  runtime: PopupRuntime,
  tabId: number,
  itemId: string,
): Promise<CardAsk | Refusal | undefined> {
  const a = await ask(runtime, { type: 'card-ask', tabId, itemId });
  if (!a) return undefined;
  if (
    a.ok === true &&
    typeof a.site === 'string' &&
    typeof a.token === 'string' &&
    lastFour(a.last4)
  ) {
    return {
      site: a.site,
      token: a.token,
      ...(a.last4 === undefined ? {} : { last4: a.last4 }),
    };
  }
  return refused(a);
}

function target(value: unknown): value is SaveOffer['items'][number] {
  if (typeof value !== 'object' || value === null) return false;
  const { itemId, title, username } = value as Fields;
  return (
    typeof itemId === 'string' &&
    typeof title === 'string' &&
    (username === undefined || typeof username === 'string')
  );
}

/** Asks for the login typed on the tab's page, without its password, or why there is none (§6.5). */
export async function saveRead(
  runtime: PopupRuntime,
  tabId: number,
): Promise<SaveOffer | Refusal | undefined> {
  const a = await ask(runtime, { type: 'save-read', tabId });
  if (!a) return undefined;
  return (a.ok === true ? offered(a) : undefined) ?? refused(a);
}

function offered({ site, token, userName, items, suggested }: Fields): SaveOffer | undefined {
  if (
    typeof site === 'string' &&
    typeof token === 'string' &&
    typeof userName === 'string' &&
    Array.isArray(items) &&
    items.every(target) &&
    typeof suggested === 'string' &&
    ['new', 'choose', ...items.map((i) => i.itemId)].includes(suggested)
  ) {
    return { site, token, userName, items, suggested };
  }
  return undefined;
}

/**
 * The automatic offer pending for the tab, and whether it opened this popup, which then closes on the
 * first letter or digit typed (§6.5, D373).
 */
export async function pendingOffer(
  runtime: PopupRuntime,
  tabId: number,
): Promise<{ readonly offer: SaveOffer | undefined; readonly opened: boolean }> {
  const a = await ask(runtime, { type: 'save-offer', tabId });
  const { offer } = a ?? {};
  return {
    offer: typeof offer === 'object' && offer !== null ? offered(offer as Fields) : undefined,
    opened: a?.opened === true,
  };
}

/** The offer's password, once the user asks to see it (§6.5, D372). */
export async function saveReveal(
  runtime: PopupRuntime,
  token: string,
): Promise<string | undefined> {
  const a = await ask(runtime, { type: 'save-reveal', token });
  return a?.ok === true && typeof a.password === 'string' ? a.password : undefined;
}

/** Saves the offer: a new login, or the password of `itemId`. The session host holds the password. */
export async function saveConfirm(
  runtime: PopupRuntime,
  token: string,
  userName: string,
  itemId?: string,
): Promise<true | Refusal | undefined> {
  const a = await ask(runtime, {
    type: 'save-confirm',
    token,
    userName,
    ...(itemId === undefined ? {} : { itemId }),
  });
  if (!a) return undefined;
  return a.ok === true ? true : refused(a);
}

/**
 * "Not now": the session host forgets the offer; with `never`, it also stops offering on the site:
 * `true` once done, or why not.
 */
export async function saveRefuse(
  runtime: PopupRuntime,
  token: string,
  never = false,
): Promise<true | Refusal | undefined> {
  const a = await ask(runtime, { type: 'save-refuse', token, never });
  if (!a) return undefined;
  return a.ok === true ? true : refused(a);
}

/**
 * Keeps a connection to the session host, which drops a card's confirmation and a save offer when it
 * ends with the popup (§6.4, §6.5, D371, D372). It carries nothing. Returns the way to end it.
 */
export function holdCards(runtime: PopupRuntime): () => void {
  const port = runtime.connect();
  return () => {
    port.disconnect();
  };
}

/**
 * The tab the popup was opened over: the active tab of its window. The browser grants `activeTab`
 * on it for the user's click (§6.1).
 */
export async function activeTab(): Promise<number | undefined> {
  const tabs = (
    globalThis as {
      chrome?: { tabs?: { query(q: object): Promise<{ id?: number }[]> } };
    }
  ).chrome?.tabs;
  try {
    const [tab] = (await tabs?.query({ active: true, currentWindow: true })) ?? [];
    return tab?.id;
  } catch {
    return undefined;
  }
}

/**
 * The keys of the `fill` command (§6.2), as the browser shows them: the user can change or clear
 * them in the browser, so the popup reads them. `undefined` when none is set or none can be read.
 */
export async function fillShortcut(): Promise<string | undefined> {
  const commands = (
    globalThis as {
      chrome?: { commands?: { getAll(): Promise<{ name?: string; shortcut?: string }[]> } };
    }
  ).chrome?.commands;
  try {
    const all = (await commands?.getAll()) ?? [];
    const shortcut = all.find((c) => c.name === 'fill')?.shortcut;
    return shortcut === '' ? undefined : shortcut;
  } catch {
    return undefined;
  }
}

/** A shortcut's keys: `Ctrl+Shift+L` by its `+`, macOS's `⇧⌘L` by its characters. */
export function shortcutKeys(shortcut: string): readonly string[] {
  if (shortcut.includes('+')) return shortcut.split('+');
  return Array.from(new Intl.Segmenter().segment(shortcut), (s) => s.segment);
}

export interface Copied {
  readonly value: string;
  readonly clearSeconds: number;
}

export async function copy(
  runtime: PopupRuntime,
  itemId: string,
  field: Copyable,
): Promise<Copied | Refusal | undefined> {
  const a = await ask(runtime, { type: 'copy', itemId, field });
  if (!a) return undefined;
  if (a.ok === true && typeof a.value === 'string' && typeof a.clearSeconds === 'number') {
    return { value: a.value, clearSeconds: a.clearSeconds };
  }
  return refused(a);
}

/**
 * Tells the session host the copy is in the clipboard, so its clear runs from the write, or at
 * once when the vault locked in between (§6.3, EX-05).
 */
export async function copyWritten(runtime: PopupRuntime): Promise<void> {
  await ask(runtime, { type: 'copy-written' });
}

export async function lock(runtime: PopupRuntime): Promise<void> {
  await ask(runtime, { type: 'lock' });
}

/**
 * Asks the session host to open a new item and come forward: `true` once done, or why it was
 * refused. Only the tab goes: the session host reads its page itself (D345).
 */
export async function newItem(
  runtime: PopupRuntime,
  tabId: number,
): Promise<true | Refusal | undefined> {
  const a = await ask(runtime, { type: 'new-item', tabId });
  if (!a) return undefined;
  if (a.ok === true) return true;
  return refused(a);
}

/** Answered by the service worker, which opens the session host or focuses it (D286). */
export async function openHost(runtime: PopupRuntime): Promise<void> {
  await ask(runtime, { type: 'open-host' });
}

/** Calls `listener` when the session host says the vault locked (§3.2). */
export function onLocked(runtime: PopupRuntime, listener: () => void): void {
  runtime.onMessage.addListener((message, sender) => {
    if (!fromPage(sender, runtime, [HOST_PAGE])) return false;
    const parsed = parseRequest(message, POPUP_TYPES);
    if (parsed.kind === 'request') listener();
    return false;
  });
}
