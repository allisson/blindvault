import { describe, expect, it, vi } from 'vitest';

import {
  FORWARD_TRIES,
  clearClipboard,
  command,
  deliverAnswer,
  findHost,
  markTab,
  cancelPasskey,
  forwardPasskey,
  forwardSave,
  openHost,
  pageFocused,
  parseRequest,
  start,
  updateAvailable,
} from './background.js';

const BASE = 'chrome-extension://abc/';

function api(contexts: { documentUrl?: string; tabId: number; windowId: number }[]) {
  const listeners: Record<string, (...args: unknown[]) => unknown> = {};
  const on = (name: string) => ({
    addListener: (listener: (...args: never[]) => unknown) => {
      listeners[name] = listener as (...args: unknown[]) => unknown;
    },
  });
  return {
    listeners,
    runtime: {
      id: 'abc',
      getURL: (path: string) => BASE + path,
      getContexts: vi.fn(() => Promise.resolve(contexts)),
      reload: vi.fn(),
      sendMessage: vi.fn(() => Promise.resolve()),
      onUpdateAvailable: on('update'),
      onMessage: on('message'),
    },
    action: {
      openPopup: vi.fn(() => Promise.resolve()),
      setBadgeText: vi.fn(() => Promise.resolve()),
    },
    commands: { onCommand: on('command') },
    tabs: {
      create: vi.fn(() => Promise.resolve()),
      update: vi.fn(() => Promise.resolve()),
      get: vi.fn((tabId: number) => Promise.resolve({ active: tabId === 9, windowId: 1 })),
      sendMessage: vi.fn(() => Promise.resolve()),
    },
    windows: {
      update: vi.fn(() => Promise.resolve()),
      get: vi.fn((windowId: number) => Promise.resolve({ focused: windowId === 1 })),
    },
  };
}

const HOST = { documentUrl: `${BASE}index.html`, tabId: 7, windowId: 3 };
const OTHER = { documentUrl: `${BASE}popup.html`, tabId: 8, windowId: 3 };

describe('the service worker (extension.md §1, §8.1)', () => {
  it('finds the session host among the extension’s tabs', async () => {
    await expect(findHost(api([OTHER, HOST]))).resolves.toEqual(HOST);
    await expect(findHost(api([OTHER, { tabId: 9, windowId: 1 }]))).resolves.toBeUndefined();
  });

  it('opens the session host in a pinned tab when none exists', async () => {
    const a = api([OTHER]);
    await openHost(a);
    expect(a.tabs.create).toHaveBeenCalledWith({ url: `${BASE}index.html`, pinned: true });
  });

  it('focuses the session host when one exists', async () => {
    const a = api([HOST]);
    await openHost(a);
    expect(a.tabs.create).not.toHaveBeenCalled();
    expect(a.tabs.update).toHaveBeenCalledWith(7, { active: true });
    expect(a.windows.update).toHaveBeenCalledWith(3, { focused: true });
  });

  it('applies an update at once with no session host', async () => {
    const a = api([OTHER]);
    await updateAvailable(a);
    expect(a.runtime.reload).toHaveBeenCalledTimes(1);
  });

  it('leaves an update to the session host while one exists', async () => {
    const a = api([HOST]);
    await updateAvailable(a);
    expect(a.runtime.reload).not.toHaveBeenCalled();
  });

  it('listens to updates', async () => {
    const a = api([]);
    start(a);
    a.listeners.update?.();
    await vi.waitFor(() => {
      expect(a.runtime.reload).toHaveBeenCalledTimes(1);
    });
  });
});

