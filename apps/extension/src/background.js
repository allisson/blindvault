// @ts-check
// The extension's service worker in Chrome, its event page in Firefox (extension.md §1). It holds no
// state and no key. Shipped as written, with no bundler. It opens the session host, the app in a
// pinned tab, or focuses it (D286); clears the clipboard for the session host (§6.3); takes the
// `fill` command and hands it to the session host (§6.2, D287); relays passkey requests and their
// answers between the content scripts and the session host (§7.7, D289); and defers an update while
// a session host exists (§8.1): the session host reloads the extension once the vault is locked.

/**
 * @typedef {object} Context
 * @property {string} [documentUrl]
 * @property {number} tabId
 * @property {number} windowId
 *
 * @typedef {object} Listened
 * @property {(listener: (...args: any[]) => unknown) => void} addListener
 *
 * @typedef {object} Sender
 * @property {string} [id]
 * @property {string} [url]
 * @property {string | undefined} [origin]
 * @property {number | undefined} [frameId]
 * @property {{ id?: number, url?: string, active?: boolean, windowId?: number } | undefined} [tab]
 *
 * @typedef {object} Api The part of `chrome.*` this script uses.
 * @property {object} runtime
 * @property {string} [runtime.id]
 * @property {(path: string) => string} runtime.getURL
 * @property {(filter: { contextTypes: string[] }) => Promise<Context[]>} runtime.getContexts
 * @property {() => void} runtime.reload
 * @property {(message: unknown) => Promise<unknown>} runtime.sendMessage
 * @property {Listened} runtime.onUpdateAvailable
 * @property {Listened} runtime.onMessage
 * @property {object} action
 * @property {() => Promise<void>} action.openPopup
 * @property {(details: { tabId: number, text: string }) => Promise<void>} action.setBadgeText
 * @property {{ onCommand: Listened }} commands
 * @property {object} tabs
 * @property {(properties: { url: string, pinned: boolean, active?: boolean }) => Promise<unknown>} tabs.create
 * @property {(tabId: number) => Promise<{ active?: boolean, windowId?: number }>} tabs.get
 * @property {(tabId: number, message: unknown, options: { frameId: number }) => Promise<unknown>} tabs.sendMessage
 * @property {(tabId: number, properties: { active: boolean }) => Promise<unknown>} tabs.update
 * @property {object} windows
 * @property {(windowId: number, properties: { focused: boolean }) => Promise<unknown>} windows.update
 * @property {(windowId: number) => Promise<{ focused?: boolean }>} windows.get
 * @property {Offscreen} [offscreen] Chrome only.
 *
 * @typedef {{ writeText: (text: string) => Promise<void> }} Clipboard Firefox's event page's.
 *
 * @typedef {object} Offscreen
 * @property {(parameters: { url: string, reasons: string[], justification: string }) => Promise<void>} createDocument
 * @property {() => Promise<void>} closeDocument
 * @property {() => Promise<boolean>} hasDocument
 */

export const HOST_PAGE = 'index.html';
export const POPUP_PAGE = 'popup.html';
export const OFFSCREEN_PAGE = 'offscreen.html';

/**
 * The tab showing the session host, if one is open.
 * @param {Api} api
 * @returns {Promise<Context | undefined>}
 */
export async function findHost(api) {
  const url = api.runtime.getURL(HOST_PAGE);
  const tabs = await api.runtime.getContexts({ contextTypes: ['TAB'] });
  return tabs.find((c) => c.documentUrl === url);
}

/** @param {Api} api */
export async function openHost(api) {
  const host = await findHost(api);
  if (host) {
    await api.tabs.update(host.tabId, { active: true });
    await api.windows.update(host.windowId, { focused: true });
    return;
  }
  await api.tabs.create({ url: api.runtime.getURL(HOST_PAGE), pinned: true });
}

/**
 * With no session host, no vault is open here: the update applies at once.
 * @param {Api} api
 */
export async function updateAvailable(api) {
  if (!(await findHost(api))) api.runtime.reload();
}

/**
 * Writes the empty string without the focus: Chrome through an offscreen document, Firefox from
 * this event page (§6.3, D282).
 * @param {Api} api
 * @param {Clipboard | undefined} clipboard
 */
