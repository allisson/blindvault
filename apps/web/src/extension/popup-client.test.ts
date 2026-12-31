import { describe, expect, it, vi } from 'vitest';

import {
  type PopupRuntime,
  askCard,
  copy,
  copyWritten,
  fill,
  fillShortcut,
  holdCards,
  matches,
  newItem,
  onLocked,
  pendingOffer,
  openHost,
  saveConfirm,
  saveRead,
  saveRefuse,
  saveReveal,
  search,
  shortcutKeys,
  status,
} from './popup-client';

type Listener = Parameters<PopupRuntime['onMessage']['addListener']>[0];

/** A runtime whose session host answers with `reply(request)`. */
function runtime(reply: (request: Record<string, unknown>) => unknown) {
  let listener: Listener | undefined;
  const sent = vi.fn((m: Record<string, unknown>) => Promise.resolve(reply(m)));
  const r: PopupRuntime = {
    id: 'abc',
    getURL: (path) => `chrome-extension://abc/${path}`,
    sendMessage: sent,
    connect: () => ({ disconnect: () => undefined }),
    onMessage: {
      addListener: (l) => {
        listener = l;
      },
    },
  };
  return {
    r,
    sent,
    hear: (message: unknown, url: string) => listener?.(message, { id: 'abc', url }),
  };
}

const ok = (m: Record<string, unknown>, rest: object) => ({ v: 1, id: m.id, ok: true, ...rest });

