import { type Field, type ItemView, type VaultSession } from '@blindvault/vault';
import { describe, expect, it, vi } from 'vitest';

import { type FrameResult, type TabsPort } from './fill';
import { type HostApp, type HostRuntime, type PopupSlot, answer, serveHost } from './host';
import { type InPageOrder } from './inject';
import { type Request, type SaveOffer, USER_NAME_MAX } from './rpc';
import { PASSWORD_MAX, readLogin } from './save';

const SITE = 'https://mail.example.com';
const OTHER = 'https://ads.example';
const TYPED = 'Tulip-Orbit-5528';

const id = (n: number) => Uint8Array.from({ length: 16 }, (_, i) => (i === 15 ? n : 0));
const hexOf = (n: number) => `${'0'.repeat(30)}${n.toString(16).padStart(2, '0')}`;

function login(
  n: number,
  title: string,
  username: string | undefined,
  password: string | undefined,
  extra: Partial<ItemView> = {},
  url = SITE,
): ItemView {
  const fields: Field[] = [
    ...(username === undefined
      ? []
      : [{ type: 'text' as const, role: 'username', value: username }]),
    ...(password === undefined
      ? []
      : [{ type: 'secret' as const, role: 'password', value: password }]),
    { type: 'url', role: 'url', value: url },
  ];
  return {
    id: id(n),
    hlc: {} as never,
    inTrash: false,
    item: { templateId: 'login', templateVersion: 1, title, fields, tags: ['work'], notes: 'n' },
    ...extra,
  };
}

const probe = (origin: string, typed = true, focusedPassword = false) => ({
  origin,
  password: true,
  focusedPassword,
  code: false,
  focusedCode: false,
  focusedText: false,
  card: false,
  focusedCard: false,
  identity: false,
  focusedIdentity: false,
  typed,
  asks: true,
  holds: typed,
});

/** A tab at `url` whose fields a read answers with `read`. */
function tabsAt(
  url: string | undefined,
  read: unknown = { userName: 'ana', password: TYPED, changed: false },
  frames?: readonly FrameResult<unknown>[],
) {
  const runs: { frames: 'all' | readonly number[]; order: InPageOrder }[] = [];
  const port: TabsPort = {
    url: () => Promise.resolve(url),
    run: (_tabId, at, order) => {
      runs.push({ frames: at, order });
      if (order.kind !== 'probe') return Promise.resolve([{ frameId: 0, result: read }]);
      const origin = url === undefined ? '' : new URL(url).origin;
      return Promise.resolve(frames ?? [{ frameId: 0, result: probe(origin) }]);
    },
  };
  return { port, runs };
}

function setup(items: readonly ItemView[] = [], read?: unknown, writable = true) {
  const createItem = vi.fn<(input: unknown) => Promise<Uint8Array>>(() => Promise.resolve(id(99)));
  const updateItem = vi.fn<(id: Uint8Array, input: unknown) => Promise<boolean>>(() =>
    Promise.resolve(true),
  );
  const session = {
    items: () => items,
    writable,
    preferences: { clipboardClearSeconds: 45 },
    createItem,
    updateItem,
  } as unknown as VaultSession;
  const listeners: (() => void)[] = [];
  const app = {
    status: { kind: 'unlocked', session } as HostApp['status'],
    lock: vi.fn(),
    subscribe: (l: () => void) => {
      listeners.push(l);
      return () => undefined;
    },
  };
  const tabs = tabsAt(`${SITE}/login?next=1`, read);
  const deps = {
    app,
    activity: vi.fn(),
    copied: vi.fn(),
    cleared: vi.fn(),
    now: () => 0,
    tabs: tabs.port,
    newItem: vi.fn(),
    written: vi.fn(),
  };
  const slot: PopupSlot = {};
  const ask = (r: object) => answer({ v: 1, id: 7, ...r } as Request, deps, slot);
  const offer = async () => (await ask({ type: 'save-read', tabId: 3 })) as unknown as SaveOffer;
  const lock = () => {
    app.status = { kind: 'locked' };
    for (const l of listeners) l();
  };
  return { ask, offer, createItem, updateItem, app, deps, slot, tabs, lock };
}

