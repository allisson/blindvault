import { type Field, type ItemView, type VaultSession } from '@blindvault/vault';
import { describe, expect, it, vi } from 'vitest';

import { type TabsPort } from './fill';
import {
  type PopupSlot,
  type HostApp,
  type HostRuntime,
  answer,
  matchingLogins,
  searchItems,
  searchLogins,
  serveHost,
} from './host';
import { type InPageOrder } from './inject';
import { PasskeyHost } from './passkey-host';
import { toBase64url } from './passkey-options';
import { type Request, SEARCH_MAX } from './rpc';

function id(n: number): Uint8Array {
  return Uint8Array.from({ length: 16 }, (_, i) => (i === 15 ? n : 0));
}
const hexOf = (n: number) => `${'0'.repeat(30)}${n.toString(16).padStart(2, '0')}`;

const TOTP = { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 } as const;

function login(n: number, title: string, fields: Field[], extra: Partial<ItemView> = {}): ItemView {
  return {
    id: id(n),
    hlc: {} as never,
    inTrash: false,
    item: { templateId: 'login', templateVersion: 1, title, fields, tags: [] },
    ...extra,
  };
}

const MAIL = login(1, 'Mail', [
  { type: 'text', role: 'username', value: 'ana@example.com' },
  { type: 'secret', role: 'password', value: 'hunter2' },
  { type: 'url', role: 'url', value: 'https://mail.example.com' },
  { type: 'totp', value: TOTP },
]);
const BANK = login(2, 'Bank', [
  { type: 'secret', role: 'password', value: 'b4nk' },
  { type: 'url', role: 'url', value: 'bank.example' },
]);
const TRASHED = login(3, 'Old mail', [{ type: 'secret', role: 'password', value: 'x' }], {
  inTrash: true,
});
const NOTE: ItemView = {
  id: id(4),
  hlc: {} as never,
  inTrash: false,
  item: {
    templateId: 'secure-note',
    templateVersion: 1,
    title: 'Mail note',
    fields: [{ type: 'secret', role: 'password', value: 'n' }],
    tags: [],
  },
};
const NEWER: ItemView = { id: id(5), hlc: {} as never, inTrash: false, readOnly: 'newer-content' };
const EMPTY_PASSWORD = login(6, 'Empty', [{ type: 'secret', role: 'password', value: '' }]);
const ITEMS = [MAIL, BANK, TRASHED, NOTE, NEWER, EMPTY_PASSWORD];

function app(unlocked = true, items: readonly ItemView[] = ITEMS, writable = true) {
  const session = {
    items: () => items,
    writable,
    preferences: { clipboardClearSeconds: 45 },
  } as unknown as VaultSession;
  const locks = vi.fn();
  const a: HostApp & { status: HostApp['status'] } = {
    status: unlocked ? { kind: 'unlocked', session } : { kind: 'locked' },
    lock: locks,
    subscribe: () => () => undefined,
  };
  return Object.assign(a, { locks });
}

/** A tab showing `url`, whose top frame has a password field; `fillResult` is the fill's answer. */
function tabsAt(
  url: string | undefined,
  fillResult: unknown = 'filled',
  card = false,
  identity = false,
) {
  const orders: InPageOrder[] = [];
  const port: TabsPort = {
    url: () => Promise.resolve(url),
    run: (_tabId, _frames, order) => {
      orders.push(order);
      if (order.kind !== 'probe') return Promise.resolve([{ frameId: 0, result: fillResult }]);
      const origin = url === undefined ? '' : new URL(url).origin;
      return Promise.resolve([
        {
          frameId: 0,
          result: {
            origin,
            password: true,
            focusedPassword: false,
            code: false,
            focusedCode: false,
            focusedText: false,
            card,
            focusedCard: false,
            identity,
            focusedIdentity: false,
            typed: false,
            asks: false,
            holds: false,
          },
        },
      ]);
    },
  };
  return { port, orders };
}

function deps(a = app(), tabs: TabsPort | undefined = tabsAt('https://mail.example.com/').port) {
  return {
    app: a,
    activity: vi.fn(),
    copied: vi.fn(),
    cleared: vi.fn(),
    now: () => 59_000,
    tabs,
    newItem: vi.fn(),
    written: vi.fn(),
  };
}

describe('searchLogins (D286)', () => {
  it('finds Login items by title, user name or URL, never by a secret', () => {
    expect(searchLogins(ITEMS, 'mail').map((f) => f.title)).toEqual(['Mail']);
    expect(searchLogins(ITEMS, 'ANA@').map((f) => f.title)).toEqual(['Mail']);
    expect(searchLogins(ITEMS, 'bank.example').map((f) => f.title)).toEqual(['Bank']);
    expect(searchLogins(ITEMS, 'hunter2')).toEqual([]);
    expect(searchLogins(ITEMS, 'JBSWY3DP')).toEqual([]);
  });

  it('lists every Login item outside the trash for an empty query, in title order', () => {
    expect(searchLogins(ITEMS, '  ')).toEqual([
      { itemId: hexOf(2), title: 'Bank', fields: ['password'] },
      { itemId: hexOf(6), title: 'Empty', fields: [] },
      {
        itemId: hexOf(1),
        title: 'Mail',
        username: 'ana@example.com',
        fields: ['username', 'password', 'totp'],
      },
    ]);
  });

  it('puts the favorites first, before the cut (D361)', () => {
    const last = login(200, 'Zebra', []);
    const star = { ...last, item: { ...last.item, tags: ['★'] } } as ItemView;
    const many = Array.from({ length: SEARCH_MAX + 5 }, (_, i) =>
      login(i, `Site ${String(i)}`, []),
    );
    const found = searchLogins([...many, star], '');
    expect(found).toHaveLength(SEARCH_MAX);
    expect(found[0]).toEqual({ itemId: hexOf(200), title: 'Zebra', favorite: true, fields: [] });
    expect(found[1]).not.toHaveProperty('favorite');
  });

  it('needs every term', () => {
    expect(searchLogins(ITEMS, 'mail ana').map((f) => f.title)).toEqual(['Mail']);
    expect(searchLogins(ITEMS, 'mail bank')).toEqual([]);
  });

  it(`answers at most ${String(SEARCH_MAX)} items`, () => {
    const many = Array.from({ length: SEARCH_MAX + 5 }, (_, i) =>
      login(i, `Site ${String(i)}`, []),
    );
    expect(searchLogins(many, 'site')).toHaveLength(SEARCH_MAX);
  });
});

const req = (r: Omit<Request, 'v' | 'id'>): Request => ({ v: 1, id: 7, ...r }) as Request;

