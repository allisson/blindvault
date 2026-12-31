import { describe, expect, it, vi } from 'vitest';

import {
  PASSKEY_SCRIPTS,
  SAVE_SCRIPTS,
  SITES_KEY,
  siteSwitch,
  windowToken,
} from './passkey-browser';

/** `held`: whether the permission is held at first, when it is not what a request answers. */
function api(granted: boolean, registered: string[] = [], held = granted) {
  let scripts = [...registered];
  const calls: string[] = [];
  const listeners = { added: new Set<() => void>(), removed: new Set<() => void>() };
  const event = (set: Set<() => void>) => ({
    addListener: (l: () => void) => set.add(l),
    removeListener: (l: () => void) => set.delete(l),
  });
  return {
    calls,
    listeners,
    /** The browser's state changed outside the switch, as in its extension settings. */
    set: (value: boolean) => {
      held = value;
      for (const l of value ? listeners.added : listeners.removed) l();
    },
    scripts: () => scripts,
    api: {
      permissions: {
        onAdded: event(listeners.added),
        onRemoved: event(listeners.removed),
        contains: vi.fn(() => Promise.resolve(held)),
        request: vi.fn(() => {
          calls.push('request');
          held = granted;
          return Promise.resolve(granted);
        }),
        remove: vi.fn(() => {
          calls.push('remove');
          held = false;
          return Promise.resolve(true);
        }),
      },
      scripting: {
        registerContentScripts: vi.fn((list: readonly object[]) => {
          const ids = list.map((s) => (s as { id: string }).id);
          if (ids.some((id) => scripts.includes(id))) {
            return Promise.reject(new Error('Duplicate script ID'));
          }
          calls.push(`register ${ids.join(' ')}`);
          scripts = [...scripts, ...ids];
          return Promise.resolve();
        }),
        unregisterContentScripts: vi.fn(({ ids }: { ids: string[] }) => {
          if (ids.some((id) => !scripts.includes(id))) {
            return Promise.reject(new Error('Nonexistent script ID'));
          }
          calls.push(`unregister ${ids.join(' ')}`);
          scripts = scripts.filter((s) => !ids.includes(s));
          return Promise.resolve();
        }),
        getRegisteredContentScripts: vi.fn(({ ids }: { ids: string[] }) =>
          Promise.resolve(scripts.filter((s) => ids.includes(s)).map((id) => ({ id }))),
        ),
      },
    },
  };
}

