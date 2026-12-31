import { type ItemView, type VaultSession } from '@blindvault/vault';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type HostApp, type HostRuntime, serveHost } from './host';
import { type SaveOffer } from './rpc';
import { AutomaticOffer, LEAVE_MS, LOOK_MS, OFFER_MS } from './save-offer';

const SITE = 'https://mail.example.com';
const TYPED = 'Tulip-Orbit-5528';
const LOGIN = { userName: 'ana', password: TYPED, changed: false };
const FRAME = { tabId: 3, frameId: 0, origin: SITE, topOrigin: SITE };
const POPUP = 'chrome-extension://abc/popup.html';
const WORKER = 'chrome-extension://abc/background.js';

function login(username: string, password: string): ItemView {
  return {
    id: new Uint8Array(16),
    hlc: {} as never,
    inTrash: false,
    item: {
      templateId: 'login',
      templateVersion: 1,
      title: 'Mail',
      fields: [
        { type: 'text', role: 'username', value: username },
        { type: 'secret', role: 'password', value: password },
        { type: 'url', role: 'url', value: SITE },
      ],
      tags: [],
    },
  };
}

function setup() {
  const page = {
    url: `${SITE}/login` as string | undefined,
    asks: true,
    /** Its password fields still hold what was typed. */
    holds: true,
    loading: false,
    gone: false,
    /** Whether the browser lets the popup open. */
    opens: true,
  };
  const vault = {
    items: [] as ItemView[],
    writable: true,
    saveRefused: [] as string[],
    enabled: true,
  };
  const createItem = vi.fn<(input: unknown) => Promise<Uint8Array>>(() =>
    Promise.resolve(new Uint8Array(16)),
  );
  const setSaveRefused = vi.fn<(origin: string, refused: boolean) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const session = {
    items: () => vault.items,
    get writable() {
      return vault.writable;
    },
    get saveRefused() {
      return vault.saveRefused;
    },
    createItem,
    setSaveRefused,
  } as unknown as VaultSession;
  const subscribers: (() => void)[] = [];
  const app = {
    status: { kind: 'unlocked', session } as HostApp['status'],
    lock: vi.fn(),
    subscribe: (l: () => void) => {
      subscribers.push(l);
      return () => undefined;
    },
  };
  const setStatus = (status: HostApp['status']) => {
    app.status = status;
    for (const l of subscribers) l();
  };
  const mark = vi.fn((_tabId: number, _on: boolean, open: boolean) =>
    Promise.resolve(open && page.opens),
  );
  const run = vi.fn(() =>
    Promise.resolve([
      {
        frameId: 0,
        result: {
          origin: page.url === undefined ? '' : new URL(page.url).origin,
          password: page.asks,
          focusedPassword: false,
          code: false,
          focusedCode: false,
          focusedText: false,
          card: false,
          focusedCard: false,
          identity: false,
          focusedIdentity: false,
          typed: false,
          asks: page.asks,
          holds: page.asks && page.holds,
        },
      },
    ]),
  );
  const tabs = { url: () => Promise.resolve(page.url), run };
  const offers = new AutomaticOffer({
    session: () => app.status.session,
    enabled: () => Promise.resolve(vault.enabled),
    browser: {
      ...tabs,
      loading: () =>
        page.gone ? Promise.reject(new Error('No tab with id: 3.')) : Promise.resolve(page.loading),
      mark,
    },
    now: Date.now,
  });
  let hear: Parameters<HostRuntime['onMessage']['addListener']>[0] | undefined;
  let connect: Parameters<HostRuntime['onConnect']['addListener']>[0] | undefined;
  const activity = vi.fn();
  const written = vi.fn();
  serveHost(
    {
      id: 'abc',
      getURL: (path) => `chrome-extension://abc/${path}`,
      onMessage: { addListener: (l) => (hear = l) },
      onConnect: { addListener: (l) => (connect = l) },
      sendMessage: () => Promise.resolve(),
    },
    {
      app,
      activity,
      written,
      copied: vi.fn(),
      cleared: vi.fn(),
      newItem: vi.fn(),
      now: Date.now,
      tabs,
      offers,
    },
  );
  const send = (message: object, url = POPUP) =>
    new Promise<Record<string, unknown> | 'ignored'>((resolve) => {
      const kept = hear?.({ v: 1, id: 7, ...message }, { id: 'abc', url }, (a) => {
        resolve(a as unknown as Record<string, unknown>);
      });
      if (kept !== true)
        queueMicrotask(() => {
          resolve('ignored');
        });
    });
  const arm = async (frame: object = {}) =>
    (await send({ type: 'save-arm', ...FRAME, ...frame }, WORKER)) as { armed?: boolean };
  const sent = (typed: object = LOGIN, frame: object = {}) =>
    send({ type: 'save-sent', ...FRAME, ...frame, ...typed }, WORKER);
  const pending = async (tabId = 3) =>
    (await send({ type: 'save-offer', tabId })) as unknown as {
      offer?: SaveOffer;
      opened: boolean;
    };
  /** The page takes the login, and the offer shows. */
  const offered = async (typed: object = LOGIN) => {
    await sent(typed);
    page.asks = false;
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    return pending();
  };
  const openPopup = () => {
    let closed: (() => void) | undefined;
    connect?.({
      sender: { id: 'abc', url: POPUP },
      onDisconnect: { addListener: (l) => (closed = l) },
    });
    return () => closed?.();
  };
  const lock = () => {
    setStatus({ kind: 'locked' });
  };
  const unlock = () => {
    setStatus({ kind: 'unlocked', session });
  };
  return {
    page,
    vault,
    app,
    offers,
    mark,
    run,
    activity,
    written,
    createItem,
    setSaveRefused,
    send,
    arm,
    sent,
    pending,
    offered,
    openPopup,
    lock,
    unlock,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('save-arm and save-sent (extension.md §6.5, D372)', () => {
  const cases: [string, (s: ReturnType<typeof setup>) => object | undefined][] = [
    [
      'a locked vault',
      (s) => {
        s.lock();
        return undefined;
      },
    ],
    [
      'a read-only vault',
      (s) => {
        s.vault.writable = false;
        return undefined;
      },
    ],
    [
      'the offer off',
      (s) => {
        s.vault.enabled = false;
        return undefined;
      },
    ],
    [
      'a refused site',
      (s) => {
        s.vault.saveRefused = [SITE];
        return undefined;
      },
    ],
    ['a frame of another origin', () => ({ origin: 'https://ads.example' })],
    ['a frame of the site in another page', () => ({ topOrigin: 'https://evil.example' })],
    ['an http: page', () => ({ origin: 'http://a.example', topOrigin: 'http://a.example' })],
    ['an opaque origin', () => ({ origin: 'null', topOrigin: 'null' })],
  ];

  it.each(cases)('arms no frame, and holds no login, with %s', async (_name, change) => {
    const s = setup();
    await expect(s.arm()).resolves.toMatchObject({ ok: true, armed: true });
    const frame = change(s);
    await expect(s.arm(frame)).resolves.toMatchObject({ ok: true, armed: false });
    await expect(s.sent(LOGIN, frame)).resolves.toEqual({ v: 1, id: 7, ok: true });
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LEAVE_MS * 2);
    expect(s.run).not.toHaveBeenCalled();
    expect(s.mark).not.toHaveBeenCalled();
  });

  it('takes both from the service worker only', async () => {
    const s = setup();
    for (const message of [
      { type: 'save-arm', ...FRAME },
      { type: 'save-sent', ...FRAME, ...LOGIN },
    ]) {
      await expect(s.send(message, POPUP)).resolves.toMatchObject({ ok: false, error: 'invalid' });
      await expect(s.send(message, `${SITE}/login`)).resolves.toBe('ignored');
    }
    await expect(s.send({ type: 'save-offer', tabId: 3 }, WORKER)).resolves.toMatchObject({
      ok: false,
    });
  });

  it('holds nothing for a login already saved, an empty password or one too long', async () => {
    const s = setup();
    s.vault.items = [login('ana', TYPED)];
    await s.sent();
    await s.sent({ ...LOGIN, password: '' });
    await s.sent({ ...LOGIN, password: 'x'.repeat(4097) });
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LEAVE_MS * 2);
    expect(s.mark).not.toHaveBeenCalled();
  });
});