describe('answer (extension.md §4, §6.3)', () => {
  it('tells the vault’s state, and whether it is read-only (§4, D345)', async () => {
    await expect(answer(req({ type: 'status' }), deps())).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      state: 'unlocked',
      readOnly: false,
    });
    await expect(
      answer(req({ type: 'status' }), deps(app(true, ITEMS, false))),
    ).resolves.toMatchObject({ state: 'unlocked', readOnly: true });
    await expect(answer(req({ type: 'status' }), deps(app(false)))).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      state: 'locked',
    });
  });

  it('locks', async () => {
    const d = deps();
    await expect(answer(req({ type: 'lock' }), d)).resolves.toEqual({ v: 1, id: 7, ok: true });
    expect(d.app.locks).toHaveBeenCalledTimes(1);
  });

  it('copies a password and starts the clear’s timer', async () => {
    const d = deps();
    const r = req({ type: 'copy', itemId: hexOf(1), field: 'password' } as never);
    await expect(answer(r, d)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      value: 'hunter2',
      clearSeconds: 45,
    });
    expect(d.copied).toHaveBeenCalledWith(45);
  });

  it('restarts the clear’s timer once the popup wrote, or clears at once after a lock (EX-05, D333)', async () => {
    const d = deps();
    await expect(answer(req({ type: 'copy-written' }), d)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
    });
    expect(d.copied).toHaveBeenCalledWith(45);
    expect(d.cleared).not.toHaveBeenCalled();
    const locked = deps(app(false));
    await expect(answer(req({ type: 'copy-written' }), locked)).resolves.toMatchObject({
      ok: true,
    });
    expect(locked.cleared).toHaveBeenCalledTimes(1);
    expect(locked.copied).not.toHaveBeenCalled();
  });

  it('copies the user name, and the current TOTP code (RFC 6238 at 59 s)', async () => {
    const d = deps();
    await expect(
      answer(req({ type: 'copy', itemId: hexOf(1), field: 'username' } as never), d),
    ).resolves.toMatchObject({ value: 'ana@example.com' });
    const code = await answer(req({ type: 'copy', itemId: hexOf(1), field: 'totp' } as never), d);
    expect(code).toMatchObject({ ok: true, value: expect.stringMatching(/^\d{6}$/) as unknown });
  });

  it.each([
    ['a trashed item', hexOf(3), 'password', 'not-found'],
    ['an item not a Login', hexOf(4), 'password', 'not-found'],
    ['an item of a newer app', hexOf(5), 'password', 'not-found'],
    ['an unknown item', hexOf(9), 'password', 'not-found'],
    ['a field the item lacks', hexOf(2), 'username', 'no-field'],
    ['an empty password', hexOf(6), 'password', 'no-field'],
  ])('refuses to copy from %s', async (_name, itemId, field, error) => {
    const d = deps();
    await expect(answer(req({ type: 'copy', itemId, field } as never), d)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: false,
      error,
    });
    expect(d.copied).not.toHaveBeenCalled();
  });

  it('answers nothing of the vault while it is locked', async () => {
    const d = deps(app(false));
    await expect(answer(req({ type: 'search', query: '' } as never), d)).resolves.toMatchObject({
      ok: false,
      error: 'locked',
    });
    await expect(
      answer(req({ type: 'copy', itemId: hexOf(1), field: 'password' } as never), d),
    ).resolves.toMatchObject({ ok: false, error: 'locked' });
  });
});

describe('matchingLogins (extension.md §5, D287)', () => {
  it('lists the Login items that match, with the URL that matched, never a trashed one', () => {
    expect(matchingLogins(ITEMS, 'https://mail.example.com/inbox')).toEqual([
      {
        itemId: hexOf(1),
        title: 'Mail',
        username: 'ana@example.com',
        fields: ['username', 'password', 'totp'],
        url: 'https://mail.example.com',
      },
    ]);
    expect(matchingLogins(ITEMS, 'https://bank.example/')).toMatchObject([
      { title: 'Bank', url: 'bank.example' },
    ]);
    expect(matchingLogins(ITEMS, 'https://www.bank.example/')).toEqual([]);
  });
});

describe('answer, filling (extension.md §6, D287)', () => {
  it('answers the matching items of the tab’s page, read from the browser', async () => {
    await expect(
      answer(req({ type: 'matches', tabId: 3 } as never), deps()),
    ).resolves.toMatchObject({ ok: true, items: [{ title: 'Mail' }] });
  });

  it('names the page by its host alone, with no path, query or fragment (D369)', async () => {
    const tabs = tabsAt('https://user:pw@mail.example.com:8443/in?token=abc#top').port;
    await expect(
      answer(req({ type: 'matches', tabId: 3 } as never), deps(app(), tabs)),
    ).resolves.toEqual({ v: 1, id: 7, ok: true, site: 'mail.example.com:8443', items: [] });
  });

  it.each([
    ['a page on http', 'http://mail.example.com/'],
    ['an extension page', 'chrome-extension://abc/index.html'],
    ['a tab whose URL the browser does not give', undefined],
  ])('answers that %s cannot match', async (_name, url) => {
    await expect(
      answer(req({ type: 'matches', tabId: 3 } as never), deps(app(), tabsAt(url).port)),
    ).resolves.toEqual({ v: 1, id: 7, ok: false, error: 'page' });
  });

  it('answers page with no browser tabs to read', async () => {
    await expect(
      answer(req({ type: 'matches', tabId: 3 } as never), { ...deps(), tabs: undefined }),
    ).resolves.toMatchObject({ ok: false, error: 'page' });
  });

  it('fills the user name, the password and the current code into the tab, with its top frame’s origin', async () => {
    const tabs = tabsAt('https://mail.example.com/login');
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId: hexOf(1) } as never), deps(app(), tabs.port)),
    ).resolves.toEqual({ v: 1, id: 7, ok: true });
    expect(tabs.orders).toEqual([
      { kind: 'probe' },
      {
        kind: 'fill',
        origin: 'https://mail.example.com',
        username: 'ana@example.com',
        password: 'hunter2',
        code: expect.stringMatching(/^\d{6}$/) as unknown,
      },
    ]);
  });

  it('fills an item that holds only a code, the same code the copy gives (D371)', async () => {
    const only = login(8, 'Code', [
      { type: 'url', role: 'url', value: 'https://mail.example.com' },
      { type: 'totp', value: TOTP },
      { type: 'totp', value: { ...TOTP, digits: 8 } },
    ]);
    const tabs = tabsAt('https://mail.example.com/2fa');
    const d = deps(app(true, [only]), tabs.port);
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId: hexOf(8) } as never), d),
    ).resolves.toMatchObject({ ok: true });
    const copied = await answer(req({ type: 'copy', itemId: hexOf(8), field: 'totp' } as never), d);
    expect(tabs.orders[1]).toEqual({
      kind: 'fill',
      origin: 'https://mail.example.com',
      code: (copied as { value?: string }).value,
    });
  });

  it('computes no code for an item that does not match the tab (D371)', async () => {
    const tabs = tabsAt('https://bank.example/');
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId: hexOf(1) } as never), deps(app(), tabs.port)),
    ).resolves.toMatchObject({ ok: false, error: 'no-match' });
    expect(tabs.orders).toEqual([]);
  });

  it('refuses to fill an item that does not match the tab, writing nothing', async () => {
    const tabs = tabsAt('https://mail.example.com/');
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId: hexOf(2) } as never), deps(app(), tabs.port)),
    ).resolves.toEqual({ v: 1, id: 7, ok: false, error: 'no-match' });
    expect(tabs.orders).toEqual([]);
  });

  it.each([
    ['a trashed item', hexOf(3), 'https://mail.example.com/', 'not-found'],
    ['an unknown item', hexOf(9), 'https://mail.example.com/', 'not-found'],
    ['a page that cannot match', hexOf(1), 'http://mail.example.com/', 'page'],
  ])('refuses to fill %s', async (_name, itemId, url, error) => {
    const tabs = tabsAt(url);
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId } as never), deps(app(), tabs.port)),
    ).resolves.toMatchObject({ ok: false, error });
    expect(tabs.orders).toEqual([]);
  });

  it('refuses an item with nothing to fill', async () => {
    const bare = login(8, 'Bare', [
      { type: 'url', role: 'url', value: 'https://mail.example.com' },
    ]);
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId: hexOf(8) } as never), deps(app(true, [bare]))),
    ).resolves.toMatchObject({ ok: false, error: 'no-field' });
  });

  it('reports a page that navigated, and one with no sign-in field', async () => {
    const r = req({ type: 'fill', tabId: 3, itemId: hexOf(1) } as never);
    const url = 'https://mail.example.com/';
    await expect(answer(r, deps(app(), tabsAt(url, 'moved').port))).resolves.toMatchObject({
      error: 'moved',
    });
    await expect(answer(r, deps(app(), tabsAt(url, 'no-target').port))).resolves.toMatchObject({
      error: 'no-target',
    });
  });

  it('refuses matches and fill while the vault is locked', async () => {
    const d = deps(app(false));
    await expect(answer(req({ type: 'matches', tabId: 3 } as never), d)).resolves.toMatchObject({
      error: 'locked',
    });
    await expect(
      answer(req({ type: 'fill', tabId: 3, itemId: hexOf(1) } as never), d),
    ).resolves.toMatchObject({ error: 'locked' });
  });
});

