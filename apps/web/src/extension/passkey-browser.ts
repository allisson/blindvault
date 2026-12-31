// The browser's side of stored passkeys in the session host (extension.md §7.1, §7.4, D289): the
// confirmation window, and the content scripts behind the switches that need access to sites (D372). The `chrome.*` APIs are
// declared here to the extent used, with no type package (§2).

import { CONFIRM_PAGE } from './rpc';
import { type ConfirmWindows } from './passkey-host';

const ALL_URLS = ['<all_urls>'];

/** The content scripts of `apps/extension`, at `document_start` in every frame (§7.1, §7.2). */
export const PASSKEY_SCRIPTS = [
  {
    id: 'passkey-main',
    js: ['passkey-main.js'],
    matches: ALL_URLS,
    runAt: 'document_start',
    allFrames: true,
    world: 'MAIN',
  },
  {
    id: 'passkey-isolated',
    js: ['passkey-isolated.js'],
    matches: ALL_URLS,
    runAt: 'document_start',
    allFrames: true,
  },
] as const;

/**
 * The save script of the automatic offer (§6.5): the reader "Save this login" uses, which the build
 * writes to `save-read.js`, then the script that asks and calls it.
 */
export const SAVE_SCRIPTS = [
  {
    id: 'save',
    js: ['save-read.js', 'save.js'],
    matches: ALL_URLS,
    runAt: 'document_start',
    allFrames: true,
  },
] as const;

/** What needs access to every site, each with its own switch (§7.1, D372). */
export type SiteFeature = 'passkeys' | 'offer';

type Sites = Readonly<Record<SiteFeature, boolean>>;

const FEATURES = ['passkeys', 'offer'] as const;

const SCRIPTS: Readonly<Record<SiteFeature, readonly { readonly id: string }[]>> = {
  passkeys: PASSKEY_SCRIPTS,
  offer: SAVE_SCRIPTS,
};

const IDS = FEATURES.flatMap((f) => SCRIPTS[f].map((s) => s.id));

/** How many times a registration is tried before its error is the answer. */
const REGISTER_TRIES = 5;

/** Where the two switches are kept: an installation setting, with no vault data (§7.1). */
export const SITES_KEY = 'blindvault.extension.sites';

const OFF: Sites = { passkeys: false, offer: false };

/** Before D372 the permission alone meant passkeys, so with no readable setting it still does. */
const UNSET: Sites = { passkeys: true, offer: false };

function readSites(text: string | null): Sites {
  if (text === null) return UNSET;
  try {
    const { passkeys, offer } = JSON.parse(text) as Record<string, unknown>;
    return typeof passkeys === 'boolean' && typeof offer === 'boolean'
      ? { passkeys, offer }
      : UNSET;
  } catch {
    return UNSET;
  }
}

/** Every `watch` of this page: one switch can change with the permission left as it was. */
const watchers = new Set<() => void>();

interface PermissionEvent {
  addListener(listener: () => void): void;
  removeListener(listener: () => void): void;
}

interface ScriptsApi {
  permissions: {
    onAdded: PermissionEvent;
    onRemoved: PermissionEvent;
    contains(p: { origins: string[] }): Promise<boolean>;
    request(p: { origins: string[] }): Promise<boolean>;
    remove(p: { origins: string[] }): Promise<boolean>;
  };
  scripting: {
    registerContentScripts(scripts: readonly object[]): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
    getRegisteredContentScripts(filter: { ids: string[] }): Promise<readonly { id: string }[]>;
  };
}

/** One switch over the access to sites: on with its own setting and the permission (§7.1, D372). */
export interface SiteSwitch {
  on(): Promise<boolean>;
  /** Asks the permission, on the user's click, and registers the scripts once granted. */
  enable(): Promise<boolean>;
  /** Unregisters the scripts, and gives the permission back when the other switch is off too. */
  disable(): Promise<void>;
  /**
   * At the session host's start, for both switches: registers the scripts of those on (D289), and
   * turns both off if the permission is gone, now or later.
   */
  restore(): Promise<void>;
  /** Calls back on every change of a switch or of the permission; returns the way to stop (D338). */
  watch(listener: () => void): () => void;
}