describe('the wait for the page (extension.md §6.5, D373)', () => {
  it('offers once the page stops asking for a password, with the mark and the popup', async () => {
    const s = setup();
    await s.sent();
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(s.mark).not.toHaveBeenCalled();
    await expect(s.pending()).resolves.toEqual({ v: 1, id: 7, ok: true, opened: false });
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(s.mark.mock.calls).toEqual([[3, true, true]]);
    const { offer, opened } = await s.pending();
    expect(opened).toBe(true);
    expect(offer).toMatchObject({ site: 'mail.example.com', userName: 'ana', suggested: 'new' });
    expect(JSON.stringify(offer)).not.toContain(TYPED);
    expect(s.createItem).not.toHaveBeenCalled();
  });

  it('drops the login when the page still asks for one at the end', async () => {
    const s = setup();
    await s.sent();
    await vi.advanceTimersByTimeAsync(LEAVE_MS + LOOK_MS);
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(s.mark).not.toHaveBeenCalled();
  });

  it('offers a changed password once its form comes back empty (D379)', async () => {
    const s = setup();
    await s.sent({ ...LOGIN, userName: '', changed: true });
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(s.mark).not.toHaveBeenCalled();
    s.page.holds = false;
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(s.mark.mock.calls).toEqual([[3, true, true]]);
    expect(s.createItem).not.toHaveBeenCalled();
  });

  it.each([
    ['a login or a sign-up, its form back and empty', false, false],
    ['a changed password still in its form', true, true],
  ])('drops %s (D379)', async (_name, changed, holds) => {
    const s = setup();
    await s.sent({ ...LOGIN, changed });
    s.page.holds = holds;
    await vi.advanceTimersByTimeAsync(LEAVE_MS + LOOK_MS);
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(s.mark).not.toHaveBeenCalled();
  });

  it('waits for a slow page, then looks at the one it led to', async () => {
    const s = setup();
    await s.sent();
    s.page.loading = true;
    await vi.advanceTimersByTimeAsync(LEAVE_MS * 4);
    expect(s.run).not.toHaveBeenCalled();
    s.page.loading = false;
    s.page.asks = false;
    s.page.url = 'https://app.example.com/home';
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(s.mark).toHaveBeenCalledWith(3, true, true);
    expect((await s.pending()).offer).toMatchObject({ site: 'mail.example.com' });
  });

  it('offers nothing on a page it cannot look at', async () => {
    const s = setup();
    await s.sent();
    s.page.asks = false;
    s.page.url = undefined;
    await vi.advanceTimersByTimeAsync(LEAVE_MS * 2);
    expect(s.mark).not.toHaveBeenCalled();
  });

  it('drops the login when its tab is gone', async () => {
    const s = setup();
    await s.sent();
    s.page.gone = true;
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    s.page.gone = false;
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(s.mark).not.toHaveBeenCalled();
  });
});