describe('answer, a new item (extension.md §4, D345)', () => {
  const newItem = (tabId = 12) => req({ type: 'new-item', tabId } as never);

  it('opens a new item with the origin and the host name of the tab, read from the browser', async () => {
    const d = deps(app(), tabsAt('https://mail.example.com:8443/sign-in?next=%2Finbox#top').port);
    await expect(answer(newItem(), d)).resolves.toEqual({ v: 1, id: 7, ok: true });
    expect(d.newItem).toHaveBeenCalledWith({
      url: 'https://mail.example.com:8443',
      title: 'mail.example.com',
    });
  });

  it('takes localhost over http, as a fill does (§5.1)', async () => {
    const d = deps(app(), tabsAt('http://localhost:5173/login').port);
    await answer(newItem(), d);
    expect(d.newItem).toHaveBeenCalledWith({ url: 'http://localhost:5173', title: 'localhost' });
  });

  it.each([
    ['a page on http', 'http://example.com/login'],
    ['an extension page', 'chrome-extension://abc/index.html'],
    ['a file', 'file:///tmp/login.html'],
    ['a tab whose URL the browser does not give', undefined],
  ])('opens an empty new item for %s', async (_name, url) => {
    const d = deps(app(), tabsAt(url).port);
    await expect(answer(newItem(), d)).resolves.toEqual({ v: 1, id: 7, ok: true });
    expect(d.newItem).toHaveBeenCalledWith(undefined);
  });

  it('opens an empty new item with no browser tabs to read', async () => {
    const d = { ...deps(), tabs: undefined };
    await answer(newItem(), d);
    expect(d.newItem).toHaveBeenCalledWith(undefined);
  });

  it('refuses while the vault is locked, opening nothing and reading no tab', async () => {
    const url = vi.fn(() => Promise.resolve('https://mail.example.com/'));
    const d = deps(app(false), { url, run: () => Promise.resolve([]) });
    await expect(answer(newItem(), d)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: false,
      error: 'locked',
    });
    expect(d.newItem).not.toHaveBeenCalled();
    expect(url).not.toHaveBeenCalled();
  });

  it('refuses a read-only vault, opening nothing and reading no tab', async () => {
    const url = vi.fn(() => Promise.resolve('https://mail.example.com/'));
    const d = deps(app(true, ITEMS, false), { url, run: () => Promise.resolve([]) });
    await expect(answer(newItem(), d)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: false,
      error: 'read-only',
    });
    expect(d.newItem).not.toHaveBeenCalled();
    expect(url).not.toHaveBeenCalled();
  });
});

describe('answer, the shortcut (extension.md §6.2)', () => {
  const command = req({ type: 'command-fill', tabId: 3 } as never);

  it('fills when exactly one item matches', async () => {
    const tabs = tabsAt('https://mail.example.com/');
    await expect(answer(command, deps(app(), tabs.port))).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      result: 'filled',
    });
    expect(tabs.orders.map((o) => o.kind)).toEqual(['probe', 'fill']);
  });

  it('opens the popup when several match, none matches, or the vault is locked', async () => {
    const twin = login(8, 'Mail too', [
      { type: 'secret', role: 'password', value: 'p' },
      { type: 'url', role: 'url', value: 'https://mail.example.com' },
    ]);
    const several = tabsAt('https://mail.example.com/');
    await expect(
      answer(command, deps(app(true, [MAIL, twin]), several.port)),
    ).resolves.toMatchObject({ result: 'popup' });
    expect(several.orders).toEqual([]);
    await expect(
      answer(command, deps(app(), tabsAt('https://nothing.example/').port)),
    ).resolves.toMatchObject({ result: 'popup' });
    await expect(answer(command, deps(app(false)))).resolves.toMatchObject({ result: 'popup' });
  });

  it('opens the popup when the page has no sign-in field', async () => {
    await expect(
      answer(command, deps(app(), tabsAt('https://mail.example.com/', 'no-target').port)),
    ).resolves.toMatchObject({ result: 'popup' });
  });
});

type Listener = Parameters<HostRuntime['onMessage']['addListener']>[0];
type ConnectListener = Parameters<HostRuntime['onConnect']['addListener']>[0];

function runtime() {
  let listener: Listener | undefined;
  const sent = vi.fn(() => Promise.resolve());
  let connected: ConnectListener | undefined;
  const r: HostRuntime = {
    id: 'abc',
    getURL: (path) => `chrome-extension://abc/${path}`,
    onMessage: {
      addListener: (l) => {
        listener = l;
      },
    },
    onConnect: {
      addListener: (l) => {
        connected = l;
      },
    },
    sendMessage: sent,
  };
  /** Opens a connection from `url`; the answer closes it. */
  const connect = (url: string) => {
    let closed: (() => void) | undefined;
    connected?.({
      sender: { id: 'abc', url },
      onDisconnect: {
        addListener: (l) => {
          closed = l;
        },
      },
    });
    return () => closed?.();
  };
  const send = (message: unknown, url: string) => {
    const respond = vi.fn();
    const kept = listener?.(message, { id: 'abc', url }, respond);
    return { respond, kept };
  };
  return { r, send, sent, connect };
}