const refused = (error: string) => ({ v: 1, id: 7, ok: false, error });

describe('readLogin (extension.md §6.5, D372)', () => {
  it('reads one frame, of the tab’s origin, never one of another origin', async () => {
    const tabs = tabsAt(SITE, undefined, [
      { frameId: 0, result: probe(SITE, false) },
      { frameId: 4, result: probe(OTHER, true, true) },
      { frameId: 5, result: probe(SITE) },
    ]);
    await readLogin(tabs.port, 3, SITE);
    expect(tabs.runs.at(-1)).toEqual({ frames: [5], order: { kind: 'read', origin: SITE } });
  });

  it('reads nothing when only a frame of another origin holds a password', async () => {
    const tabs = tabsAt(SITE, undefined, [
      { frameId: 0, result: probe(SITE, false) },
      { frameId: 4, result: probe(OTHER, true, true) },
    ]);
    await expect(readLogin(tabs.port, 3, SITE)).resolves.toBe('no-login');
    expect(tabs.runs).toHaveLength(1);
  });

  it.each([
    ['moved', 'moved'],
    ['unclear', 'unclear'],
    ['none', 'no-login'],
    [null, 'no-login'],
    [{ userName: 'ana' }, 'no-login'],
    [{ userName: 1, password: 'x', changed: false }, 'no-login'],
    [{ userName: 'ana', password: 'x' }, 'no-login'],
    [{ userName: 'ana', password: '', changed: false }, 'no-login'],
    [{ userName: 'ana', password: 'x'.repeat(PASSWORD_MAX + 1), changed: false }, 'no-login'],
  ])('takes %j as %s', async (read, expected) => {
    await expect(readLogin(tabsAt(SITE, read).port, 3, SITE)).resolves.toBe(expected);
  });

  it('trims the user name, and drops one past its limit', async () => {
    const read = (userName: string) =>
      readLogin(tabsAt(SITE, { userName, password: ' x ', changed: true }).port, 3, SITE);
    await expect(read(' ana ')).resolves.toEqual({
      userName: 'ana',
      password: ' x ',
      changed: true,
    });
    await expect(read('a'.repeat(USER_NAME_MAX + 1))).resolves.toEqual({
      userName: '',
      password: ' x ',
      changed: true,
    });
  });

  it('answers no-login when the browser refuses the script', async () => {
    const port: TabsPort = {
      url: () => Promise.resolve(SITE),
      run: () => Promise.reject(new Error('Cannot access contents of the page')),
    };
    await expect(readLogin(port, 3, SITE)).resolves.toBe('no-login');
  });
});