describe('the automatic offer in the popup (extension.md §6.5, D372, D373)', () => {
  it('reveals and saves by its token, once, and clears the mark', async () => {
    const s = setup();
    const { offer } = await s.offered();
    const token = offer?.token;
    await expect(s.send({ type: 'save-reveal', token })).resolves.toMatchObject({
      password: TYPED,
    });
    s.activity.mockClear();
    const confirm = { type: 'save-confirm', token, userName: 'ana' };
    await expect(s.send(confirm)).resolves.toMatchObject({ ok: true });
    expect(s.createItem).toHaveBeenCalledTimes(1);
    expect(s.activity).toHaveBeenCalledTimes(1);
    expect(s.written).toHaveBeenCalledTimes(1);
    expect(s.mark).toHaveBeenLastCalledWith(3, false, false);
    await expect(s.send(confirm)).resolves.toMatchObject({ error: 'not-found' });
    expect(s.createItem).toHaveBeenCalledTimes(1);
  });

  it('gives no token its password before the page took the login', async () => {
    const s = setup();
    await s.sent();
    expect(s.offers.held('0'.repeat(32))).toBeUndefined();
    await expect(s.pending()).resolves.not.toHaveProperty('offer');
  });

  it('shows on its tab only, and survives the popup closing', async () => {
    const s = setup();
    const close = s.openPopup();
    const { offer } = await s.offered();
    await expect(s.pending(4)).resolves.toMatchObject({ opened: false });
    await expect(s.pending(4)).resolves.not.toHaveProperty('offer');
    close();
    const again = await s.pending();
    // Told once: a popup the user opens does not close on typing.
    expect(again).toMatchObject({ opened: false, offer: { token: offer?.token } });
  });

  it('keeps the mark alone when the browser refuses to open the popup', async () => {
    const s = setup();
    s.page.opens = false;
    const { offer, opened } = await s.offered();
    expect(offer).toBeDefined();
    expect(opened).toBe(false);
    expect(s.mark).toHaveBeenCalledTimes(1);
  });

  it('shows the mark again after each page of the tab, never opening the popup again', async () => {
    const s = setup();
    s.offers.loaded(3);
    await s.offered();
    s.offers.loaded(4);
    s.offers.loaded(3);
    expect(s.mark.mock.calls).toEqual([
      [3, true, true],
      [3, true, false],
    ]);
  });

  it('counts no activity for a popup that opened by itself, until the user does something', async () => {
    const s = setup();
    await s.sent();
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    const opening = [
      { type: 'status' },
      { type: 'matches', tabId: 3 },
      { type: 'search', query: '' },
    ];
    const close = s.openPopup();
    const { offer } = await s.pending();
    for (const m of opening) await s.send(m);
    await s.send({ type: 'save-refuse', token: offer?.token, never: false });
    expect(s.activity).not.toHaveBeenCalled();
    await s.send({ type: 'search', query: 'mail' });
    expect(s.activity).toHaveBeenCalledTimes(1);
    close();
    for (const m of opening) await s.send(m);
    expect(s.activity).toHaveBeenCalledTimes(4);
  });

  it('offers nothing once the vault got the login another way', async () => {
    const s = setup();
    await s.offered();
    s.vault.items = [login('ana', TYPED)];
    await expect(s.pending()).resolves.not.toHaveProperty('offer');
    expect(s.mark).toHaveBeenLastCalledWith(3, false, false);
  });
});