const POPUP = 'chrome-extension://abc/popup.html';
const WORKER = 'chrome-extension://abc/background.js';
const CONFIRM = 'chrome-extension://abc/confirm.html#' + 'c'.repeat(32);

/** A `passkey-get` as the service worker forwards it, the origin taken from `MessageSender`. */
function passkeyGet(origin: string) {
  return {
    v: 1,
    type: 'passkey-get',
    id: 3,
    request: 'a'.repeat(32),
    options: { challenge: toBase64url(new Uint8Array(32)) },
    tabId: 7,
    frameId: 0,
    origin,
    topOrigin: origin,
  };
}

/** A `PasskeyHost` whose window and answers the test sees. */
function passkeys(a: HostApp = app()) {
  const answers: unknown[] = [];
  const opened: string[] = [];
  const host = new PasskeyHost({
    app: a,
    windows: {
      open: (token) => {
        opened.push(token);
        return Promise.resolve(1);
      },
      close: () => undefined,
      onRemoved: () => undefined,
    },
    answer: (x) => answers.push(x),
    token: () => 'c'.repeat(32),
    now: () => 0,
  });
  return { host, answers, opened };
}

describe('serveHost (extension.md §4)', () => {
  it('answers the popup, and counts it as activity (D284)', async () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    const { respond, kept } = send({ v: 1, type: 'status', id: 2 }, POPUP);
    expect(kept).toBe(true);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({
        v: 1,
        id: 2,
        ok: true,
        state: 'unlocked',
        readOnly: false,
      });
    });
    expect(d.activity).toHaveBeenCalledTimes(1);
  });

  it('takes new-item from the popup only, as activity (D345)', async () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    const { respond, kept } = send({ v: 1, type: 'new-item', id: 2, tabId: 12 }, POPUP);
    expect(kept).toBe(true);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 2, ok: true });
    });
    expect(d.newItem).toHaveBeenCalledTimes(1);
    expect(d.activity).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the confirmation window', CONFIRM],
    ['the service worker', WORKER],
  ])('refuses new-item from %s, opening nothing (D345)', (_name, url) => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    const { respond, kept } = send({ v: 1, type: 'new-item', id: 2, tabId: 12 }, url);
    expect(kept).toBe(false);
    expect(respond).toHaveBeenCalledWith({ v: 1, id: 2, ok: false, error: 'invalid' });
    expect(d.newItem).not.toHaveBeenCalled();
    expect(d.activity).not.toHaveBeenCalled();
  });

  it('ignores new-item from a content script, and refuses one carrying a URL (D345)', () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    const page = send({ v: 1, type: 'new-item', id: 2, tabId: 12 }, 'https://example.com/');
    expect(page.kept).toBe(false);
    expect(page.respond).not.toHaveBeenCalled();
    const forged = send(
      { v: 1, type: 'new-item', id: 3, tabId: 12, url: 'https://evil.example/' },
      POPUP,
    );
    expect(forged.respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
    expect(d.newItem).not.toHaveBeenCalled();
  });

  it('takes a lock from the service worker, on Chrome and on Firefox', () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    send({ v: 1, type: 'lock', id: 0 }, WORKER);
    send({ v: 1, type: 'lock', id: 0 }, 'chrome-extension://abc/_generated_background_page.html');
    expect(d.app.locks).toHaveBeenCalledTimes(2);
  });

  it('ignores a content script, whose sender is the web page', () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    const { respond, kept } = send(
      { v: 1, type: 'copy', id: 2, itemId: hexOf(1), field: 'password' },
      'https://example.com/',
    );
    expect(kept).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(d.copied).not.toHaveBeenCalled();
    expect(d.activity).not.toHaveBeenCalled();
  });

  it('refuses an invalid message with an error answer, and acts on nothing', () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    const { respond } = send({ v: 1, type: 'lock', id: 4, now: true }, POPUP);
    expect(respond).toHaveBeenCalledWith({ v: 1, id: 4, ok: false, error: 'invalid' });
    expect(d.app.locks).not.toHaveBeenCalled();
  });

  it.each([
    ['command-fill from the popup', { v: 1, type: 'command-fill', id: 2, tabId: 3 }, POPUP],
    [
      'fill from the service worker',
      { v: 1, type: 'fill', id: 2, tabId: 3, itemId: hexOf(1) },
      WORKER,
    ],
    ['matches from the service worker', { v: 1, type: 'matches', id: 2, tabId: 3 }, WORKER],
    [
      'copy from the service worker',
      { v: 1, type: 'copy', id: 2, itemId: hexOf(1), field: 'password' },
      WORKER,
    ],
  ])('refuses %s, acting on nothing', (_name, message, url) => {
    const { r, send } = runtime();
    const tabs = tabsAt('https://mail.example.com/');
    const d = deps(app(), tabs.port);
    serveHost(r, d);
    const { respond, kept } = send(message, url);
    expect(kept).toBe(false);
    expect(respond).toHaveBeenCalledWith({ v: 1, id: 2, ok: false, error: 'invalid' });
    expect(tabs.orders).toEqual([]);
    expect(d.copied).not.toHaveBeenCalled();
    expect(d.activity).not.toHaveBeenCalled();
  });

  it('ignores a fill from a content script, whose sender is the web page', () => {
    const { r, send } = runtime();
    const tabs = tabsAt('https://mail.example.com/');
    serveHost(r, deps(app(), tabs.port));
    const { respond, kept } = send(
      { v: 1, type: 'fill', id: 2, tabId: 3, itemId: hexOf(1) },
      'https://mail.example.com/login',
    );
    expect(kept).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(tabs.orders).toEqual([]);
  });

  it('takes command-fill from the service worker', async () => {
    const { r, send } = runtime();
    serveHost(r, deps());
    const { respond } = send({ v: 1, type: 'command-fill', id: 0, tabId: 3 }, WORKER);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 0, ok: true, result: 'filled' });
    });
  });

  it('stays silent on the service worker’s messages', () => {
    const { r, send } = runtime();
    serveHost(r, deps());
    const { respond, kept } = send({ v: 1, type: 'open-host', id: 1 }, POPUP);
    expect(kept).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });

  it.each(['elsewhere', 'starting'] as const)(
    'leaves the answer to the session host from a second tab that is %s (§3.1)',
    (kind) => {
      const { r, send } = runtime();
      const a = app(false);
      a.status = { kind };
      const d = deps(a);
      serveHost(r, d);
      const { respond, kept } = send({ v: 1, type: 'status', id: 1 }, POPUP);
      expect(kept).toBe(false);
      expect(respond).not.toHaveBeenCalled();
    },
  );

  it('acknowledges a passkey request from the service worker at once (§7.7, D289)', async () => {
    const { r, send } = runtime();
    const p = passkeys();
    serveHost(r, { ...deps(), passkeys: p.host });
    const { respond, kept } = send(passkeyGet('https://mail.example.com'), WORKER);
    expect(kept).toBe(true);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: true });
    });
    expect(p.opened).toEqual(['c'.repeat(32)]);
  });

  it('refuses a passkey request from a page other than the service worker, opening nothing', () => {
    const { r, send } = runtime();
    const p = passkeys();
    serveHost(r, { ...deps(), passkeys: p.host });
    for (const url of [POPUP, CONFIRM]) {
      const { respond } = send(passkeyGet('https://mail.example.com'), url);
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
    }
    const { respond, kept } = send(passkeyGet('https://mail.example.com'), 'https://evil.example/');
    expect(kept).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(p.opened).toEqual([]);
    expect(p.answers).toEqual([]);
  });

  it('refuses a passkey request with a forged or opaque origin key, or an unknown key', () => {
    const { r, send } = runtime();
    const p = passkeys();
    serveHost(r, { ...deps(), passkeys: p.host });
    for (const message of [
      passkeyGet('null'),
      { ...passkeyGet('https://mail.example.com'), userVerification: 'required' },
      {
        ...passkeyGet('https://mail.example.com'),
        options: { challenge: toBase64url(new Uint8Array(32)), mediation: 'conditional' },
      },
    ]) {
      const { respond } = send(message, WORKER);
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
    }
    expect(p.opened).toEqual([]);
  });

  it('answers the confirmation window, and only it, with the request’s details', async () => {
    const { r, send } = runtime();
    const p = passkeys();
    serveHost(r, { ...deps(), passkeys: p.host });
    send(passkeyGet('https://mail.example.com'), WORKER);
    const details = { v: 1, type: 'confirm-details', id: 5, token: 'c'.repeat(32) };
    const { respond } = send(details, CONFIRM);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({
        v: 1,
        id: 5,
        ok: true,
        state: {
          kind: 'get',
          origin: 'https://mail.example.com',
          rpId: 'mail.example.com',
          passkeys: [],
        },
      });
    });
    const fromPopup = send(details, POPUP);
    expect(fromPopup.respond).toHaveBeenCalledWith({ v: 1, id: 5, ok: false, error: 'invalid' });
    const other = send({ ...details, token: 'd'.repeat(32) }, CONFIRM);
    await vi.waitFor(() => {
      expect(other.respond).toHaveBeenCalledWith({ v: 1, id: 5, ok: false, error: 'not-found' });
    });
    const cancel = send(
      { v: 1, type: 'confirm-choice', id: 6, token: 'c'.repeat(32), choice: 'cancel' },
      CONFIRM,
    );
    await vi.waitFor(() => {
      expect(cancel.respond).toHaveBeenCalledWith({ v: 1, id: 6, ok: true });
    });
    expect(p.answers).toEqual([
      {
        tabId: 7,
        frameId: 0,
        request: 'a'.repeat(32),
        result: { kind: 'error', name: 'NotAllowedError' },
      },
    ]);
  });

  it('counts no passkey request and no window details as activity, so no site holds off the auto-lock (E-01)', async () => {
    const { r, send } = runtime();
    const p = passkeys();
    const d = { ...deps(), passkeys: p.host };
    serveHost(r, d);
    // A page of another site asking every 30 s: each request goes back to the browser unseen.
    for (let i = 0; i < 3; i++) {
      const { respond } = send(
        {
          ...passkeyGet('https://evil.example'),
          options: { challenge: toBase64url(new Uint8Array(32)), rpId: 'unrelated.example' },
        },
        WORKER,
      );
      await vi.waitFor(() => {
        expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: true });
      });
    }
    send(passkeyGet('https://mail.example.com'), WORKER);
    const details = send({ v: 1, type: 'confirm-details', id: 5, token: 'c'.repeat(32) }, CONFIRM);
    await vi.waitFor(() => {
      expect(details.respond).toHaveBeenCalled();
    });
    expect(p.opened).toHaveLength(1);
    expect(d.activity).not.toHaveBeenCalled();
  });

  it('counts a choice in the window as activity only once it used or saved a passkey (EX-04, D333)', async () => {
    const { r, send } = runtime();
    const outcomes: (true | 'locked')[] = [true, true, 'locked', true, true, true];
    const choose = vi.fn(() => Promise.resolve(outcomes.shift() ?? true));
    const d = { ...deps(), passkeys: { choose } as unknown as PasskeyHost };
    serveHost(r, d);
    const token = 'c'.repeat(32);
    const credentialId = '01';
    const itemId = 'd'.repeat(32);
    const choices = [
      { choice: 'cancel' },
      { choice: 'browser' },
      { choice: 'use', credentialId },
      { choice: 'use', credentialId },
      { choice: 'save', itemId },
      { choice: 'save-new' },
    ];
    const counted: number[] = [];
    for (const [i, choice] of choices.entries()) {
      const { respond } = send({ v: 1, type: 'confirm-choice', id: i, token, ...choice }, CONFIRM);
      await vi.waitFor(() => {
        expect(respond).toHaveBeenCalled();
      });
      counted.push(d.activity.mock.calls.length);
    }
    // Cancel, the browser and a refused use count nothing; an accepted use or save does.
    expect(counted).toEqual([0, 0, 0, 1, 2, 3]);
    // Only the two saves wrote an item the app has to show.
    expect(d.written).toHaveBeenCalledTimes(2);
  });

  it('ends a request the page aborted, on the service worker’s word only (P-03)', async () => {
    const { r, send } = runtime();
    const p = passkeys();
    const d = { ...deps(), passkeys: p.host };
    serveHost(r, d);
    send(passkeyGet('https://mail.example.com'), WORKER);
    const cancel = {
      v: 1,
      type: 'passkey-cancel',
      id: 8,
      request: 'a'.repeat(32),
      tabId: 7,
      frameId: 0,
    };
    expect(send(cancel, POPUP).respond).toHaveBeenCalledWith({
      v: 1,
      id: 8,
      ok: false,
      error: 'invalid',
    });
    expect(p.answers).toEqual([]);
    const { respond } = send(cancel, WORKER);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 8, ok: true });
    });
    expect(p.answers).toEqual([
      {
        tabId: 7,
        frameId: 0,
        request: 'a'.repeat(32),
        result: { kind: 'error', name: 'NotAllowedError' },
      },
    ]);
    expect(d.activity).not.toHaveBeenCalled();
  });

  it('takes a lock from the confirmation window', () => {
    const { r, send } = runtime();
    const d = deps();
    serveHost(r, d);
    send({ v: 1, type: 'lock', id: 0 }, CONFIRM);
    expect(d.app.locks).toHaveBeenCalledTimes(1);
  });

  it('tells the popup when the vault locks', () => {
    const { r, sent } = runtime();
    const listeners = new Set<() => void>();
    const a = {
      ...app(),
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    serveHost(r, deps(a));
    for (const l of listeners) l();
    expect(sent).not.toHaveBeenCalled();
    a.status = { kind: 'locked' };
    for (const l of listeners) l();
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      type: 'locked',
      id: expect.any(Number) as unknown,
    });
  });
});