describe('save-read (extension.md §6.5, D372)', () => {
  it('offers a new login, never with the password in the answer', async () => {
    const { ask, createItem } = setup();
    const a = await ask({ type: 'save-read', tabId: 3 });
    expect(a).toEqual({
      v: 1,
      id: 7,
      ok: true,
      site: 'mail.example.com',
      token: expect.stringMatching(/^[0-9a-f]{32}$/) as unknown,
      userName: 'ana',
      items: [],
      suggested: 'new',
    });
    expect(JSON.stringify(a)).not.toContain(TYPED);
    expect(createItem).not.toHaveBeenCalled();
  });

  it('suggests the login with the same user name, trimmed, and another password', async () => {
    const { offer } = setup([login(1, 'Mail', ' ana ', 'old'), login(2, 'Mail B', 'bia', 'b')]);
    const o = await offer();
    expect(o.suggested).toBe(hexOf(1));
    expect(o.items).toEqual([
      { itemId: hexOf(1), title: 'Mail', username: ' ana ' },
      { itemId: hexOf(2), title: 'Mail B', username: 'bia' },
    ]);
  });

  it('suggests a new login when only other user names match', async () => {
    expect((await setup([login(2, 'Mail B', 'bia', 'b')]).offer()).suggested).toBe('new');
  });

  it('offers nothing for a login the vault already has, a read-only one included', async () => {
    const same = login(1, 'Mail', 'ana', TYPED);
    await expect(setup([same]).offer()).resolves.toEqual(refused('saved'));
    await expect(setup([{ ...same, readOnly: 'future-clock' }]).offer()).resolves.toEqual(
      refused('saved'),
    );
  });

  it('with no user name, suggests the only matching login, or leaves the choice to the user', async () => {
    const read = { userName: '', password: TYPED, changed: false };
    expect((await setup([login(1, 'Mail', 'ana', 'old')], read).offer()).suggested).toBe(hexOf(1));
    await expect(setup([login(1, 'Mail', 'ana', TYPED)], read).offer()).resolves.toEqual(
      refused('saved'),
    );
    const two = [login(1, 'Mail', 'ana', 'old'), login(2, 'Mail B', 'bia', 'b')];
    expect((await setup(two, read).offer()).suggested).toBe('choose');
    expect((await setup([], read).offer()).suggested).toBe('new');
  });

  it('never lists a login that is trashed, read-only or of another site', async () => {
    const { offer } = setup([
      login(1, 'Trashed', 'ana', 'a', { inTrash: true }),
      login(2, 'Read-only', 'ana', 'a', { readOnly: 'future-clock' }),
      login(3, 'Elsewhere', 'ana', 'a', {}, 'https://other.example'),
    ]);
    expect(await offer()).toMatchObject({ items: [], suggested: 'new' });
  });

  it('reads no field on a locked or read-only vault, nor on a page that cannot match', async () => {
    const locked = setup();
    locked.lock();
    await expect(locked.offer()).resolves.toEqual(refused('locked'));
    expect(locked.tabs.runs).toEqual([]);
    const readOnly = setup([], undefined, false);
    await expect(readOnly.offer()).resolves.toEqual(refused('read-only'));
    expect(readOnly.tabs.runs).toEqual([]);
    for (const url of ['http://mail.example.com/', 'file:///a.html', undefined]) {
      const s = setup();
      const tabs = tabsAt(url);
      Object.assign(s.deps, { tabs: tabs.port });
      await expect(s.offer()).resolves.toEqual(refused('page'));
      expect(tabs.runs).toEqual([]);
    }
  });

  it('holds nothing when the vault locks while the page is read', async () => {
    const s = setup();
    const tabs = s.deps.tabs;
    s.deps.tabs = {
      url: (tabId) => tabs.url(tabId),
      run: (tabId, frames, order) => {
        if (order.kind === 'read') s.lock();
        return tabs.run(tabId, frames, order);
      },
    };
    await expect(s.offer()).resolves.toEqual(refused('locked'));
    expect(s.slot.offer).toBeUndefined();
  });
});

describe('matches, for "Save this login" (extension.md §6.5, D372)', () => {
  it('tells only whether the page holds a typed password, on a writable vault', async () => {
    const a = await setup().ask({ type: 'matches', tabId: 3 });
    expect(a).toMatchObject({ ok: true, savable: true });
    expect(JSON.stringify(a)).not.toContain(TYPED);
    expect(await setup([], undefined, false).ask({ type: 'matches', tabId: 3 })).not.toHaveProperty(
      'savable',
    );
    const ad = setup();
    ad.deps.tabs = tabsAt(SITE, undefined, [
      { frameId: 0, result: probe(SITE, false) },
      { frameId: 4, result: probe(OTHER) },
    ]).port;
    expect(await ad.ask({ type: 'matches', tabId: 3 })).not.toHaveProperty('savable');
  });
});