describe('the fill command (extension.md §6.2, D286)', () => {
  it('locks on the session host’s own tab, where the browser took the app’s shortcut', async () => {
    const a = api([HOST]);
    await command(a, { id: 7 });
    expect(a.runtime.sendMessage).toHaveBeenCalledWith({ v: 1, type: 'lock', id: 0 });
    expect(a.action.openPopup).not.toHaveBeenCalled();
  });

  it('hands any other tab to the session host, which fills when one item matches', async () => {
    const a = api([HOST]);
    a.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: true, result: 'filled' } as never);
    await command(a, { id: 9 });
    expect(a.runtime.sendMessage).toHaveBeenCalledWith({
      v: 1,
      type: 'command-fill',
      id: 0,
      tabId: 9,
    });
    expect(a.action.openPopup).not.toHaveBeenCalled();
  });

  it.each([
    ['the session host asks for it', { v: 1, id: 0, ok: true, result: 'popup' }],
    ['the answer is a refusal', { v: 1, id: 0, ok: false, error: 'invalid' }],
    ['the answer is not the session host’s', { v: 2, id: 0, ok: true, result: 'filled' }],
    ['there is no answer', undefined],
  ])('opens the popup when %s', async (_name, answer) => {
    const a = api([HOST]);
    a.runtime.sendMessage.mockResolvedValue(answer as never);
    await command(a, { id: 9 });
    expect(a.action.openPopup).toHaveBeenCalledTimes(1);
  });

  it('opens the popup when the session host cannot be reached', async () => {
    const a = api([HOST]);
    a.runtime.sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    await command(a, { id: 9 });
    expect(a.action.openPopup).toHaveBeenCalledTimes(1);
  });

  it('opens the popup with no session host', async () => {
    const a = api([]);
    start(a);
    a.listeners.command?.('fill', { id: 9 });
    a.listeners.command?.('other', { id: 9 });
    await vi.waitFor(() => {
      expect(a.action.openPopup).toHaveBeenCalledTimes(1);
    });
  });
});

const POPUP = { id: 'abc', url: `${BASE}popup.html` };
const HOST_SENDER = { id: 'abc', url: `${BASE}index.html` };

describe('the service worker’s messages (extension.md §4)', () => {
  const a = api([]);
  const open = { v: 1, type: 'open-host', id: 4 };
  const clear = { v: 1, type: 'clipboard-clear', id: 5 };

  it('takes open-host from the popup and the confirmation window, clipboard-clear from the session host', () => {
    expect(parseRequest(open, POPUP, a)).toEqual({ type: 'open-host' });
    expect(parseRequest(open, { id: 'abc', url: `${BASE}confirm.html#00` }, a)).toEqual({
      type: 'open-host',
    });
    expect(parseRequest(clear, HOST_SENDER, a)).toEqual({ type: 'clipboard-clear' });
  });

  it.each([
    ['another page of the extension', HOST_SENDER, open],
    ['the popup asking a clear', POPUP, clear],
    ['a web page', { id: 'abc', url: 'https://example.com/popup.html' }, open],
    ['another extension', { id: 'xyz', url: 'chrome-extension://xyz/popup.html' }, open],
    ['no URL', { id: 'abc' }, open],
  ])('refuses %s', (_name, sender, message) => {
    expect(parseRequest(message, sender, a)).toBeNull();
  });

  it.each([
    ['an unknown version', { ...open, v: 2 }],
    ['an unknown type', { v: 1, type: 'fill-all', id: 1 }],
    ['an unknown key', { ...open, url: 'https://example.com' }],
    ['a missing ID', { v: 1, type: 'open-host' }],
    ['a negative ID', { ...open, id: -1 }],
    ['an array', [open]],
    ['a string', 'open-host'],
  ])('refuses %s', (_name, message) => {
    expect(parseRequest(message, POPUP, a)).toBeNull();
  });

  it('leaves the others’ messages to them', () => {
    expect(parseRequest({ v: 1, type: 'status', id: 1 }, POPUP, a)).toBeUndefined();
    expect(parseRequest({ v: 1, type: 'search', id: 1, query: 'x' }, POPUP, a)).toBeUndefined();
    expect(parseRequest({ v: 1, type: 'locked', id: 1 }, HOST_SENDER, a)).toBeUndefined();
    expect(parseRequest({ v: 1, type: 'matches', id: 1, tabId: 2 }, POPUP, a)).toBeUndefined();
    // D345: answered by the session host, never refused here first.
    expect(parseRequest({ v: 1, type: 'new-item', id: 1, tabId: 2 }, POPUP, a)).toBeUndefined();
    for (const type of ['save-read', 'save-reveal', 'save-confirm', 'save-refuse', 'save-offer']) {
      expect(parseRequest({ v: 1, type, id: 1 }, POPUP, a)).toBeUndefined();
    }
    // D371: answered by the session host, never refused here first.
    expect(
      parseRequest({ v: 1, type: 'card-ask', id: 1, tabId: 2, itemId: 'a' }, POPUP, a),
    ).toBeUndefined();
    // D333: answered by the session host, never refused here first.
    expect(parseRequest({ v: 1, type: 'copy-written', id: 1 }, POPUP, a)).toBeUndefined();
    expect(
      parseRequest({ v: 1, type: 'fill', id: 1, tabId: 2, itemId: 'a' }, POPUP, a),
    ).toBeUndefined();
  });

  it('answers open-host by opening the session host', async () => {
    const b = api([]);
    start(b);
    const respond = vi.fn();
    expect(b.listeners.message?.(open, POPUP, respond)).toBe(true);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 4, ok: true });
    });
    expect(b.tabs.create).toHaveBeenCalledWith({ url: `${BASE}index.html`, pinned: true });
  });

  it('refuses a message from a web page with an error answer, and acts on nothing', () => {
    const b = api([]);
    start(b);
    const respond = vi.fn();
    expect(b.listeners.message?.(open, { id: 'abc', url: 'https://example.com/' }, respond)).toBe(
      false,
    );
    expect(respond).toHaveBeenCalledWith({ v: 1, id: 4, ok: false, error: 'invalid' });
    expect(b.tabs.create).not.toHaveBeenCalled();
  });

  it('stays silent on a message another page answers', () => {
    const b = api([]);
    start(b);
    const respond = vi.fn();
    expect(b.listeners.message?.({ v: 1, type: 'status', id: 1 }, POPUP, respond)).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });
});