/** The switch of `feature` over the given browser APIs. */
export function siteSwitch(
  api: ScriptsApi,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  feature: SiteFeature,
): SiteSwitch {
  const held = () => api.permissions.contains({ origins: ALL_URLS });
  const read = () => readSites(storage.getItem(SITES_KEY));
  const wanted = () => {
    const sites = read();
    return FEATURES.flatMap((f) => (sites[f] ? SCRIPTS[f] : []));
  };
  const registered = async () =>
    (await api.scripting.getRegisteredContentScripts({ ids: IDS })).map((s) => s.id);
  // The registered scripts are replaced whole: one lost in an update, left by an older version, or
  // kept by the browser through a revoked permission, which would run again with the next grant.
  // Two registrations can overlap, one of a page being reloaded included, and each then undoes or
  // refuses the other's: the setting is read again and the result checked, until they agree.
  const register = async () => {
    for (let tries = 1; ; tries++) {
      try {
        const found = await registered();
        if (found.length > 0) await api.scripting.unregisterContentScripts({ ids: found });
        const scripts = wanted();
        if (scripts.length > 0) await api.scripting.registerContentScripts(scripts);
        const now = await registered();
        const ids = wanted().map((s) => s.id);
        if (now.length === ids.length && ids.every((id) => now.includes(id))) return;
        throw new Error('the registered scripts are not those of the switches');
      } catch (error) {
        if (tries === REGISTER_TRIES) throw error;
      }
    }
  };
  const write = async (sites: Sites) => {
    storage.setItem(SITES_KEY, JSON.stringify(sites));
    for (const l of [...watchers]) l();
    await register();
  };
  return {
    on: async () => read()[feature] && (await held()),
    enable: async () => {
      // Not awaited before the request: the browser asks the permission only in a user gesture.
      const before = held();
      const granted = await api.permissions.request({ origins: ALL_URLS });
      // A permission that was gone had turned both off: the other switch does not come back.
      if (granted) await write({ ...((await before) ? read() : OFF), [feature]: true });
      return granted;
    },
    disable: async () => {
      const sites = { ...read(), [feature]: false };
      await write(sites);
      if (!sites.passkeys && !sites.offer) await api.permissions.remove({ origins: ALL_URLS });
    },
    restore: async () => {
      const revoked = async () => {
        if (!(await held())) await write(OFF);
      };
      api.permissions.onRemoved.addListener(() => {
        revoked().catch(() => undefined);
      });
      if (await held()) await register();
      else await write(OFF);
    },
    watch: (listener) => {
      const changed = () => {
        listener();
      };
      watchers.add(changed);
      api.permissions.onAdded.addListener(changed);
      api.permissions.onRemoved.addListener(changed);
      return () => {
        watchers.delete(changed);
        api.permissions.onAdded.removeListener(changed);
        api.permissions.onRemoved.removeListener(changed);
      };
    },
  };
}

/** The switch in an extension page; `undefined` elsewhere (the web app, the tests). */
export function browserSiteSwitch(feature: SiteFeature): SiteSwitch | undefined {
  const api = (globalThis as { chrome?: Partial<ScriptsApi> }).chrome;
  return api?.permissions && api.scripting
    ? siteSwitch(api as ScriptsApi, localStorage, feature)
    : undefined;
}

interface WindowsApi {
  runtime: { getURL(path: string): string };
  windows: {
    create(options: {
      url: string;
      type: 'popup';
      width: number;
      height: number;
      focused: boolean;
    }): Promise<{ id?: number }>;
    remove(windowId: number): Promise<void>;
    onRemoved: { addListener(listener: (windowId: number) => void): void };
  };
}

/** The confirmation window, of the extension's origin, which the page can neither cover nor click. */
export function browserWindows(): ConfirmWindows | undefined {
  const api = (globalThis as { chrome?: Partial<WindowsApi> }).chrome;
  const { runtime, windows } = api ?? {};
  if (!runtime || !windows) return undefined;
  return {
    open: async (token) => {
      const created = await windows.create({
        url: runtime.getURL(`${CONFIRM_PAGE}#${token}`),
        type: 'popup',
        width: 420,
        height: 640,
        focused: true,
      });
      return created.id;
    },
    close: (windowId) => {
      // Already closed by the user: nothing to do.
      windows.remove(windowId).catch(() => undefined);
    },
    onRemoved: (listener) => {
      windows.onRemoved.addListener(listener);
    },
  };
}

/** A request's window token: 32 lowercase hexadecimal digits from the CSPRNG (§7.7). */
export function windowToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
