import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

// A classic script: it runs here against a window of its own, with a reader in place of `inPage`.
const SAVE = readFileSync(new URL('save.js', import.meta.url), 'utf8');

const LOGIN = { userName: 'ana', password: 'Tulip-Orbit-5528', changed: false };

interface Message {
  readonly type: string;
  readonly id: number;
}

function setup(arms = true) {
  vi.useFakeTimers();
  const listeners = new Map<string, (event: object) => void>();
  const win = {
    location: { origin: 'https://site.example' },
    navigator: { userActivation: { isActive: true } },
    addEventListener: (type: string, listener: (event: object) => void, capture: boolean) => {
      expect(capture).toBe(true);
      listeners.set(type, listener);
    },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
  };
  const answers = { arms };
  const sendMessage = vi.fn((m: Message) =>
    Promise.resolve({ v: 1, id: m.id, ok: m.type === 'save-sent' || answers.arms }),
  );
  const read = vi.fn<(order: object) => unknown>(() => LOGIN);
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the shipped script, run as the browser runs it.
  (new Function('window', 'inPage', SAVE) as (w: unknown, r: unknown) => void)(win, read);
  const form = {};
  const field = { localName: 'input', type: 'password', form };
  const button = { form, matches: () => true };
  const fire = (type: string, target: object, extra: object = {}) =>
    listeners.get(type)?.({ isTrusted: true, composedPath: () => [target, win], ...extra });
  const settle = () => vi.advanceTimersByTimeAsync(1);
  const focus = async () => {
    fire('focus', field);
    await settle();
  };
  const sent = () => sendMessage.mock.calls.map(([m]) => m).filter((m) => m.type === 'save-sent');
  return {
    listeners,
    win,
    answers,
    sendMessage,
    read,
    form,
    field,
    button,
    fire,
    settle,
    focus,
    sent,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the save script (extension.md §6.5, D372, D373)', () => {
  it('hears no input, change or paste: only the focus and a send', () => {
    expect([...setup().listeners.keys()].sort()).toEqual(['click', 'focus', 'keydown', 'submit']);
  });

  it('asks to be armed when a password field takes the focus, with no value and no URL', async () => {
    const s = setup();
    s.fire('focus', { localName: 'input', type: 'text' });
    s.fire('focus', s.win);
    expect(s.sendMessage).not.toHaveBeenCalled();
    await s.focus();
    expect(s.sendMessage.mock.calls).toEqual([[{ v: 1, id: 0, type: 'save-arm' }]]);
    expect(s.read).not.toHaveBeenCalled();
  });

  it.each([
    ['a submit', 'submit', 'form', {}],
    ['Enter in the password field', 'keydown', 'field', { key: 'Enter' }],
    ['a click on the form’s button', 'click', 'button', {}],
  ] as const)('reads once at %s, and hands the login over', async (_name, type, target, extra) => {
    const s = setup();
    await s.focus();
    s.fire(type, s[target], extra);
    // The browser's own submit follows the key or the click.
    s.fire('submit', s.form);
    await s.settle();
    expect(s.sent()).toEqual([
      { v: 1, id: expect.any(Number) as number, type: 'save-sent', ...LOGIN },
    ]);
    for (const [order] of s.read.mock.calls) {
      expect(order).toEqual({ kind: 'read', origin: 'https://site.example' });
    }
  });

  it('reads nothing when it is not armed', async () => {
    const s = setup(false);
    s.fire('submit', s.form);
    await s.focus();
    s.fire('submit', s.form);
    s.fire('keydown', s.field, { key: 'Enter' });
    s.fire('click', s.button);
    await s.settle();
    expect(s.read).not.toHaveBeenCalled();
    expect(s.sent()).toEqual([]);
  });

  it('reads nothing at a send the page makes, or with no activation of the user', async () => {
    const s = setup();
    await s.focus();
    for (const [type, target, extra] of [
      ['submit', s.form, {}],
      ['keydown', s.field, { key: 'Enter' }],
      ['click', s.button, {}],
    ] as const) {
      s.fire(type, target, { ...extra, isTrusted: false });
      s.win.navigator.userActivation.isActive = false;
      s.fire(type, target, extra);
      s.win.navigator.userActivation.isActive = true;
    }
    await s.settle();
    expect(s.read).not.toHaveBeenCalled();
  });

  it('reads nothing at another key, a key elsewhere, or a click on something else', async () => {
    const s = setup();
    await s.focus();
    s.fire('keydown', s.field, { key: 'a' });
    s.fire('keydown', { localName: 'textarea' }, { key: 'Enter' });
    s.fire('click', { matches: () => false });
    s.fire('click', { form: null, matches: () => true });
    await s.settle();
    expect(s.read).not.toHaveBeenCalled();
  });

  it('sends nothing at a click that only shows the password', async () => {
    const s = setup();
    await s.focus();
    s.fire('click', s.button);
    s.field.type = 'text';
    await s.settle();
    expect(s.sent()).toEqual([]);
    // Still armed for the send that follows.
    s.fire('submit', s.form);
    expect(s.sent()).toHaveLength(1);
  });

  it.each(['none', 'unclear', 'moved'])('sends nothing when the read says %s', async (result) => {
    const s = setup();
    s.read.mockReturnValue(result);
    await s.focus();
    s.fire('submit', s.form);
    await s.settle();
    expect(s.sent()).toEqual([]);
  });

  it('asks again after a send, and reads no more when the answer is no', async () => {
    const s = setup();
    await s.focus();
    s.answers.arms = false;
    s.fire('submit', s.form);
    await s.settle();
    expect(s.sendMessage.mock.calls.map(([m]) => m.type)).toEqual([
      'save-arm',
      'save-sent',
      'save-arm',
    ]);
    s.fire('submit', s.form);
    expect(s.sent()).toHaveLength(1);
  });

  it('stays unarmed when the extension was updated under the page', async () => {
    const s = setup();
    s.sendMessage.mockImplementation(() => {
      throw new Error('Extension context invalidated.');
    });
    await s.focus();
    s.fire('submit', s.form);
    expect(s.read).not.toHaveBeenCalled();
  });
});