describe('the clipboard’s clear (extension.md §6.3)', () => {
  it('uses an offscreen document on Chrome, closing any left open', async () => {
    const a = api([]);
    const offscreen = {
      hasDocument: vi.fn(() => Promise.resolve(true)),
      createDocument: vi.fn(() => Promise.resolve()),
      closeDocument: vi.fn(() => Promise.resolve()),
    };
    await clearClipboard({ ...a, offscreen }, undefined);
    expect(offscreen.createDocument).toHaveBeenCalledWith({
      url: 'offscreen.html',
      reasons: ['CLIPBOARD'],
      justification: 'Clears the clipboard after a copy.',
    });
    expect(offscreen.closeDocument).toHaveBeenCalledTimes(2);
  });

  it('writes the empty string itself on Firefox', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    await clearClipboard(api([]), { writeText });
    expect(writeText).toHaveBeenCalledWith('');
  });

  it('answers a clear from the session host', async () => {
    const a = api([]);
    const writeText = vi.fn(() => Promise.resolve());
    start(a, { writeText });
    const respond = vi.fn();
    a.listeners.message?.({ v: 1, type: 'clipboard-clear', id: 5 }, HOST_SENDER, respond);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 5, ok: true });
    });
    expect(writeText).toHaveBeenCalledWith('');
  });
});

const REQUEST = '0123456789abcdef0123456789abcdef';
const OPTIONS = { challenge: 'AAAAAAAAAAAAAAAAAAAAAA' };
/** A content script's sender: the browser's origin, frame and tab. */
const FRAME = {
  id: 'abc',
  url: 'https://ads.example/frame',
  origin: 'https://ads.example',
  frameId: 4,
  // The active tab of the focused window, as a page calling WebAuthn is (EX-01).
  tab: { id: 9, url: 'https://site.example/login', active: true, windowId: 1 },
};
const GET = { v: 1, type: 'passkey-get', id: 3, request: REQUEST, options: OPTIONS };
const FORWARDED = {
  type: 'passkey-get',
  request: REQUEST,
  options: OPTIONS,
  tabId: 9,
  frameId: 4,
  origin: 'https://ads.example',
  topOrigin: 'https://site.example',
};