describe('the end of an automatic offer (extension.md §6.5, D372)', () => {
  const dead = async (s: ReturnType<typeof setup>, token: string | undefined) => {
    await expect(s.send({ type: 'save-confirm', token, userName: 'ana' })).resolves.toMatchObject({
      ok: false,
      error: 'not-found',
    });
    await expect(s.send({ type: 'save-reveal', token })).resolves.toMatchObject({ ok: false });
    expect(s.createItem).not.toHaveBeenCalled();
  };

  it('ends at a lock, for the next unlock too, an awaited login included', async () => {
    const s = setup();
    const { offer } = await s.offered();
    s.lock();
    expect(s.mark).toHaveBeenLastCalledWith(3, false, false);
    s.unlock();
    await dead(s, offer?.token);
    s.mark.mockClear();
    s.page.asks = true;
    await s.sent();
    s.lock();
    s.unlock();
    s.page.asks = false;
    await vi.advanceTimersByTimeAsync(LEAVE_MS);
    expect(s.mark).not.toHaveBeenCalled();
  });

  it('ends five minutes after the send', async () => {
    const s = setup();
    const { offer } = await s.offered();
    await vi.advanceTimersByTimeAsync(OFFER_MS - LOOK_MS - 1);
    await expect(s.pending()).resolves.toHaveProperty('offer');
    await vi.advanceTimersByTimeAsync(1);
    expect(s.mark).toHaveBeenLastCalledWith(3, false, false);
    await dead(s, offer?.token);
  });

  it('ends when its tab closes, or when another login replaces it', async () => {
    const s = setup();
    const first = (await s.offered()).offer;
    s.offers.closed(4);
    expect(s.offers.held(first?.token ?? '')).toBeDefined();
    s.offers.closed(3);
    await dead(s, first?.token);
    const second = (await s.offered()).offer;
    await s.sent({ ...LOGIN, userName: 'bia', password: 'x' });
    await dead(s, second?.token);
  });

  it('ends when the same tab then sends a login the vault has, not another tab', async () => {
    const s = setup();
    s.vault.items = [login('bia', 'b')];
    const known = { userName: 'bia', password: 'b', changed: false };
    const { offer } = await s.offered();
    await s.sent(known, { tabId: 4 });
    expect(s.offers.held(offer?.token ?? '')).toBeDefined();
    await s.sent(known);
    await dead(s, offer?.token);
  });

  it('ends at "Not now", refusing no site', async () => {
    const s = setup();
    const { offer } = await s.offered();
    await s.send({ type: 'save-refuse', token: offer?.token, never: false });
    expect(s.setSaveRefused).not.toHaveBeenCalled();
    await dead(s, offer?.token);
  });

  it('refuses the site for good, with the origin it holds', async () => {
    const s = setup();
    const { offer } = await s.offered();
    const never = { type: 'save-refuse', token: offer?.token, never: true };
    s.activity.mockClear();
    await expect(s.send(never)).resolves.toEqual({ v: 1, id: 7, ok: true });
    expect(s.setSaveRefused.mock.calls).toEqual([[SITE, true]]);
    expect(s.written).toHaveBeenCalledTimes(1);
    expect(s.activity).not.toHaveBeenCalled();
    await expect(s.send(never)).resolves.toMatchObject({ error: 'not-found' });
    await dead(s, offer?.token);
  });

  it('says when the list of refused sites is full', async () => {
    const s = setup();
    s.setSaveRefused.mockRejectedValue(new RangeError('refused sites full'));
    const { offer } = await s.offered();
    await expect(
      s.send({ type: 'save-refuse', token: offer?.token, never: true }),
    ).resolves.toMatchObject({ ok: false, error: 'full' });
    expect(s.written).not.toHaveBeenCalled();
  });
});