describe('the popup’s messages (extension.md §4, D286)', () => {
  it('reads the vault’s state, and no answer as locked', async () => {
    const LOCKED = { state: 'locked', readOnly: false };
    await expect(
      status(runtime((m) => ok(m, { state: 'unlocked', readOnly: false })).r),
    ).resolves.toEqual({ state: 'unlocked', readOnly: false });
    await expect(status(runtime((m) => ok(m, { state: 'locked' })).r)).resolves.toEqual(LOCKED);
    const none = runtime(() => undefined);
    none.sent.mockRejectedValue(new Error('Receiving end does not exist.'));
    await expect(status(none.r)).resolves.toEqual(LOCKED);
  });

  it('reads a read-only vault, and a missing or malformed read-only as read-only (D345)', async () => {
    for (const readOnly of [true, undefined, 'no', 0]) {
      await expect(
        status(runtime((m) => ok(m, { state: 'unlocked', readOnly })).r),
      ).resolves.toEqual({ state: 'unlocked', readOnly: true });
    }
  });

  it('ignores an answer to another request', async () => {
    const { r } = runtime((m) => ({ v: 1, id: (m.id as number) + 1, ok: true, state: 'unlocked' }));
    await expect(status(r)).resolves.toEqual({ state: 'locked', readOnly: false });
  });

  it('sends a search and reads the items', async () => {
    const items = [
      { itemId: 'a'.repeat(32), title: 'Mail', username: 'ana', fields: ['password'] },
    ];
    const { r, sent } = runtime((m) => ok(m, { items }));
    await expect(search(r, 'mail')).resolves.toEqual(items);
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'search',
      query: 'mail',
    });
  });

  it('reads a favorite, and refuses a mark that is not one (D361)', async () => {
    const item = { itemId: 'a'.repeat(32), title: 'Mail', fields: ['password'] };
    const answers = (favorite: unknown) =>
      runtime((m) => ok(m, { items: [{ ...item, favorite }] }));
    await expect(search(answers(true).r, '')).resolves.toEqual([{ ...item, favorite: true }]);
    await expect(search(answers('yes').r, '')).resolves.toBeUndefined();
  });

  it('refuses a malformed item list', async () => {
    const bad = [{ itemId: 'a', title: 'Mail', fields: ['notes'] }];
    await expect(search(runtime((m) => ok(m, { items: bad })).r, '')).resolves.toBeUndefined();
  });

  it('reads a copy and a refusal', async () => {
    const { r } = runtime((m) => ok(m, { value: 'hunter2', clearSeconds: 30 }));
    await expect(copy(r, 'a'.repeat(32), 'password')).resolves.toEqual({
      value: 'hunter2',
      clearSeconds: 30,
    });
    const refused = runtime((m) => ({ v: 1, id: m.id, ok: false, error: 'locked' }));
    await expect(copy(refused.r, 'a'.repeat(32), 'password')).resolves.toBe('locked');
  });

  it('tells the session host the copy is written, carrying nothing (EX-05, D333)', async () => {
    const { r, sent } = runtime((m) => ok(m, {}));
    await copyWritten(r);
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'copy-written',
    });
  });

  it('asks the matching items of a tab, and reads why none can match', async () => {
    const items = [
      { itemId: 'a'.repeat(32), title: 'Mail', fields: ['password'], url: 'mail.example.com' },
    ];
    const { r, sent } = runtime((m) => ok(m, { site: 'mail.example.com', items }));
    await expect(matches(r, 12)).resolves.toEqual({
      site: 'mail.example.com',
      items,
    });
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'matches',
      tabId: 12,
    });
    const page = runtime((m) => ({ v: 1, id: m.id, ok: false, error: 'page' }));
    await expect(matches(page.r, 12)).resolves.toBe('page');
  });

  it('refuses a match with no URL', async () => {
    const bad = [{ itemId: 'a'.repeat(32), title: 'Mail', fields: ['password'] }];
    const answered = runtime((m) => ok(m, { site: 'mail.example.com', items: bad }));
    await expect(matches(answered.r, 1)).resolves.toBeUndefined();
  });

  it.each([undefined, 7, null])('refuses matches with the site %j', async (site) => {
    await expect(matches(runtime((m) => ok(m, { site, items: [] })).r, 1)).resolves.toBeUndefined();
  });

  it('asks a fill, and reads its refusal', async () => {
    const { r, sent } = runtime((m) => ok(m, {}));
    await expect(fill(r, 12, 'a'.repeat(32))).resolves.toBe(true);
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'fill',
      tabId: 12,
      itemId: 'a'.repeat(32),
    });
    for (const error of ['no-target', 'moved', 'no-match']) {
      const refused = runtime((m) => ({ v: 1, id: m.id, ok: false, error }));
      await expect(fill(refused.r, 12, 'a'.repeat(32))).resolves.toBe(error);
    }
    const unknown = runtime((m) => ({ v: 1, id: m.id, ok: false, error: 'other' }));
    await expect(fill(unknown.r, 12, 'a'.repeat(32))).resolves.toBeUndefined();
  });

  it('reads the cards of a page that declares fields for them, and refuses a malformed one (D371)', async () => {
    const card = {
      itemId: 'c'.repeat(32),
      title: 'Visa',
      card: true,
      last4: '4242',
      fields: ['number'],
    };
    const answers = (cards: unknown) =>
      runtime((m) => ok(m, { site: 'shop.example', items: [], cards })).r;
    await expect(matches(answers([card]), 1)).resolves.toEqual({
      site: 'shop.example',
      items: [],
      cards: [card],
    });
    for (const bad of ['x', [{ ...card, last4: '4242424242424242' }], [{ ...card, card: 1 }]]) {
      await expect(matches(answers(bad), 1)).resolves.toBeUndefined();
    }
  });

  it('reads the identities of a page, and the fields a fill left, refusing malformed ones (D371)', async () => {
    const identity = {
      itemId: 'e'.repeat(32),
      title: 'Personal',
      identity: true,
      fields: ['email', 'address'],
    };
    const answers = (identities: unknown) =>
      runtime((m) => ok(m, { site: 'shop.example', items: [], identities })).r;
    await expect(matches(answers([identity]), 1)).resolves.toEqual({
      site: 'shop.example',
      items: [],
      identities: [identity],
    });
    for (const bad of ['x', [{ ...identity, identity: 1 }], [{ ...identity, fields: ['cpf'] }]]) {
      await expect(matches(answers(bad), 1)).resolves.toBeUndefined();
    }
    const left = runtime((m) => ok(m, { left: ['address'] }));
    await expect(fill(left.r, 1, 'e'.repeat(32))).resolves.toEqual(['address']);
  });

  it('asks a card’s confirmation, then fills with its token, naming what did not fit (D371)', async () => {
    const token = 'd'.repeat(32);
    const asked = runtime((m) => ok(m, { site: 'shop.example', last4: '4242', token }));
    await expect(askCard(asked.r, 12, 'c'.repeat(32))).resolves.toEqual({
      site: 'shop.example',
      last4: '4242',
      token,
    });
    const none = runtime((m) => ok(m, { site: 'shop.example', token }));
    await expect(askCard(none.r, 12, 'c'.repeat(32))).resolves.toEqual({
      site: 'shop.example',
      token,
    });
    for (const bad of [{ token }, { site: 'a' }, { site: 'a', token, last4: '42424' }]) {
      await expect(askCard(runtime((m) => ok(m, bad)).r, 1, 'c'.repeat(32))).resolves.toBe(
        undefined,
      );
    }
    const { r, sent } = runtime((m) => ok(m, { left: ['expiry'] }));
    await expect(fill(r, 12, 'c'.repeat(32), token)).resolves.toEqual(['expiry']);
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'fill',
      tabId: 12,
      itemId: 'c'.repeat(32),
      token,
    });
    const odd = runtime((m) => ok(m, { left: ['pin'] }));
    await expect(fill(odd.r, 12, 'c'.repeat(32), token)).resolves.toBeUndefined();
  });

  it('holds a connection while it is open, so the session host sees it close (D371)', () => {
    const disconnect = vi.fn();
    const connect = vi.fn(() => ({ disconnect }));
    const release = holdCards({ ...runtime(() => undefined).r, connect });
    expect(connect).toHaveBeenCalledTimes(1);
    release();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('asks a new item for a tab, carrying the tab only, and reads its refusal (D345)', async () => {
    const { r, sent } = runtime((m) => ok(m, {}));
    await expect(newItem(r, 12)).resolves.toBe(true);
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'new-item',
      tabId: 12,
    });
    for (const error of ['locked', 'read-only']) {
      const refused = runtime((m) => ({ v: 1, id: m.id, ok: false, error }));
      await expect(newItem(refused.r, 12)).resolves.toBe(error);
    }
    const none = runtime(() => undefined);
    none.sent.mockRejectedValue(new Error('Receiving end does not exist.'));
    await expect(newItem(none.r, 12)).resolves.toBeUndefined();
  });

  it('asks the service worker to open the session host', async () => {
    const { r, sent } = runtime((m) => ok(m, {}));
    await openHost(r);
    expect(sent).toHaveBeenCalledWith({
      v: 1,
      id: expect.any(Number) as unknown,
      type: 'open-host',
    });
  });

  it('closes on the session host’s lock, and on no one else’s', () => {
    const { r, hear } = runtime(() => undefined);
    const closed = vi.fn();
    onLocked(r, closed);
    hear({ v: 1, type: 'locked', id: 0 }, 'https://example.com/');
    hear({ v: 1, type: 'locked', id: 0 }, 'chrome-extension://abc/background.js');
    hear({ v: 1, type: 'locked', id: 0, x: 1 }, 'chrome-extension://abc/index.html');
    expect(closed).not.toHaveBeenCalled();
    hear({ v: 1, type: 'locked', id: 0 }, 'chrome-extension://abc/index.html');
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('the fill shortcut the popup shows (§6.2)', () => {
  it('reads the keys the browser holds for the fill command, none when cleared', async () => {
    const getAll = vi.fn(() =>
      Promise.resolve([
        { name: '_execute_action', shortcut: 'Ctrl+Shift+Y' },
        { name: 'fill', shortcut: 'Ctrl+Shift+L' },
      ]),
    );
    vi.stubGlobal('chrome', { commands: { getAll } });
    await expect(fillShortcut()).resolves.toBe('Ctrl+Shift+L');
    getAll.mockResolvedValueOnce([{ name: 'fill', shortcut: '' }]);
    await expect(fillShortcut()).resolves.toBeUndefined();
    getAll.mockRejectedValueOnce(new Error('no commands'));
    await expect(fillShortcut()).resolves.toBeUndefined();
    vi.stubGlobal('chrome', undefined);
    await expect(fillShortcut()).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('splits Windows and Linux keys by their +, and macOS symbols one by one', () => {
    expect(shortcutKeys('Ctrl+Shift+L')).toEqual(['Ctrl', 'Shift', 'L']);
    expect(shortcutKeys('⇧⌘L')).toEqual(['⇧', '⌘', 'L']);
  });
});

describe('saving a login (extension.md §6.5, D372)', () => {
  const token = 'c'.repeat(32);
  const itemId = 'a'.repeat(32);
  const offer = {
    site: 'site.test',
    token,
    userName: 'ana',
    items: [{ itemId, title: 'Site', username: 'ana' }],
    suggested: itemId,
  };

  it('reads an offer, and refuses one malformed or suggesting an item it does not list', async () => {
    const { r, sent } = runtime((m) => ok(m, offer));
    await expect(saveRead(r, 3)).resolves.toEqual(offer);
    expect(sent.mock.calls[0]?.[0]).toMatchObject({ type: 'save-read', tabId: 3 });
    for (const bad of [
      { site: 1 },
      { token: undefined },
      { userName: undefined },
      { items: [{ itemId }] },
      { suggested: 'b'.repeat(32) },
      { suggested: undefined },
    ]) {
      await expect(saveRead(runtime((m) => ok(m, { ...offer, ...bad })).r, 3)).resolves.toBe(
        undefined,
      );
    }
  });

  it('reads the automatic offer of the tab, and none from a malformed or missing answer', async () => {
    const { r, sent } = runtime((m) => ok(m, { offer, opened: true }));
    await expect(pendingOffer(r, 3)).resolves.toEqual({ offer, opened: true });
    expect(sent.mock.calls[0]?.[0]).toMatchObject({ type: 'save-offer', tabId: 3 });
    const none = { offer: undefined, opened: false };
    for (const a of [
      { opened: false },
      { offer: null, opened: 1 },
      { offer: { ...offer, site: 1 } },
    ]) {
      await expect(pendingOffer(runtime((m) => ok(m, a)).r, 3)).resolves.toEqual(none);
    }
    const locked = runtime((m) => ({ v: 1, id: m.id, ok: false, error: 'locked' }));
    await expect(pendingOffer(locked.r, 3)).resolves.toEqual(none);
  });

  it('refuses a site for good, telling when the list is full', async () => {
    const { r, sent } = runtime((m) => ok(m, {}));
    await expect(saveRefuse(r, token, true)).resolves.toBe(true);
    expect(sent.mock.calls[0]?.[0]).toMatchObject({ type: 'save-refuse', token, never: true });
    const full = runtime((m) => ({ v: 1, id: m.id, ok: false, error: 'full' }));
    await expect(saveRefuse(full.r, token, true)).resolves.toBe('full');
  });

  it.each(['no-login', 'unclear', 'saved', 'page', 'read-only'])('reads %s', async (error) => {
    const { r } = runtime((m) => ({ v: 1, id: m.id, ok: false, error }));
    await expect(saveRead(r, 3)).resolves.toBe(error);
  });

  it('reveals, saves and refuses by the token, sending no password', async () => {
    const reveal = runtime((m) => ok(m, { password: 'x' }));
    await expect(saveReveal(reveal.r, token)).resolves.toBe('x');
    await expect(saveReveal(runtime((m) => ok(m, {})).r, token)).resolves.toBe(undefined);
    const { r, sent } = runtime((m) => ok(m, {}));
    await expect(saveConfirm(r, token, 'ana', itemId)).resolves.toBe(true);
    await expect(saveConfirm(r, token, 'ana')).resolves.toBe(true);
    await saveRefuse(r, token);
    expect(sent.mock.calls.map(([m]) => m)).toEqual([
      {
        v: 1,
        id: expect.any(Number) as number,
        type: 'save-confirm',
        token,
        userName: 'ana',
        itemId,
      },
      { v: 1, id: expect.any(Number) as number, type: 'save-confirm', token, userName: 'ana' },
      { v: 1, id: expect.any(Number) as number, type: 'save-refuse', token, never: false },
    ]);
  });

  it('tells a page with a typed password from one without', async () => {
    const page = { site: 'site.test', items: [] };
    await expect(matches(runtime((m) => ok(m, { ...page, savable: true })).r, 3)).resolves.toEqual({
      ...page,
      savable: true,
    });
    await expect(matches(runtime((m) => ok(m, page)).r, 3)).resolves.toEqual(page);
    await expect(matches(runtime((m) => ok(m, { ...page, savable: 1 })).r, 3)).resolves.toBe(
      undefined,
    );
  });
});