const PIN = '9731';
const VISA: ItemView = {
  id: id(20),
  hlc: {} as never,
  inTrash: false,
  item: {
    templateId: 'card',
    templateVersion: 1,
    title: 'Visa',
    fields: [
      { type: 'text', role: 'cardholder', value: 'ANA LIMA' },
      { type: 'secret', role: 'number', value: '4242 4242-4242 4242' },
      { type: 'date', role: 'expiry', value: '2028-08' },
      { type: 'secret', role: 'cvv', value: '012' },
      { type: 'secret', role: 'pin', value: PIN },
    ],
    tags: [],
  },
};
const card = (
  n: number,
  title: string,
  extra: Partial<NonNullable<ItemView['item']>>,
): ItemView => ({
  ...VISA,
  id: id(n),
  item: { ...VISA.item, title, ...extra } as NonNullable<ItemView['item']>,
});
const SHORT = card(21, 'Meal card', {
  fields: [{ type: 'secret', role: 'number', value: '12345678901' }],
});
const STAR = card(22, 'Zeta', { tags: ['★'] });
const PIN_ONLY = card(23, 'Pin only', { fields: [{ type: 'secret', role: 'pin', value: PIN }] });
const OLD_CARD: ItemView = { ...VISA, id: id(24), inTrash: true };
const CARDS = [...ITEMS, VISA, SHORT, STAR, PIN_ONLY, OLD_CARD];
const SHOP = 'https://shop.example/pay?cart=1';