describe('save-reveal, save-confirm and save-refuse (extension.md §6.5, D372)', () => {
  it('reveals the password for its token alone', async () => {
    const { ask, offer } = setup();
    const { token } = await offer();
    await expect(ask({ type: 'save-reveal', token: 'f'.repeat(32) })).resolves.toEqual(
      refused('not-found'),
    );
    await expect(ask({ type: 'save-reveal', token })).resolves.toEqual({
      v: 1,
      id: 7,
      ok: true,
      password: TYPED,
    });
  });

  it('saves a new login once, with the user name confirmed, the page’s host and its origin', async () => {
    const { ask, offer, createItem, updateItem } = setup();
    const { token } = await offer();
    const confirm = { type: 'save-confirm', token, userName: ' ana.lima ' };
    await expect(ask(confirm)).resolves.toEqual({ v: 1, id: 7, ok: true });
    expect(createItem.mock.calls).toEqual([
      [
        {
          templateId: 'login',
          templateVersion: 1,
          title: 'mail.example.com',
          fields: [
            { type: 'text', role: 'username', value: 'ana.lima' },
            { type: 'secret', role: 'password', value: TYPED },
            { type: 'url', role: 'url', value: SITE },
          ],
          tags: [],
        },
      ],
    ]);
    await expect(ask(confirm)).resolves.toEqual(refused('not-found'));
    expect(createItem).toHaveBeenCalledTimes(1);
    expect(updateItem).not.toHaveBeenCalled();
  });

  it('saves a new login with no user name as one without the field', async () => {
    const { ask, offer, createItem } = setup([], { userName: '', password: TYPED, changed: false });
    const { token } = await offer();
    await ask({ type: 'save-confirm', token, userName: ' ' });
    expect(createItem.mock.calls[0]?.[0]).toMatchObject({
      fields: [{ role: 'password' }, { role: 'url' }],
    });
  });

  it('updates the password only, whatever user name comes with it', async () => {
    const item = login(1, 'Mail', 'ana', 'old');
    const { ask, offer, createItem, updateItem } = setup([item]);
    const { token } = await offer();
    await expect(
      ask({ type: 'save-confirm', token, userName: 'eve', itemId: hexOf(1) }),
    ).resolves.toMatchObject({ ok: true });
    expect(updateItem.mock.calls).toEqual([[item.id, login(1, 'Mail', 'ana', TYPED).item]]);
    expect(createItem).not.toHaveBeenCalled();
  });

  it('gives a password to a login that has none', async () => {
    const { ask, offer, updateItem } = setup([login(1, 'Mail', 'ana', undefined)]);
    const { token } = await offer();
    await ask({ type: 'save-confirm', token, userName: 'ana', itemId: hexOf(1) });
    expect(updateItem.mock.calls[0]?.[1]).toMatchObject({
      fields: [
        { role: 'username', value: 'ana' },
        { role: 'url' },
        { type: 'secret', role: 'password', value: TYPED },
      ],
    });
  });

  it('refuses an item it did not list, writing nothing', async () => {
    const { ask, offer, createItem, updateItem } = setup([
      login(1, 'Trashed', 'ana', 'a', { inTrash: true }),
      login(2, 'Read-only', 'ana', 'a', { readOnly: 'future-clock' }),
      login(3, 'Elsewhere', 'ana', 'a', {}, 'https://other.example'),
    ]);
    const { token } = await offer();
    for (const n of [1, 2, 3, 4]) {
      await expect(
        ask({ type: 'save-confirm', token, userName: 'ana', itemId: hexOf(n) }),
      ).resolves.toEqual(refused('not-found'));
    }
    expect(createItem).not.toHaveBeenCalled();
    expect(updateItem).not.toHaveBeenCalled();
  });

  it('writes nothing after a refusal, on another token, or once another offer replaced it', async () => {
    const { ask, offer, createItem } = setup();
    const first = await offer();
    const second = await offer();
    const confirm = (token: string) => ask({ type: 'save-confirm', token, userName: 'ana' });
    await expect(confirm(first.token)).resolves.toEqual(refused('not-found'));
    // A refusal of the replaced offer leaves the current one.
    await ask({ type: 'save-refuse', token: first.token, never: false });
    await expect(ask({ type: 'save-reveal', token: second.token })).resolves.toMatchObject({
      ok: true,
    });
    await expect(
      ask({ type: 'save-refuse', token: second.token, never: false }),
    ).resolves.toMatchObject({ ok: true });
    await expect(confirm(second.token)).resolves.toEqual(refused('not-found'));
    expect(createItem).not.toHaveBeenCalled();
  });

  it('writes nothing on a vault that became read-only', async () => {
    const s = setup();
    const { token } = await s.offer();
    Object.assign(s.app.status.session as object, { writable: false });
    await expect(s.ask({ type: 'save-confirm', token, userName: 'ana' })).resolves.toEqual(
      refused('read-only'),
    );
    expect(s.createItem).not.toHaveBeenCalled();
  });
});