describe('passkey requests (extension.md §7.2, §7.7, D289)', () => {
  const a = api([]);

  it('takes the origin, frame and top origin from the browser, never from the message', () => {
    expect(parseRequest(GET, FRAME, a)).toEqual(FORWARDED);
    expect(parseRequest({ ...GET, type: 'passkey-create' }, FRAME, a)).toEqual({
      ...FORWARDED,
      type: 'passkey-create',
    });
  });

  it('refuses a sender without sender.origin, whose URL may name a sandboxed frame (P-05)', () => {
    expect(parseRequest(GET, { ...FRAME, origin: undefined }, a)).toBeNull();
  });

  it('takes passkey-cancel from a content script, for its own tab and frame (P-03)', () => {
    const CANCEL = { v: 1, type: 'passkey-cancel', id: 4, request: REQUEST };
    expect(parseRequest(CANCEL, FRAME, a)).toEqual({
      type: 'passkey-cancel',
      request: REQUEST,
      tabId: 9,
      frameId: 4,
    });
    expect(parseRequest({ ...CANCEL, tabId: 1 }, FRAME, a)).toBeNull();
    expect(parseRequest(CANCEL, { ...FRAME, tab: undefined }, a)).toBeNull();
    expect(parseRequest({ ...CANCEL, request: 'ABC' }, FRAME, a)).toBeNull();
  });

  it('hands a cancel to the session host, and creates none for it (P-03)', async () => {
    const cancel = {
      type: 'passkey-cancel' as const,
      request: REQUEST,
      tabId: 9,
      frameId: 4,
    };
    const none = api([]);
    await cancelPasskey(none, cancel);
    expect(none.runtime.sendMessage).not.toHaveBeenCalled();
    expect(none.tabs.create).not.toHaveBeenCalled();
    const held = api([HOST]);
    await cancelPasskey(held, cancel);
    expect(held.runtime.sendMessage).toHaveBeenCalledWith({ v: 1, id: 0, ...cancel });
  });

  it.each([
    ['a forged origin', { ...GET, origin: 'https://bank.example' }, FRAME],
    ['a forged tab', { ...GET, tabId: 1 }, FRAME],
    ['a sender with no tab', GET, { ...FRAME, tab: undefined }],
    ['a tab with no URL', GET, { ...FRAME, tab: { id: 9 } }],
    ['no frame', GET, { ...FRAME, frameId: undefined }],
    ['another extension', GET, { ...FRAME, id: 'xyz' }],
    ['a request ID not drawn as 32 hexadecimal digits', { ...GET, request: 'ABC' }, FRAME],
    ['options that are not an object', { ...GET, options: [] }, FRAME],
    ['a missing ID', { v: 1, type: 'passkey-get', request: REQUEST, options: OPTIONS }, FRAME],
  ])('refuses %s', (_name, message, sender) => {
    expect(parseRequest(message, sender, a)).toBeNull();
  });

  const ANSWER = {
    v: 1,
    type: 'passkey-answer',
    id: 2,
    tabId: 9,
    frameId: 4,
    request: REQUEST,
    result: { kind: 'browser' },
  };

  it('takes passkey-answer from the session host only', () => {
    expect(parseRequest(ANSWER, HOST_SENDER, a)).toEqual({
      type: 'passkey-answer',
      tabId: 9,
      frameId: 4,
      request: REQUEST,
      result: { kind: 'browser' },
    });
    expect(parseRequest(ANSWER, POPUP, a)).toBeNull();
    expect(parseRequest(ANSWER, FRAME, a)).toBeNull();
    expect(parseRequest({ ...ANSWER, result: 'browser' }, HOST_SENDER, a)).toBeNull();
    expect(parseRequest({ ...ANSWER, frameId: -1 }, HOST_SENDER, a)).toBeNull();
  });

  it('leaves the confirmation window’s messages to the session host', () => {
    const confirm = { id: 'abc', url: `${BASE}confirm.html` };
    expect(
      parseRequest({ v: 1, type: 'confirm-details', id: 1, token: REQUEST }, confirm, a),
    ).toBeUndefined();
  });

  it('forwards a request to the session host, which accepts it', async () => {
    const b = api([HOST]);
    b.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: true } as never);
    await expect(forwardPasskey(b, FORWARDED as never)).resolves.toBe(true);
    expect(b.runtime.sendMessage).toHaveBeenCalledWith({ v: 1, id: 0, ...FORWARDED });
    expect(b.tabs.create).not.toHaveBeenCalled();
  });

  it('reports a refusal, so the call goes to the browser', async () => {
    const b = api([HOST]);
    b.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: false, error: 'invalid' } as never);
    await expect(forwardPasskey(b, FORWARDED as never)).resolves.toBe(false);
  });

  it('creates a session host, pinned and in the background, and forwards once it listens', async () => {
    const b = api([]);
    b.runtime.sendMessage
      .mockRejectedValueOnce(new Error('Receiving end does not exist.'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue({ v: 1, id: 0, ok: true } as never);
    const wait = vi.fn(() => Promise.resolve());
    await expect(forwardPasskey(b, FORWARDED as never, wait)).resolves.toBe(true);
    expect(b.tabs.create).toHaveBeenCalledWith({
      url: `${BASE}index.html`,
      pinned: true,
      active: false,
    });
    expect(b.runtime.sendMessage).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  const CANCEL = { type: 'passkey-cancel' as const, request: REQUEST, tabId: 9, frameId: 4 };

  it.each([
    ['the active tab of a focused window', { active: true, windowId: 1 }, true],
    ['a tab in the background', { active: false, windowId: 1 }, false],
    ['the active tab of a window without the focus', { active: true, windowId: 2 }, false],
    ['a tab with no window', { active: true }, false],
  ])('takes the focus of %s from the browser (EX-01, D333)', async (_name, tab, focused) => {
    await expect(
      pageFocused(api([]), { ...FRAME, tab: { id: 9, url: FRAME.tab.url, ...tab } }),
    ).resolves.toBe(focused);
  });

  it('hands a request of a page without the focus to the browser, forwarding nothing (EX-01, D333)', async () => {
    const b = api([HOST]);
    start(b);
    const respond = vi.fn();
    const background = { ...FRAME, tab: { ...FRAME.tab, active: false, windowId: 1 } };
    expect(b.listeners.message?.(GET, background, respond)).toBe(true);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
    });
    expect(b.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps a cancel that comes while the session host loads, and forwards no more (EX-03)', async () => {
    const contexts: (typeof HOST)[] = [];
    const b = api(contexts);
    b.runtime.sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    const wait = vi.fn(async () => {
      // The page aborts once the session host's tab exists, before it listens.
      contexts.push(HOST);
      await cancelPasskey(b, CANCEL);
    });
    await expect(forwardPasskey(b, FORWARDED as never, wait)).resolves.toBe(false);
    expect(b.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(b.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining(CANCEL));
  });

  it('ends a request the session host took while the page aborted it (EX-03)', async () => {
    const b = api([HOST]);
    b.runtime.sendMessage.mockImplementationOnce((async () => {
      await cancelPasskey(b, CANCEL);
      return { v: 1, id: 0, ok: true };
    }) as never);
    await expect(forwardPasskey(b, FORWARDED as never)).resolves.toBe(true);
    expect(b.runtime.sendMessage).toHaveBeenLastCalledWith({ v: 1, id: 0, ...CANCEL });
    // The forward over, a cancel goes straight to the session host again.
    await cancelPasskey(b, CANCEL);
    expect(b.runtime.sendMessage).toHaveBeenCalledTimes(3);
  });

  const PAGE_CANCEL = { v: 1, type: 'passkey-cancel', id: 5, request: REQUEST };
  const forwardedTo = (b: ReturnType<typeof api>) =>
    b.runtime.sendMessage.mock.calls.filter(
      (call: unknown[]) => (call[0] as { type?: unknown }).type === 'passkey-get',
    );

  it('keeps a cancel that comes while the focus is read, and forwards nothing (XP-01)', async () => {
    const b = api([HOST]);
    b.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: true } as never);
    start(b);
    const asked = vi.fn();
    const cancelled = vi.fn();
    // The page aborts at once, as a React StrictMode cleanup does.
    expect(b.listeners.message?.(GET, FRAME, asked)).toBe(true);
    expect(b.listeners.message?.(PAGE_CANCEL, FRAME, cancelled)).toBe(true);
    await vi.waitFor(() => {
      expect(asked).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
      expect(cancelled).toHaveBeenCalledWith({ v: 1, id: 5, ok: true });
    });
    expect(forwardedTo(b)).toEqual([]);
    expect(b.tabs.create).not.toHaveBeenCalled();
    // The entry is gone: a later request with the same tab, frame and ID is forwarded.
    const again = vi.fn();
    b.listeners.message?.(GET, FRAME, again);
    await vi.waitFor(() => {
      expect(again).toHaveBeenCalledWith({ v: 1, id: 3, ok: true });
    });
    expect(forwardedTo(b)).toHaveLength(1);
  });

  it('keeps a cancel that comes while the session host is looked up, and creates none (XP-01)', async () => {
    const b = api([HOST]);
    let found: (contexts: (typeof HOST)[]) => void = () => undefined;
    b.runtime.getContexts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          found = resolve;
        }),
    );
    b.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: true } as never);
    const forward = forwardPasskey(b, FORWARDED as never);
    await cancelPasskey(b, CANCEL);
    found([]);
    await expect(forward).resolves.toBe(false);
    expect(b.runtime.sendMessage).not.toHaveBeenCalled();
    expect(b.tabs.create).not.toHaveBeenCalled();
    // The forward over, a cancel goes straight to the session host again.
    await cancelPasskey(b, CANCEL);
    expect(b.runtime.sendMessage).toHaveBeenCalledWith({ v: 1, id: 0, ...CANCEL });
  });

  it('forgets a request of a page without the focus, so a later cancel goes to the session host (XP-01)', async () => {
    const b = api([HOST]);
    start(b);
    const respond = vi.fn();
    const background = { ...FRAME, tab: { ...FRAME.tab, active: true, windowId: 2 } };
    b.listeners.message?.(GET, background, respond);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
    });
    await cancelPasskey(b, CANCEL);
    expect(b.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ v: 1, id: 0, ...CANCEL });
  });

  it('gives up when no session host ever listens', async () => {
    const b = api([]);
    b.runtime.sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    await expect(forwardPasskey(b, FORWARDED as never, () => Promise.resolve())).resolves.toBe(
      false,
    );
    expect(b.runtime.sendMessage).toHaveBeenCalledTimes(FORWARD_TRIES);
  });

  it('hands the answer to the frame that asked', async () => {
    const b = api([]);
    await deliverAnswer(b, {
      type: 'passkey-answer',
      tabId: 9,
      frameId: 4,
      request: REQUEST,
      result: { kind: 'browser' },
    });
    expect(b.tabs.sendMessage).toHaveBeenCalledWith(
      9,
      { v: 1, type: 'passkey-answer', id: 0, request: REQUEST, result: { kind: 'browser' } },
      { frameId: 4 },
    );
  });

  it('answers the content script once the session host accepted, and refuses a forged message', async () => {
    const b = api([HOST]);
    b.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: true } as never);
    start(b);
    const respond = vi.fn();
    expect(b.listeners.message?.(GET, FRAME, respond)).toBe(true);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledWith({ v: 1, id: 3, ok: true });
    });
    const forged = vi.fn();
    expect(b.listeners.message?.({ ...GET, origin: 'https://bank.example' }, FRAME, forged)).toBe(
      false,
    );
    expect(forged).toHaveBeenCalledWith({ v: 1, id: 3, ok: false, error: 'invalid' });
  });
});