const FOUND_VISA = {
  itemId: hexOf(20),
  title: 'Visa',
  card: true,
  last4: '4242',
  fields: ['number', 'cardholder', 'expiry', 'cvv'],
};

describe('cards (extension.md §6.4, D371, CRYPTO-INV-036)', () => {
  const ask = (n = 20, tabId = 3) => req({ type: 'card-ask', tabId, itemId: hexOf(n) } as never);
  const fillCard = (token?: string, n = 20, tabId = 3) =>
    req({
      type: 'fill',
      tabId,
      itemId: hexOf(n),
      ...(token === undefined ? {} : { token }),
    } as never);
  const tokenOf = (a: unknown) => (a as { token: string }).token;
  const DONE = { wrote: true, left: [] };

  it('finds cards by their title in a search, never by a value, and lists none unasked', () => {
    expect(searchItems(CARDS, 'visa')).toEqual([FOUND_VISA]);
    for (const secret of ['4242', PIN, '2028', 'ana lima']) {
      expect(searchItems([VISA], secret)).toEqual([]);
    }
    expect(searchItems(CARDS, '').some((f) => f.card)).toBe(false);
    // The Android window's picker of logins, which shares the search, finds no card.
    expect(searchLogins(CARDS, 'visa')).toEqual([]);
  });

  it('shows the last four digits only of a number with 12 or more', () => {
    expect(searchItems(CARDS, 'meal')).toEqual([
      { itemId: hexOf(21), title: 'Meal card', card: true, fields: ['number'] },
    ]);
    const odd = card(25, 'Odd', {
      fields: [{ type: 'secret', role: 'number', value: 'see the safe 123' }],
    });
    expect(searchItems([odd], 'odd')[0]).not.toHaveProperty('last4');
  });

  it('lists the cards on a page that declares fields for them, favorites first, with no secret', async () => {
    const d = deps(app(true, CARDS), tabsAt(SHOP, DONE, true).port);
    const answered = await answer(req({ type: 'matches', tabId: 3 } as never), d);
    expect(answered).toMatchObject({ ok: true, site: 'shop.example', items: [] });
    const { cards } = answered as unknown as { cards: { title: string }[] };
    expect(cards.map((c) => c.title)).toEqual(['Zeta', 'Meal card', 'Pin only', 'Visa']);
    for (const secret of ['4242 4242', '42424242', '012"', PIN, '2028']) {
      expect(JSON.stringify(answered)).not.toContain(secret);
    }
  });

  it('lists no card on a page that declares none of their fields, nor on http', async () => {
    const plain = deps(app(true, CARDS), tabsAt(SHOP).port);
    await expect(
      answer(req({ type: 'matches', tabId: 3 } as never), plain),
    ).resolves.not.toHaveProperty('cards');
    const http = tabsAt('http://shop.example/', DONE, true);
    await expect(
      answer(req({ type: 'matches', tabId: 3 } as never), deps(app(true, CARDS), http.port)),
    ).resolves.toMatchObject({ error: 'page' });
    expect(http.orders).toEqual([]);
  });

  it('copies a card’s fields, the expiry as MM/YY, and never its PIN', async () => {
    const d = deps(app(true, CARDS));
    for (const [field, value] of [
      ['number', '4242 4242-4242 4242'],
      ['cardholder', 'ANA LIMA'],
      ['expiry', '08/28'],
      ['cvv', '012'],
    ]) {
      await expect(
        answer(req({ type: 'copy', itemId: hexOf(20), field } as never), d),
      ).resolves.toMatchObject({ ok: true, value });
    }
    await expect(
      answer(req({ type: 'copy', itemId: hexOf(20), field: 'pin' } as never), d),
    ).resolves.toMatchObject({ ok: false, error: 'no-field' });
    await expect(
      answer(req({ type: 'copy', itemId: hexOf(24), field: 'number' } as never), d),
    ).resolves.toMatchObject({ ok: false, error: 'not-found' });
  });

  it('asks with the page’s host and the last four digits, writing nothing', async () => {
    const tabs = tabsAt(SHOP, DONE, true);
    const slot: PopupSlot = {};
    const answered = await answer(ask(), deps(app(true, CARDS), tabs.port), slot);
    expect(answered).toEqual({
      v: 1,
      id: 7,
      ok: true,
      site: 'shop.example',
      last4: '4242',
      token: expect.stringMatching(/^[0-9a-f]{32}$/) as unknown,
    });
    expect(tabs.orders).toEqual([]);
  });

  it('fills a confirmed card once, as digits and with no PIN, and names what did not fit', async () => {
    const tabs = tabsAt(SHOP, { wrote: true, left: ['expiry'] }, true);
    const d = deps(app(true, CARDS), tabs.port);
    const slot: PopupSlot = {};
    const token = tokenOf(await answer(ask(), d, slot));
    await expect(answer(fillCard(token), d, slot)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      left: ['expiry'],
    });
    expect(tabs.orders).toEqual([
      { kind: 'probe' },
      {
        kind: 'fill-card',
        origin: 'https://shop.example',
        number: '4242424242424242',
        cardholder: 'ANA LIMA',
        expiry: '2028-08',
        cvv: '012',
      },
    ]);
    // Used once.
    await expect(answer(fillCard(token), d, slot)).resolves.toMatchObject({ error: 'invalid' });
    expect(tabs.orders).toHaveLength(2);
  });

  it.each([
    ['no token', () => fillCard()],
    ['another token', () => fillCard('0'.repeat(32))],
    ['another card', (t: string) => fillCard(t, 22)],
    ['another tab', (t: string) => fillCard(t, 20, 4)],
  ])('refuses a fill with %s, and drops the confirmation', async (_name, request) => {
    const tabs = tabsAt(SHOP, DONE, true);
    const d = deps(app(true, CARDS), tabs.port);
    const slot: PopupSlot = {};
    const token = tokenOf(await answer(ask(), d, slot));
    await expect(answer(request(token), d, slot)).resolves.toMatchObject({ error: 'invalid' });
    await expect(answer(fillCard(token), d, slot)).resolves.toMatchObject({ error: 'invalid' });
    expect(tabs.orders).toEqual([]);
  });

  it('keeps the last confirmation alone', async () => {
    const d = deps(app(true, CARDS), tabsAt(SHOP, DONE, true).port);
    const slot: PopupSlot = {};
    const first = tokenOf(await answer(ask(), d, slot));
    await answer(ask(22), d, slot);
    await expect(answer(fillCard(first), d, slot)).resolves.toMatchObject({ error: 'invalid' });
  });

  it.each([['https://evil.example/'], ['http://shop.example/'], [undefined]])(
    'writes nothing when the tab went to %s since the confirmation',
    async (url) => {
      const slot: PopupSlot = {};
      const a = app(true, CARDS);
      const token = tokenOf(await answer(ask(), deps(a, tabsAt(SHOP, DONE, true).port), slot));
      const tabs = tabsAt(url, DONE, true);
      await expect(answer(fillCard(token), deps(a, tabs.port), slot)).resolves.toMatchObject({
        error: 'moved',
      });
      expect(tabs.orders).toEqual([]);
    },
  );

  it('refuses a card with nothing to fill, a trashed one, and a page that cannot be filled', async () => {
    const shop = deps(app(true, CARDS), tabsAt(SHOP, DONE, true).port);
    await expect(answer(ask(23), shop)).resolves.toMatchObject({ error: 'no-field' });
    await expect(answer(ask(24), shop)).resolves.toMatchObject({ error: 'not-found' });
    await expect(answer(ask(1), shop)).resolves.toMatchObject({ error: 'not-found' });
    await expect(
      answer(ask(), deps(app(true, CARDS), tabsAt('http://shop.example/').port)),
    ).resolves.toMatchObject({ error: 'page' });
    await expect(answer(ask(), deps(app(false)))).resolves.toMatchObject({ error: 'locked' });
  });

  it('gives no token when the vault locks while the tab is read', async () => {
    const a = app(true, CARDS);
    const slot: PopupSlot = {};
    const port: TabsPort = {
      url: () => {
        a.status = { kind: 'locked' };
        return Promise.resolve(SHOP);
      },
      run: () => Promise.resolve([]),
    };
    await expect(answer(ask(), deps(a, port), slot)).resolves.toMatchObject({ error: 'locked' });
    expect(slot.asked).toBeUndefined();
  });

  it('never fills a card from the shortcut', async () => {
    const tabs = tabsAt(SHOP, DONE, true);
    await expect(
      answer(req({ type: 'command-fill', tabId: 3 } as never), deps(app(true, [VISA]), tabs.port)),
    ).resolves.toMatchObject({ result: 'popup' });
    expect(tabs.orders).toEqual([]);
  });

  /** A served session host and a confirmed card's token. */
  async function served() {
    const listeners = new Set<() => void>();
    const a = Object.assign(app(true, CARDS), {
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    });
    const tabs = tabsAt(SHOP, DONE, true);
    const rt = runtime();
    serveHost(rt.r, deps(a, tabs.port));
    const call = async (message: object, url = POPUP) => {
      const { respond } = rt.send({ v: 1, id: 7, ...message }, url);
      await vi.waitFor(() => {
        expect(respond).toHaveBeenCalled();
      });
      return respond.mock.calls[0]?.[0] as unknown;
    };
    const close = rt.connect(POPUP);
    const token = tokenOf(await call({ type: 'card-ask', tabId: 3, itemId: hexOf(20) }));
    const status = a.status;
    const setStatus = (next: HostApp['status']) => {
      a.status = next;
      for (const l of listeners) l();
    };
    const fillIt = () => call({ type: 'fill', tabId: 3, itemId: hexOf(20), token });
    return {
      rt,
      tabs,
      close,
      call,
      fillIt,
      lock: () => {
        setStatus({ kind: 'locked' });
      },
      unlock: () => {
        setStatus(status);
      },
    };
  }

  it('fills through the served session host while the popup stays open', async () => {
    const { fillIt, rt } = await served();
    // Another page of the extension closing changes nothing.
    rt.connect(CONFIRM)();
    await expect(fillIt()).resolves.toMatchObject({ ok: true });
  });

  it('drops the confirmation at a lock, even once unlocked again', async () => {
    const { fillIt, lock, unlock, tabs } = await served();
    lock();
    unlock();
    await expect(fillIt()).resolves.toMatchObject({ error: 'invalid' });
    expect(tabs.orders).toEqual([]);
  });

  it('drops the confirmation when the popup closes', async () => {
    const { fillIt, close, tabs } = await served();
    close();
    await expect(fillIt()).resolves.toMatchObject({ error: 'invalid' });
    expect(tabs.orders).toEqual([]);
  });

  it('takes card-ask from the popup only', async () => {
    const { call } = await served();
    const message = { type: 'card-ask', tabId: 3, itemId: hexOf(20) };
    for (const url of [WORKER, CONFIRM]) {
      await expect(call(message, url)).resolves.toMatchObject({ error: 'invalid' });
    }
  });
});