/** `localStorage` with the two switches as given; without them, as before D372. */
function storage(sites?: { passkeys: boolean; offer: boolean } | string) {
  let text = sites === undefined ? null : typeof sites === 'string' ? sites : JSON.stringify(sites);
  return {
    getItem: (key: string) => (key === SITES_KEY ? text : null),
    setItem: (key: string, value: string) => {
      expect(key).toBe(SITES_KEY);
      text = value;
    },
    sites: () => (text === null ? undefined : (JSON.parse(text) as unknown)),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('siteSwitch (extension.md §7.1)', () => {
  it('registers both scripts at document_start in every frame, the first in the MAIN world', () => {
    expect(PASSKEY_SCRIPTS).toEqual([
      {
        id: 'passkey-main',
        js: ['passkey-main.js'],
        matches: ['<all_urls>'],
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
      },
      {
        id: 'passkey-isolated',
        js: ['passkey-isolated.js'],
        matches: ['<all_urls>'],
        runAt: 'document_start',
        allFrames: true,
      },
    ]);
  });

  it('registers the save script after its reader, in every frame of the isolated world (§6.5)', () => {
    expect(SAVE_SCRIPTS).toEqual([
      {
        id: 'save',
        js: ['save-read.js', 'save.js'],
        matches: ['<all_urls>'],
        runAt: 'document_start',
        allFrames: true,
      },
    ]);
  });

  it('asks the permission first, and registers only once granted', async () => {
    const yes = api(true);
    await expect(siteSwitch(yes.api, storage(), 'passkeys').enable()).resolves.toBe(true);
    expect(yes.calls).toEqual(['request', 'register passkey-main passkey-isolated']);
    const no = api(false);
    await expect(siteSwitch(no.api, storage(), 'passkeys').enable()).resolves.toBe(false);
    expect(no.calls).toEqual(['request']);
  });

  it('turns off by unregistering and giving the permission back', async () => {
    const a = api(true, ['passkey-main', 'passkey-isolated', 'other']);
    const s = siteSwitch(a.api, storage(), 'passkeys');
    await s.disable();
    expect(a.calls).toEqual(['unregister passkey-main passkey-isolated', 'remove']);
    expect(a.scripts()).toEqual(['other']);
    await expect(s.on()).resolves.toBe(false);
  });

  it('registers again at start when the permission is held, replacing what is there (D289)', async () => {
    const held = api(true, ['passkey-isolated']);
    await siteSwitch(held.api, storage(), 'passkeys').restore();
    expect(held.calls).toEqual([
      'unregister passkey-isolated',
      'register passkey-main passkey-isolated',
    ]);
    const none = api(false);
    await siteSwitch(none.api, storage(), 'passkeys').restore();
    expect(none.calls).toEqual([]);
  });
});

describe('two registrations at once (§7.1)', () => {
  // A page reloaded while it still registers, or two switches changed in a row.
  it('leaves the scripts of the last setting, whatever was there', async () => {
    for (const there of [[], ['passkey-main', 'passkey-isolated'], ['save']]) {
      for (let gap = 0; gap < 8; gap++) {
        const a = api(true, there);
        const s = storage({ passkeys: true, offer: false });
        const first = siteSwitch(a.api, s, 'passkeys').restore();
        for (let i = 0; i < gap; i++) await Promise.resolve();
        s.setItem(SITES_KEY, JSON.stringify({ passkeys: false, offer: true }));
        await Promise.all([first, siteSwitch(a.api, s, 'offer').restore()]);
        expect(a.scripts()).toEqual(['save']);
      }
    }
  });

  it('gives up with the error of a browser that refuses every time', async () => {
    const a = api(true);
    a.api.scripting.registerContentScripts.mockRejectedValue(new Error('refused'));
    await expect(siteSwitch(a.api, storage(), 'passkeys').restore()).rejects.toThrow('refused');
    expect(a.api.scripting.registerContentScripts).toHaveBeenCalledTimes(5);
  });
});

describe('siteSwitch.watch (D338)', () => {
  it("calls back on every change of the browser's permissions, until stopped", async () => {
    const a = api(false);
    const s = siteSwitch(a.api, storage(), 'passkeys');
    const seen: boolean[] = [];
    const stop = s.watch(() => {
      void s.on().then((on) => seen.push(on));
    });
    a.set(true);
    a.set(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([true, false]);
    stop();
    expect(a.listeners.added.size).toBe(0);
    expect(a.listeners.removed.size).toBe(0);
    a.set(true);
    await Promise.resolve();
    expect(seen).toEqual([true, false]);
  });
});

describe('the access to sites shared by passkeys and the automatic offer (D372)', () => {
  const IDS = ['passkey-main', 'passkey-isolated'];

  it('keeps passkeys on, and the offer off, with the permission and no setting', async () => {
    for (const stored of [storage(), storage('{'), storage('{"passkeys":1,"offer":true}')]) {
      const a = api(true);
      await expect(siteSwitch(a.api, stored, 'passkeys').on()).resolves.toBe(true);
      await expect(siteSwitch(a.api, stored, 'offer').on()).resolves.toBe(false);
    }
  });

  it('is on only with both its setting and the permission', async () => {
    const both = storage({ passkeys: true, offer: true });
    await expect(siteSwitch(api(false).api, both, 'offer').on()).resolves.toBe(false);
    const offer = storage({ passkeys: false, offer: true });
    await expect(siteSwitch(api(true).api, offer, 'offer').on()).resolves.toBe(true);
    await expect(siteSwitch(api(true).api, offer, 'passkeys').on()).resolves.toBe(false);
  });

  it('turns the offer on alone, registering no passkey script', async () => {
    const a = api(true, [], false);
    const s = storage();
    await expect(siteSwitch(a.api, s, 'offer').enable()).resolves.toBe(true);
    expect(s.sites()).toEqual({ passkeys: false, offer: true });
    expect(a.scripts()).toEqual(['save']);
  });

  it('changes nothing when the permission is refused', async () => {
    const a = api(false);
    const s = storage();
    await siteSwitch(a.api, s, 'offer').enable();
    expect(s.sites()).toBeUndefined();
  });

  it('gives the permission back only when both are off', async () => {
    for (const [first, last] of [
      ['passkeys', 'offer'],
      ['offer', 'passkeys'],
    ] as const) {
      const a = api(true, [...IDS, 'save']);
      const s = storage({ passkeys: true, offer: true });
      await siteSwitch(a.api, s, first).disable();
      expect(a.calls).not.toContain('remove');
      expect(a.scripts()).toEqual(first === 'passkeys' ? ['save'] : IDS);
      await expect(siteSwitch(a.api, s, last).on()).resolves.toBe(true);
      await siteSwitch(a.api, s, last).disable();
      expect(a.calls.at(-1)).toBe('remove');
      expect(a.scripts()).toEqual([]);
    }
  });

  it('never brings the other one back after the permission was revoked', async () => {
    const a = api(true, IDS, false);
    const s = storage({ passkeys: true, offer: true });
    await siteSwitch(a.api, s, 'offer').enable();
    expect(s.sites()).toEqual({ passkeys: false, offer: true });
    expect(a.scripts()).toEqual(['save']);
  });

  it('turns both off when the browser revokes the permission, granted again or not', async () => {
    const a = api(true, IDS);
    const s = storage({ passkeys: true, offer: true });
    await siteSwitch(a.api, s, 'passkeys').restore();
    a.set(false);
    await flush();
    expect(s.sites()).toEqual({ passkeys: false, offer: false });
    expect(a.scripts()).toEqual([]);
    a.set(true);
    await expect(siteSwitch(a.api, s, 'passkeys').on()).resolves.toBe(false);
    await expect(siteSwitch(a.api, s, 'offer').on()).resolves.toBe(false);
  });

  it('turns both off at start when the permission went while the app was closed', async () => {
    const a = api(false, IDS);
    const s = storage({ passkeys: true, offer: true });
    await siteSwitch(a.api, s, 'passkeys').restore();
    expect(s.sites()).toEqual({ passkeys: false, offer: false });
    expect(a.scripts()).toEqual([]);
  });

  it('registers at start only the scripts of what is on', async () => {
    const a = api(true, IDS);
    await siteSwitch(a.api, storage({ passkeys: false, offer: true }), 'passkeys').restore();
    expect(a.scripts()).toEqual(['save']);
  });

  it('calls back on a switch that leaves the permission as it was', async () => {
    const a = api(true);
    const s = storage({ passkeys: false, offer: true });
    const seen = vi.fn();
    const stop = siteSwitch(a.api, s, 'passkeys').watch(seen);
    await siteSwitch(a.api, s, 'passkeys').enable();
    expect(seen).toHaveBeenCalledTimes(1);
    await siteSwitch(a.api, s, 'passkeys').disable();
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
    await siteSwitch(a.api, s, 'passkeys').enable();
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe('windowToken (§7.7)', () => {
  it('draws 32 lowercase hexadecimal digits, a new one each time', () => {
    const a = windowToken();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(windowToken()).not.toBe(a);
  });
});