describe('the automatic save offer (extension.md §6.5, D372, D373)', () => {
  const ARM = { v: 1, type: 'save-arm', id: 3 };
  const SENT = {
    v: 1,
    type: 'save-sent',
    id: 3,
    userName: 'ana',
    password: 'Tulip-Orbit-5528',
    changed: true,
  };
  const PLACE = {
    tabId: 9,
    frameId: 4,
    origin: 'https://ads.example',
    topOrigin: 'https://site.example',
  };
  const MARK = { v: 1, type: 'save-mark', id: 6, tabId: 9, on: true, open: true };

  /** The answer the listener gives to `message` from `sender`. */
  async function answered(a: ReturnType<typeof api>, message: object, sender: object) {
    start(a);
    const respond = vi.fn();
    a.listeners.message?.(message, sender, respond);
    await vi.waitFor(() => {
      expect(respond).toHaveBeenCalledTimes(1);
    });
    return respond.mock.calls[0]?.[0] as unknown;
  }

  it('takes the origin, frame and top origin from the browser, never from the message', () => {
    const a = api([]);
    expect(parseRequest(ARM, FRAME, a)).toEqual({ type: 'save-arm', ...PLACE });
    expect(parseRequest(SENT, FRAME, a)).toEqual({
      type: 'save-sent',
      ...PLACE,
      userName: 'ana',
      password: 'Tulip-Orbit-5528',
      changed: true,
    });
    for (const forged of [{ origin: 'https://site.example' }, { tabId: 1 }, { password: 'x' }]) {
      expect(parseRequest({ ...ARM, ...forged }, FRAME, a)).toBeNull();
    }
    expect(parseRequest({ ...SENT, origin: 'https://site.example' }, FRAME, a)).toBeNull();
    expect(parseRequest({ ...SENT, password: 1 }, FRAME, a)).toBeNull();
    expect(parseRequest({ ...SENT, changed: 'x' }, FRAME, a)).toBeNull();
    for (const sender of [
      { ...FRAME, tab: undefined },
      { ...FRAME, origin: undefined },
      { ...FRAME, id: 'xyz' },
    ]) {
      expect(parseRequest(ARM, sender, a)).toBeNull();
      expect(parseRequest(SENT, sender, a)).toBeNull();
    }
  });

  it('arms a frame only on the session host’s yes, and creates no session host', async () => {
    const yes = api([HOST]);
    yes.runtime.sendMessage.mockResolvedValue({ v: 1, id: 0, ok: true, armed: true } as never);
    await expect(answered(yes, ARM, FRAME)).resolves.toEqual({ v: 1, id: 3, ok: true });
    expect(yes.runtime.sendMessage).toHaveBeenCalledWith({
      v: 1,
      id: 0,
      type: 'save-arm',
      ...PLACE,
    });
    for (const answer of [
      { v: 1, id: 0, ok: true, armed: false },
      { v: 1, id: 0, ok: false },
      undefined,
    ]) {
      const no = api([HOST]);
      no.runtime.sendMessage.mockResolvedValue(answer as never);
      await expect(answered(no, ARM, FRAME)).resolves.toMatchObject({ ok: false });
    }
    const none = api([OTHER]);
    await expect(answered(none, ARM, FRAME)).resolves.toMatchObject({ ok: false });
    expect(none.runtime.sendMessage).not.toHaveBeenCalled();
    expect(none.tabs.create).not.toHaveBeenCalled();
  });

  it('answers a sent login the same whatever becomes of it', async () => {
    const taken = api([HOST]);
    const failed = api([HOST]);
    failed.runtime.sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
    for (const a of [taken, failed, api([])]) {
      await expect(answered(a, SENT, FRAME)).resolves.toEqual({ v: 1, id: 3, ok: true });
    }
    await expect(forwardSave(taken, { type: 'save-arm', ...PLACE })).resolves.toBe(false);
  });

  it('takes save-mark from the session host only', () => {
    const a = api([]);
    expect(parseRequest(MARK, HOST_SENDER, a)).toEqual({
      type: 'save-mark',
      tabId: 9,
      on: true,
      open: true,
    });
    for (const sender of [POPUP, FRAME]) expect(parseRequest(MARK, sender, a)).toBeNull();
    expect(parseRequest({ ...MARK, open: 1 }, HOST_SENDER, a)).toBeNull();
    expect(parseRequest({ ...MARK, tabId: -1 }, HOST_SENDER, a)).toBeNull();
  });

  it('marks the tab and opens the popup over it once', async () => {
    const a = api([HOST]);
    await expect(answered(a, MARK, HOST_SENDER)).resolves.toEqual({
      v: 1,
      id: 6,
      ok: true,
      opened: true,
    });
    expect(a.action.setBadgeText).toHaveBeenCalledWith({ tabId: 9, text: '+' });
    expect(a.action.openPopup).toHaveBeenCalledTimes(1);
    await markTab(a, { type: 'save-mark', tabId: 9, on: false, open: false });
    expect(a.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 9, text: '' });
    expect(a.action.openPopup).toHaveBeenCalledTimes(1);
  });

  it('leaves the mark alone when the popup cannot open over that tab', async () => {
    const mark = { type: 'save-mark' as const, tabId: 9, on: true, open: true };
    const away = api([HOST]);
    await expect(markTab(away, { ...mark, tabId: 8 })).resolves.toBe(false);
    expect(away.action.openPopup).not.toHaveBeenCalled();
    const refused = api([HOST]);
    refused.action.openPopup.mockRejectedValue(
      new Error('Could not find an active browser window.'),
    );
    await expect(markTab(refused, mark)).resolves.toBe(false);
    expect(refused.action.setBadgeText).toHaveBeenCalledWith({ tabId: 9, text: '+' });
    const gone = api([HOST]);
    gone.action.setBadgeText.mockRejectedValue(new Error('No tab with id: 9.'));
    await expect(markTab(gone, mark)).resolves.toBe(false);
  });
});