const ANA: ItemView = {
  id: id(40),
  hlc: {} as never,
  inTrash: false,
  item: {
    templateId: 'identity',
    templateVersion: 1,
    title: 'Personal',
    fields: [
      { type: 'text', role: 'firstName', value: 'Ana' },
      { type: 'text', role: 'lastName', value: 'Lima' },
      { type: 'date', role: 'birthDate', value: '1990-05-17' },
      { type: 'email', role: 'email', value: 'ana@example.com' },
      { type: 'phone', role: 'phone', value: '+55 11 91234-5678' },
      { type: 'long-text', role: 'address', value: 'Rua A, 1\nSão Paulo' },
      { type: 'secret', label: 'CPF', value: '123.456.789-09' } as unknown as Field,
      { type: 'url', label: 'Site', value: 'https://ana.example' } as unknown as Field,
    ],
    tags: [],
  },
};
const identity = (
  n: number,
  title: string,
  extra: Partial<NonNullable<ItemView['item']>>,
): ItemView => ({
  ...ANA,
  id: id(n),
  item: { ...ANA.item, title, ...extra } as NonNullable<ItemView['item']>,
});
const WORK = identity(41, 'Work', {
  tags: ['★'],
  fields: [{ type: 'email', role: 'email', value: 'ana@work.example' }],
});
const EMPTY = identity(42, 'Empty', { fields: [] });
const OLD_IDENTITY: ItemView = { ...ANA, id: id(43), inTrash: true };
const IDENTITIES = [...CARDS, ANA, WORK, EMPTY, OLD_IDENTITY];
const SIGN_UP = 'https://shop.example/sign-up';