describe('an offer’s end and its senders (extension.md §4, §6.5, D372)', () => {
  const POPUP = 'chrome-extension://abc/popup.html';

  function served() {
    const s = setup();
    let hear: Parameters<HostRuntime['onMessage']['addListener']>[0] | undefined;
    let connect: Parameters<HostRuntime['onConnect']['addListener']>[0] | undefined;
    serveHost(
      {
        id: 'abc',
        getURL: (path) => `chrome-extension://abc/${path}`,
        onMessage: { addListener: (l) => (hear = l) },
        onConnect: { addListener: (l) => (connect = l) },
        sendMessage: () => Promise.resolve(),
      },
      s.deps,
    );
    const send = (message: object, url = POPUP) =>
      new Promise<unknown>((resolve) => {
        const kept = hear?.({ v: 1, id: 7, ...message }, { id: 'abc', url }, resolve);
        if (kept !== true) setTimeout(resolve, 0, 'ignored');
      });
    const open = () => {
      let closed: (() => void) | undefined;
      connect?.({
        sender: { id: 'abc', url: POPUP },
        onDisconnect: { addListener: (l) => (closed = l) },
      });
      return () => closed?.();
    };
    return { ...s, send, open };
  }

  it('drops the offer when the popup closes, one still being read included', async () => {
    const s = served();
    let close = s.open();
    const { token } = (await s.send({ type: 'save-read', tabId: 3 })) as SaveOffer;
    close();
    await expect(s.send({ type: 'save-reveal', token })).resolves.toEqual(refused('not-found'));

    close = s.open();
    const reading = s.send({ type: 'save-read', tabId: 3 });
    close();
    const late = (await reading) as SaveOffer;
    expect(late).toEqual(refused('not-found'));
    await expect(
      s.send({ type: 'save-confirm', token: 'f'.repeat(32), userName: 'ana' }),
    ).resolves.toEqual(refused('not-found'));
    expect(s.createItem).not.toHaveBeenCalled();
  });

  it('drops the offer at a lock, for the next unlock too', async () => {
    const s = served();
    s.open();
    const unlocked = s.app.status;
    const { token } = (await s.send({ type: 'save-read', tabId: 3 })) as SaveOffer;
    s.lock();
    await expect(s.send({ type: 'save-confirm', token, userName: 'ana' })).resolves.toEqual(
      refused('locked'),
    );
    s.app.status = unlocked;
    await expect(s.send({ type: 'save-confirm', token, userName: 'ana' })).resolves.toEqual(
      refused('not-found'),
    );
    expect(s.createItem).not.toHaveBeenCalled();
  });

  it('takes the messages from the popup only, and counts only the save as activity', async () => {
    const s = served();
    s.open();
    const { token } = (await s.send({ type: 'save-read', tabId: 3 })) as SaveOffer;
    const messages = [
      { type: 'save-read', tabId: 3 },
      { type: 'save-reveal', token },
      { type: 'save-confirm', token, userName: 'ana' },
      { type: 'save-refuse', token, never: false },
    ];
    for (const m of messages) {
      for (const page of ['background.js', 'confirm.html']) {
        await expect(s.send(m, `chrome-extension://abc/${page}`)).resolves.toEqual(
          refused('invalid'),
        );
      }
      await expect(s.send(m, `${SITE}/login`)).resolves.toBe('ignored');
    }
    await s.send({ type: 'save-reveal', token });
    expect(s.deps.activity).not.toHaveBeenCalled();
    expect(s.deps.written).not.toHaveBeenCalled();
    expect(s.createItem).not.toHaveBeenCalled();
    await expect(s.send({ type: 'save-confirm', token, userName: 'ana' })).resolves.toMatchObject({
      ok: true,
    });
    expect(s.deps.activity).toHaveBeenCalledTimes(1);
    expect(s.deps.written).toHaveBeenCalledTimes(1);
  });
});