export async function clearClipboard(api, clipboard) {
  const offscreen = api.offscreen;
  if (!offscreen) {
    if (!clipboard) throw new Error('no clipboard');
    await clipboard.writeText('');
    return;
  }
  if (await offscreen.hasDocument()) await offscreen.closeDocument();
  await offscreen.createDocument({
    url: OFFSCREEN_PAGE,
    reasons: ['CLIPBOARD'],
    justification: 'Clears the clipboard after a copy.',
  });
  await offscreen.closeDocument();
}

/**
 * Whether the session host filled the tab: its answer to `command-fill` (§4).
 * @param {unknown} answer
 */
function filled(answer) {
  if (typeof answer !== 'object' || answer === null) return false;
  const a = /** @type {Record<string, unknown>} */ (answer);
  return a.v === 1 && a.id === 0 && a.ok === true && a.result === 'filled';
}

/**
 * The `fill` command (§6.2). On the session host's own tab the browser took the app's lock shortcut,
 * so it locks (D286). On another tab the session host fills when exactly one item matches; any other
 * answer, or none, opens the popup.
 * @param {Api} api
 * @param {{ id?: number } | undefined} tab
 */
export async function command(api, tab) {
  const host = await findHost(api);
  if (host && tab?.id === host.tabId) {
    await api.runtime.sendMessage({ v: 1, type: 'lock', id: 0 }).catch(() => undefined);
    return;
  }
  if (host && tab?.id !== undefined) {
    const answer = await api.runtime
      .sendMessage({ v: 1, type: 'command-fill', id: 0, tabId: tab.id })
      .catch(() => undefined);
    if (filled(answer)) return;
  }
  await api.action.openPopup().catch(() => undefined);
}

export const CONFIRM_PAGE = 'confirm.html';