describe('identities (extension.md §6.4, D371, CRYPTO-INV-036)', () => {
  const DONE = { wrote: true, left: [] };
  const show = (tabId = 3) => req({ type: 'matches', tabId } as never);
  const fillIt = (n = 40, tabId = 3) => req({ type: 'fill', tabId, itemId: hexOf(n) } as never);
  const signUp = (result: unknown = DONE) => tabsAt(SIGN_UP, result, false, true);

  it('finds identities by their title in a search, never by a value, and lists none unasked', () => {
    expect(searchItems(IDENTITIES, 'personal')).toEqual([
      {
        itemId: hexOf(40),
        title: 'Personal',
        identity: true,
        fields: ['firstName', 'lastName', 'email', 'phone', 'birthDate', 'address'],
      },
    ]);
    for (const value of ['lima', 'ana@example', '91234', '1990', 'paulo', '789', 'ana.example']) {
      expect(searchItems([ANA], value)).toEqual([]);
    }
    expect(searchItems(IDENTITIES, '').some((f) => f.identity)).toBe(false);
    expect(searchLogins(IDENTITIES, 'personal')).toEqual([]);
  });

  it('lists the identities on a page that declares fields for them, favorites first, with no value', async () => {
    const answered = await answer(show(), deps(app(true, IDENTITIES), signUp().port));
    expect(answered).toMatchObject({ ok: true, site: 'shop.example', items: [] });
    expect(answered).not.toHaveProperty('cards');
    const { identities } = answered as unknown as { identities: { title: string }[] };
    expect(identities.map((i) => i.title)).toEqual(['Work', 'Empty', 'Personal']);
    for (const value of ['Lima', 'example.com', '91234', '1990', 'Paulo', '789']) {
      expect(JSON.stringify(answered)).not.toContain(value);
    }
  });

  it('lists no identity on a page that declares none of their fields, nor when the vault locks meanwhile', async () => {
    const plain = deps(app(true, IDENTITIES), tabsAt(SIGN_UP, DONE, true).port);
    await expect(answer(show(), plain)).resolves.not.toHaveProperty('identities');
    const a = app(true, IDENTITIES);
    const { port } = signUp();
    const locking: TabsPort = {
      ...port,
      run: (...args) => {
        a.status = { kind: 'locked' };
        return port.run(...args);
      },
    };
    const slot: PopupSlot = {};
    await expect(answer(show(), deps(a, locking), slot)).resolves.toMatchObject({
      error: 'locked',
    });
    expect(slot.shown).toBeUndefined();
  });

  it('copies an identity’s fields as held, and none of its other fields', async () => {
    const d = deps(app(true, IDENTITIES));
    for (const [field, value] of [
      ['firstName', 'Ana'],
      ['lastName', 'Lima'],
      ['email', 'ana@example.com'],
      ['phone', '+55 11 91234-5678'],
      ['birthDate', '1990-05-17'],
      ['address', 'Rua A, 1\nSão Paulo'],
    ]) {
      await expect(
        answer(req({ type: 'copy', itemId: hexOf(40), field } as never), d),
      ).resolves.toMatchObject({ ok: true, value });
    }
    for (const [n, field, error] of [
      [40, 'number', 'no-field'],
      [41, 'phone', 'no-field'],
      [43, 'email', 'not-found'],
    ] as const) {
      await expect(
        answer(req({ type: 'copy', itemId: hexOf(n), field } as never), d),
      ).resolves.toMatchObject({ ok: false, error });
    }
  });

  it('fills an identity in one step, and names what did not fit', async () => {
    const tabs = signUp({ wrote: true, left: ['address'] });
    const d = deps(app(true, IDENTITIES), tabs.port);
    const slot: PopupSlot = {};
    await answer(show(), d, slot);
    await expect(answer(fillIt(), d, slot)).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      left: ['address'],
    });
    expect(tabs.orders.at(-1)).toEqual({
      kind: 'fill-identity',
      origin: 'https://shop.example',
      firstName: 'Ana',
      lastName: 'Lima',
      email: 'ana@example.com',
      phone: '+55 11 91234-5678',
      birthDate: '1990-05-17',
      address: 'Rua A, 1\nSão Paulo',
    });
  });

  it.each([['https://evil.example/'], ['http://shop.example/'], [undefined]])(
    'writes nothing when the tab went to %s since the popup showed the site',
    async (url) => {
      const a = app(true, IDENTITIES);
      const slot: PopupSlot = {};
      await answer(show(), deps(a, signUp().port), slot);
      const tabs = tabsAt(url, DONE, false, true);
      await expect(answer(fillIt(), deps(a, tabs.port), slot)).resolves.toMatchObject({
        error: 'moved',
      });
      expect(tabs.orders).toEqual([]);
    },
  );

  it('refuses an identity the popup showed for no page, for another tab, trashed or empty', async () => {
    const tabs = signUp();
    const d = deps(app(true, IDENTITIES), tabs.port);
    await expect(answer(fillIt(), d)).resolves.toMatchObject({ error: 'invalid' });
    const slot: PopupSlot = {};
    await answer(show(), d, slot);
    const probes = tabs.orders.length;
    await expect(answer(fillIt(40, 4), d, slot)).resolves.toMatchObject({ error: 'invalid' });
    await expect(answer(fillIt(43), d, slot)).resolves.toMatchObject({ error: 'not-found' });
    await expect(answer(fillIt(42), d, slot)).resolves.toMatchObject({ error: 'no-field' });
    // A page that cannot be filled takes the place of the one shown before.
    await answer(show(), deps(app(true, IDENTITIES), tabsAt('http://shop.example/').port), slot);
    await expect(answer(fillIt(), d, slot)).resolves.toMatchObject({ error: 'invalid' });
    expect(tabs.orders).toHaveLength(probes);
  });

  it('never fills an identity from the shortcut', async () => {
    const tabs = signUp();
    await expect(
      answer(req({ type: 'command-fill', tabId: 3 } as never), deps(app(true, [ANA]), tabs.port)),
    ).resolves.toMatchObject({ result: 'popup' });
    expect(tabs.orders).toEqual([]);
  });

  it('forgets the page shown at a lock, and when the popup closes', async () => {
    const listeners = new Set<() => void>();
    const a = Object.assign(app(true, IDENTITIES), {
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    });
    const { status } = a;
    const tabs = signUp();
    const rt = runtime();
    serveHost(rt.r, deps(a, tabs.port));
    const call = async (message: object) => {
      const { respond } = rt.send({ v: 1, id: 7, ...message }, POPUP);
      await vi.waitFor(() => {
        expect(respond).toHaveBeenCalled();
      });
      return respond.mock.calls[0]?.[0] as unknown;
    };
    const fillAna = () => call({ type: 'fill', tabId: 3, itemId: hexOf(40) });
    const close = rt.connect(POPUP);
    await call({ type: 'matches', tabId: 3 });
    await expect(fillAna()).resolves.toMatchObject({ ok: true });
    close();
    await expect(fillAna()).resolves.toMatchObject({ error: 'invalid' });
    await call({ type: 'matches', tabId: 3 });
    for (const next of [{ kind: 'locked' }, status]) {
      a.status = next;
      for (const l of listeners) l();
    }
    await expect(fillAna()).resolves.toMatchObject({ error: 'invalid' });
  });
});