/** The types the service worker answers, and the pages each may come from (extension.md §4). */
const PAGES = /** @type {const} */ ({
  'open-host': [POPUP_PAGE, CONFIRM_PAGE],
  'clipboard-clear': [HOST_PAGE],
  'passkey-answer': [HOST_PAGE],
  'save-mark': [HOST_PAGE],
});
/** The keys of each type beside `v`, `type` and `id` (§4, §7.7). */
const KEYS = /** @type {const} */ ({
  'open-host': [],
  'clipboard-clear': [],
  'passkey-answer': ['tabId', 'frameId', 'request', 'result'],
  'passkey-create': ['request', 'options'],
  'passkey-get': ['request', 'options'],
  'passkey-cancel': ['request'],
  'save-arm': [],
  'save-sent': ['userName', 'password', 'changed'],
  'save-mark': ['tabId', 'on', 'open'],
});
/** Every type of the extension's messages: the others are answered by another page. */
const TYPES = [
  'status',
  'search',
  'copy',
  'copy-written',
  'lock',
  'matches',
  'card-ask',
  'fill',
  'command-fill',
  'new-item',
  'save-read',
  'save-reveal',
  'save-confirm',
  'save-refuse',
  'save-offer',
  'save-arm',
  'save-sent',
  'save-mark',
  'open-host',
  'clipboard-clear',
  'locked',
  'passkey-create',
  'passkey-get',
  'passkey-cancel',
  'passkey-answer',
  'confirm-details',
  'confirm-choice',
];
const REQUEST = /^[0-9a-f]{32}$/;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function object(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is number} */
function index(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * A page's origin as the browser reports it: `sender.origin`, never a value of the message, nor the
 * origin of `sender.url`, which names a sandboxed frame's URL and not its opaque origin (§7.2, P-05).
 * Every browser the extension supports gives it (§10).
 * @param {Sender} sender
 */
function senderOrigin(sender) {
  return typeof sender.origin === 'string' ? sender.origin : undefined;
}

/** @param {string | undefined} url */
function originOf(url) {
  try {
    return url === undefined ? undefined : new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * The frame a content script's message comes from, as the browser reports it (§6.5, §7.2). `null` for a
 * sender with no tab, which is not a page's.
 * @param {Sender} sender
 */
function frameOf(sender) {
  const tabId = sender.tab?.id;
  const { frameId } = sender;
  const origin = senderOrigin(sender);
  const topOrigin = originOf(sender.tab?.url);
  return index(tabId) && index(frameId) && origin !== undefined && topOrigin !== undefined
    ? { tabId, frameId, origin, topOrigin }
    : null;
}

/**
 * @typedef {{ type: 'open-host' | 'clipboard-clear' }
 *   | { type: 'passkey-answer', tabId: number, frameId: number, request: string, result: Record<string, unknown> }
 *   | { type: 'passkey-create' | 'passkey-get', request: string, options: Record<string, unknown>,
 *       tabId: number, frameId: number, origin: string, topOrigin: string }
 *   | { type: 'passkey-cancel', request: string, tabId: number, frameId: number }
 *   | { type: 'save-arm', tabId: number, frameId: number, origin: string, topOrigin: string }
 *   | { type: 'save-sent', tabId: number, frameId: number, origin: string, topOrigin: string,
 *       userName: string, password: string, changed: boolean }
 *   | { type: 'save-mark', tabId: number, on: boolean, open: boolean }} Handled
 */

/**
 * The request when it is one the service worker answers, from the sender it expects; `undefined`
 * when another page answers it; `null` when it is refused. A passkey request comes from a content
 * script, so from a tab; its origin, frame and top frame's origin are the browser's (§7.2).
 * @param {unknown} message
 * @param {Sender} sender
 * @param {Api} api
 * @returns {Handled | undefined | null}
 */
export function parseRequest(message, sender, api) {
  if (!object(message)) return null;
  const m = message;
  const type = m.type;
  if (typeof type !== 'string' || !TYPES.includes(type)) return null;
  if (!(type in KEYS)) return undefined;
  const t = /** @type {keyof typeof KEYS} */ (type);
  const allowed = ['v', 'type', 'id', ...KEYS[t]];
  const keys = Object.keys(m);
  if (keys.length !== allowed.length || !keys.every((k) => allowed.includes(k))) return null;
  if (m.v !== 1 || !index(m.id) || sender.id !== api.runtime.id) return null;
  if (t === 'passkey-create' || t === 'passkey-get') {
    const { request, options } = m;
    if (typeof request !== 'string' || !REQUEST.test(request) || !object(options)) return null;
    const frame = frameOf(sender);
    return frame && { type: t, request, options, ...frame };
  }
  if (t === 'save-arm' || t === 'save-sent') {
    const frame = frameOf(sender);
    if (!frame || t === 'save-arm') return frame && { type: 'save-arm', ...frame };
    const { userName, password, changed } = m;
    if (typeof userName !== 'string' || typeof password !== 'string') return null;
    if (typeof changed !== 'boolean') return null;
    return { type: t, ...frame, userName, password, changed };
  }
  if (t === 'passkey-cancel') {
    const { request } = m;
    const tabId = sender.tab?.id;
    const { frameId } = sender;
    if (typeof request !== 'string' || !REQUEST.test(request)) return null;
    // From a content script only, and for its own frame, which the browser names.
    if (!index(tabId) || !index(frameId)) return null;
    return { type: t, request, tabId, frameId };
  }
  // The page without its query or fragment; `URL.origin` is "null" for an extension's scheme
  // outside a browser.
  const page = sender.url?.split(/[?#]/)[0];
  if (!PAGES[t].some((p) => api.runtime.getURL(p) === page)) return null;
  if (t === 'save-mark') {
    const { tabId, on, open } = m;
    if (!index(tabId) || typeof on !== 'boolean' || typeof open !== 'boolean') return null;
    return { type: t, tabId, on, open };
  }
  if (t !== 'passkey-answer') return { type: t };
  const { tabId, frameId, request, result } = m;
  if (!index(tabId) || !index(frameId) || typeof request !== 'string' || !REQUEST.test(request)) {
    return null;
  }
  return object(result) ? { type: t, tabId, frameId, request, result } : null;
}

/**
 * Whether the page asking has the focus, as the browser requires of a WebAuthn call: its tab the
 * active one of a focused window. Read from the browser, never from the page, so a background tab
 * opens no window and takes no focus (§7.2, EX-01, D333). The frame's own rule, its Permissions
 * Policy, is the isolated script's.
 * @param {Api} api
 * @param {Sender} sender
 */
export async function pageFocused(api, sender) {
  const tab = sender.tab;
  if (tab?.active !== true || !index(tab.windowId)) return false;
  try {
    return (await api.windows.get(tab.windowId)).focused === true;
  } catch {
    return false;
  }
}

/** How long the service worker waits for a new session host to listen (§7.4). */
export const FORWARD_TRIES = 80;
export const FORWARD_PAUSE = 250;

/** @param {number} ms */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @type {Promise<unknown> | undefined} A session host being created, so two requests make one. */
let creating;

/** @typedef {{ cancelled: boolean }} Forwarding */

/**
 * @type {Map<string, Forwarding>} The requests being forwarded, by tab, frame and request, from the
 * moment they arrive: a cancel that comes while the focus is read, the session host is looked up or
 * it loads is kept for them, not lost (EX-03, XP-01).
 */
const forwarding = new Map();

/** @param {{ tabId: number, frameId: number, request: string }} r */
const forwardKey = (r) => `${String(r.tabId)}:${String(r.frameId)}:${r.request}`;

/**
 * Registers a request as forwarded, synchronously, before anything is awaited.
 * @param {{ tabId: number, frameId: number, request: string }} request
 * @returns {Forwarding}
 */
function track(request) {
  const state = { cancelled: false };
  forwarding.set(forwardKey(request), state);
  return state;
}

/**
 * Forgets a request, unless a later one with the same key took its place.
 * @param {{ tabId: number, frameId: number, request: string }} request
 * @param {Forwarding} state
 */
function untrack(request, state) {
  const key = forwardKey(request);
  if (forwarding.get(key) === state) forwarding.delete(key);
}

/**
 * Hands a passkey request to the session host (§7.7 Route, step 2), creating one pinned in the
 * background when none exists (§7.4). Whether the session host accepted it. A request the page
 * aborted meanwhile is not forwarded, and creates no session host (XP-01).
 * @param {Api} api
 * @param {Extract<Handled, { type: 'passkey-create' | 'passkey-get' }>} request
 * @param {(ms: number) => Promise<unknown>} [wait]
 * @param {Forwarding} [state] The request's entry, when its caller registered it.
 */
export async function forwardPasskey(api, request, wait = pause, state = track(request)) {
  try {
    // Checked again after the lookup: another request may have started one meanwhile.
    const found = creating !== undefined || (await findHost(api)) !== undefined;
    if (state.cancelled) return false;
    if (!found && !creating) {
      creating = api.tabs.create({
        url: api.runtime.getURL(HOST_PAGE),
        pinned: true,
        active: false,
      });
    }
    await creating?.finally(() => {
      creating = undefined;
    });
    const message = { v: 1, id: 0, ...request };
    for (let i = 0; i < FORWARD_TRIES && !state.cancelled; i++) {
      const answer = await api.runtime.sendMessage(message).catch(() => undefined);
      // No answer: the session host is still loading, or no page listens yet.
      if (answer !== undefined && answer !== null) {
        const accepted = object(answer) && answer.v === 1 && answer.id === 0 && answer.ok === true;
        // Aborted while the session host took it: that request ends there (P-03, EX-03).
        if (accepted && state.cancelled) await sendCancel(api, request);
        return accepted;
      }
      await wait(FORWARD_PAUSE);
    }
    return false;
  } finally {
    untrack(request, state);
  }
}

/**
 * @param {Api} api
 * @param {{ request: string, tabId: number, frameId: number }} r
 */
async function sendCancel(api, r) {
  const { request, tabId, frameId } = r;
  await api.runtime
    .sendMessage({ v: 1, id: 0, type: 'passkey-cancel', request, tabId, frameId })
    .catch(() => undefined);
}

/**
 * Tells the session host the page aborted its call (§7.7 Route, P-03). A request still being
 * forwarded is ended by the forward, so a session host still loading does not lose the cancel
 * (EX-03). With no session host there is no request to end, and none is created.
 * @param {Api} api
 * @param {Extract<Handled, { type: 'passkey-cancel' }>} cancel
 */
export async function cancelPasskey(api, cancel) {
  const forwarded = forwarding.get(forwardKey(cancel));
  if (forwarded) {
    forwarded.cancelled = true;
    return;
  }
  if (!(await findHost(api))) return;
  await api.runtime.sendMessage({ v: 1, id: 0, ...cancel });
}

/**
 * Hands the session host's answer to the frame that asked (§7.7 Route, step 4).
 * @param {Api} api
 * @param {Extract<Handled, { type: 'passkey-answer' }>} answer
 */
export async function deliverAnswer(api, answer) {
  const { tabId, frameId, request, result } = answer;
  await api.tabs.sendMessage(
    tabId,
    { v: 1, type: 'passkey-answer', id: 0, request, result },
    { frameId },
  );
}

/**
 * Hands the save script's message to the session host (§6.5, D372): whether it armed the frame. With no
 * session host the answer is no, and none is created.
 * @param {Api} api
 * @param {Extract<Handled, { type: 'save-arm' | 'save-sent' }>} message
 */
export async function forwardSave(api, message) {
  if (!(await findHost(api))) return false;
  const answer = await api.runtime.sendMessage({ v: 1, id: 0, ...message }).catch(() => undefined);
  return (
    object(answer) &&
    answer.v === 1 &&
    answer.id === 0 &&
    answer.ok === true &&
    answer.armed === true
  );
}

/**
 * Shows or clears the icon's mark on a tab, and opens the popup over it once (§6.5, D373): whether it
 * opened. Only over the tab the user is looking at, whose offer the popup would show; a browser that
 * refuses to open it leaves the mark alone.
 * @param {Api} api
 * @param {Extract<Handled, { type: 'save-mark' }>} mark
 */
export async function markTab(api, { tabId, on, open }) {
  try {
    await api.action.setBadgeText({ tabId, text: on ? '+' : '' });
    if (!open || !(await pageFocused(api, { tab: await api.tabs.get(tabId) }))) return false;
    await api.action.openPopup();
    return true;
  } catch {
    // The tab is gone, or the browser refused.
    return false;
  }
}

/**
 * Registers the listeners, at the top level as Manifest V3 asks.
 * @param {Api} api
 * @param {Clipboard} [clipboard] Firefox's event page writes the clipboard itself.
 */
export function start(api, clipboard) {
  api.runtime.onUpdateAvailable.addListener(() => {
    void updateAvailable(api);
  });
  api.commands.onCommand.addListener(
    /** @param {string} name @param {{ id?: number } | undefined} tab */
    (name, tab) => {
      if (name === 'fill') void command(api, tab);
    },
  );
  api.runtime.onMessage.addListener(
    /**
     * @param {unknown} message
     * @param {Sender} sender
     * @param {(answer: unknown) => void} respond
     */
    (message, sender, respond) => {
      const request = parseRequest(message, sender, api);
      if (request === undefined) return false;
      const id = /** @type {{ id?: unknown }} */ (message).id;
      const answerId = index(id) ? id : 0;
      const ok = () => {
        respond({ v: 1, id: answerId, ok: true });
      };
      const refuse = () => {
        respond({ v: 1, id: answerId, ok: false, error: 'invalid' });
      };
      if (request === null) {
        // A message no page of the extension sends, or from a sender that may not send it.
        refuse();
        return false;
      }
      if (request.type === 'passkey-answer') {
        // The frame may be gone: its page's call ended with it.
        deliverAnswer(api, request).catch(() => undefined);
        return false;
      }
      if (request.type === 'passkey-cancel') {
        cancelPasskey(api, request).then(ok, refuse);
        return true;
      }
      if (request.type === 'passkey-create' || request.type === 'passkey-get') {
        // Registered before anything is awaited, so a cancel is never lost (XP-01).
        const state = track(request);
        // A page without the focus goes to the browser, which refuses it (EX-01).
        pageFocused(api, sender)
          .then((focused) => (focused ? forwardPasskey(api, request, pause, state) : false))
          .finally(() => {
            untrack(request, state);
          })
          .then((accepted) => {
            (accepted ? ok : refuse)();
          }, refuse);
        return true;
      }
      if (request.type === 'save-arm') {
        forwardSave(api, request).then((armed) => {
          (armed ? ok : refuse)();
        }, refuse);
        return true;
      }
      if (request.type === 'save-sent') {
        // The same answer whatever becomes of it: the page's frame learns nothing (§6.5).
        forwardSave(api, request).then(ok, ok);
        return true;
      }
      if (request.type === 'save-mark') {
        void markTab(api, request).then((opened) => {
          respond({ v: 1, id: answerId, ok: true, opened });
        });
        return true;
      }
      const work = request.type === 'open-host' ? openHost(api) : clearClipboard(api, clipboard);
      work.then(ok, refuse);
      return true;
    },
  );
}

const api = /** @type {{ chrome?: Api }} */ (globalThis).chrome;
// Chrome's service worker has no `navigator.clipboard`, and uses the offscreen document.
if (api?.runtime.id) start(api, globalThis.navigator?.clipboard);
