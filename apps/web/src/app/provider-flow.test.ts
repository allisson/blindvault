import { type TotpValue, createPasskey, initCrypto, totpCode } from '@blindvault/crypto';
import {
  type Field,
  type Item,
  type ItemInput,
  type ItemView,
  type PasskeyValue,
  type VaultSession,
} from '@blindvault/vault';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { fromBase64url, toBase64url } from '../extension/passkey-options';
import { type ProviderResult } from '../platform/android-provider';
import { hex } from './ids';
import { type Binding, type ProviderApp, ProviderFlow } from './provider-flow';

beforeAll(initCrypto);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const ORIGIN = 'https://login.example.com';
const HASH = Uint8Array.from({ length: 32 }, (_, i) => 100 + i);
const CHALLENGE = toBase64url(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const USER = Uint8Array.of(7, 7, 7);
const BROWSER = { kind: 'browser', origin: ORIGIN, packageName: 'com.android.chrome' };

function answer(
  kind: 'get' | 'create',
  options: Record<string, unknown>,
  caller: unknown = BROWSER,
) {
  return {
    v: 1,
    id: 1,
    ok: true,
    kind,
    caller,
    requestJson: JSON.stringify(options),
    clientDataHash: toBase64url(HASH),
  };
}

const GET = { challenge: CHALLENGE, rpId: 'example.com', userVerification: 'required' };
const CREATE = {
  rp: { id: 'example.com', name: 'Example' },
  user: { id: toBase64url(USER), name: 'ana@example.com', displayName: 'Ana' },
  challenge: CHALLENGE,
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  attestation: 'none',
};

const id = (n: number) => Uint8Array.from({ length: 16 }, (_, i) => (i === 15 ? n : 0));

function view(n: number, item: Item): ItemView {
  return { id: id(n), hlc: {} as never, inTrash: false, item };
}

function login(title: string, fields: Field[]): Item {
  return { templateId: 'login', templateVersion: 1, title, fields, tags: [] };
}

async function stored(rpId: string) {
  const created = await createPasskey(rpId, 'EdDSA');
  const value: PasskeyValue = {
    privateKey: created.privateKey,
    credentialId: Uint8Array.of(5),
    rpId,
    userHandle: USER,
    userName: 'ana',
    createdAt: 0,
  };
  return { value, publicKey: created.publicKey };
}

/** A flow over a fake shell and a fake app window holding one session. */
function harness(
  request: unknown,
  options: {
    status?: string;
    writable?: boolean;
    items?: ItemView[];
    /** The shell's `provider-assetlinks` answer per domain; `unbound` for any other. */
    bindings?: Record<string, Binding>;
  } = {},
) {
  let items = options.items ?? [];
  const session = {
    items: () => items,
    writable: options.writable ?? true,
    createItem: vi.fn((input: ItemInput) => {
      items = [...items, view(90, input)];
      return Promise.resolve(id(90));
    }),
    updateItem: vi.fn(() => Promise.resolve(true)),
  } as unknown as VaultSession;
  const statusOf = (kind: string) => (kind === 'unlocked' ? { kind, session } : { kind });
  let status: { kind: string; session?: VaultSession } = statusOf(options.status ?? 'locked');
  const listeners = new Set<() => void>();
  const set = (kind: string) => {
    status = statusOf(kind);
    for (const l of listeners) l();
  };
  const takeOver = vi.fn(() => {
    set('locked');
    return Promise.resolve();
  });
  const lock = vi.fn(() => {
    if (status.kind === 'unlocked') set('locked');
  });
  const app: ProviderApp = {
    get status() {
      return status;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    takeOver,
    lock,
  };
  const results: ProviderResult[] = [];
  const assetlinks = vi.fn((domain: string) =>
    Promise.resolve(options.bindings?.[domain] ?? ('unbound' as const)),
  );
  const flow = new ProviderFlow({
    app,
    shell: {
      request: () =>
        request instanceof Error ? Promise.reject(request) : Promise.resolve(request as never),
      assetlinks,
      result: (r) => results.push(r),
    },
    now: () => 1_790_000_000_000,
  });
  return { flow, takeOver, lock, session, set, results, assetlinks, items: () => items };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

/** The fake session's `createItem` mock. */
const createItemOf = (session: VaultSession) =>
  (session as unknown as { createItem: ReturnType<typeof vi.fn> }).createItem;

describe('ProviderFlow: the request (android.md §7.1, §7.7, D301)', () => {
  it('ends with NotAllowedError when the shell’s request is malformed or refused', async () => {
    for (const request of [{ v: 1, id: 1, ok: true }, new Error('invalid')]) {
      const h = harness(request);
      void h.flow.start();
      await settle();
      expect(h.results).toEqual([{ kind: 'error', name: 'NotAllowedError' }]);
      expect(h.flow.getState().kind).toBe('ended');
    }
  });

  it('ends with NotAllowedError when the rpId is not the origin’s site (CRYPTO-INV-029)', async () => {
    for (const rpId of ['other.com', 'com']) {
      const h = harness(answer('get', { ...GET, rpId }));
      void h.flow.start();
      await settle();
      expect(h.results).toEqual([{ kind: 'error', name: 'NotAllowedError' }]);
    }
  });

  it('takes the vault over from the main window once, which the user’s choice of BlindVault allows', async () => {
    const h = harness(answer('get', GET), { status: 'elsewhere' });
    void h.flow.start();
    await settle();
    expect(h.takeOver).toHaveBeenCalledTimes(1);
    expect(h.flow.getState().kind).toBe('unlock');
    // Taken back by the main window: the request ends.
    h.set('elsewhere');
    await settle();
    expect(h.takeOver).toHaveBeenCalledTimes(1);
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('asks for the unlock, and shows the request once unlocked', async () => {
    const h = harness(answer('get', GET));
    void h.flow.start();
    await settle();
    expect(h.flow.getState().kind).toBe('unlock');
    h.set('unlocked');
    expect(h.flow.getState()).toMatchObject({
      kind: 'confirm',
      state: { kind: 'get', origin: ORIGIN, rpId: 'example.com', passkeys: [] },
    });
    expect(h.results).toEqual([]);
  });

  it('says there is no vault, and ends only on the user’s cancel', async () => {
    const h = harness(answer('get', GET), { status: 'no-vault' });
    void h.flow.start();
    await settle();
    expect(h.flow.getState().kind).toBe('no-vault');
    expect(h.results).toEqual([]);
    h.flow.choose({ choice: 'cancel' });
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });
});

describe('ProviderFlow: get (android.md §7.5, CRYPTO-INV-029)', () => {
  it('signs over the browser’s clientDataHash after the tap, leaves clientDataJSON out, and locks', async () => {
    const { value, publicKey } = await stored('example.com');
    const items = [view(1, login('Example', [{ type: 'passkey', value }]))];
    const h = harness(answer('get', GET), { status: 'unlocked', items });
    void h.flow.start();
    await settle();
    const state = h.flow.getState();
    if (state.kind !== 'confirm' || state.state.kind !== 'get') throw new Error('no get');
    expect(state.state.passkeys.map((p) => p.credentialId)).toEqual([hex(Uint8Array.of(5))]);
    expect(h.results).toEqual([]);

    h.flow.choose({ choice: 'use', credentialId: hex(Uint8Array.of(5)) });
    await settle();
    const [result] = h.results;
    if (result?.kind !== 'asserted') throw new Error(`not asserted: ${JSON.stringify(result)}`);
    expect(result).not.toHaveProperty('clientDataJSON');
    const data = fromBase64url(result.authenticatorData);
    const signature = fromBase64url(result.signature);
    if (!data || !signature) throw new Error('not base64url');
    const key = await crypto.subtle.importKey('spki', new Uint8Array(publicKey), 'Ed25519', false, [
      'verify',
    ]);
    const signed = new Uint8Array([...data, ...HASH]);
    expect(await crypto.subtle.verify('Ed25519', key, new Uint8Array(signature), signed)).toBe(
      true,
    );
    expect(result.userHandle).toBe(toBase64url(USER));
    expect(h.lock).toHaveBeenCalled();
    expect(h.flow.getState().kind).toBe('ended');
  });

  it('refuses a passkey it did not list and stays open', async () => {
    const h = harness(answer('get', GET), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    h.flow.choose({ choice: 'use', credentialId: hex(Uint8Array.of(9)) });
    await settle();
    expect(h.results).toEqual([]);
    expect(h.flow.getState()).toMatchObject({ kind: 'confirm', note: 'not-found' });
  });
});

describe('ProviderFlow: create (android.md §7.5)', () => {
  it('saves a new Login item after the tap, and answers without clientDataJSON', async () => {
    const h = harness(answer('create', CREATE), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    expect(createItemOf(h.session)).not.toHaveBeenCalled();
    h.flow.choose({ choice: 'save-new' });
    // Generating the ES256 key is WebCrypto's own work, outside the fake timers.
    vi.useRealTimers();
    await vi.waitFor(() => {
      expect(h.results).toHaveLength(1);
    });
    expect(createItemOf(h.session)).toHaveBeenCalledTimes(1);
    const [result] = h.results;
    expect(result).toMatchObject({ kind: 'created', publicKeyAlgorithm: -7 });
    expect(result).not.toHaveProperty('clientDataJSON');
  });

  it('answers NotAllowedError to a create on a read-only vault (D73)', async () => {
    const h = harness(answer('create', CREATE), { status: 'unlocked', writable: false });
    void h.flow.start();
    await settle();
    expect(h.results).toEqual([{ kind: 'error', name: 'NotAllowedError' }]);
    expect(createItemOf(h.session)).not.toHaveBeenCalled();
  });

  it('refuses a get choice for a create', async () => {
    const h = harness(answer('create', CREATE), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    h.flow.choose({ choice: 'use', credentialId: '05' });
    await settle();
    expect(h.results).toEqual([]);
    expect(h.flow.getState()).toMatchObject({ kind: 'confirm', note: 'invalid' });
  });
});

describe('ProviderFlow: ending (android.md §7.1 Ending, D301)', () => {
  it('ends with a cancellation on Cancel, and goes back to the sheet on another authenticator', async () => {
    const cancel = harness(answer('get', GET), { status: 'unlocked' });
    void cancel.flow.start();
    await settle();
    cancel.flow.choose({ choice: 'cancel' });
    expect(cancel.results).toEqual([{ kind: 'cancelled' }]);

    const browser = harness(answer('get', GET), { status: 'unlocked' });
    void browser.flow.start();
    await settle();
    browser.flow.choose({ choice: 'browser' });
    expect(browser.results).toEqual([{ kind: 'browser' }]);
    expect(browser.lock).toHaveBeenCalled();
  });

  it('ends with a cancellation when the vault locks', async () => {
    const h = harness(answer('get', GET), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    h.set('locked');
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('ends with a cancellation once the request’s time elapses, bounded to 30 s to 600 s', async () => {
    const h = harness(answer('get', { ...GET, timeout: 1000 }), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(h.results).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('answers once: a later choice, lock or timeout sends nothing', async () => {
    const h = harness(answer('get', GET), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    h.flow.choose({ choice: 'cancel' });
    h.flow.choose({ choice: 'browser' });
    h.set('locked');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('ends with a cancellation when the window is told to end (screen off, Back)', async () => {
    const h = harness(answer('get', GET), { status: 'unlocked' });
    void h.flow.start();
    await settle();
    h.flow.end();
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
    expect(h.lock).toHaveBeenCalled();
  });
});

const CERT = 'cd'.repeat(32);
const APP = { kind: 'app', packageName: 'com.example.app', certSha256: [CERT] };
const APP_ORIGIN = `android:apk-key-hash:${toBase64url(new Uint8Array(32).fill(0xcd))}`;

function appAnswer(kind: 'get' | 'create', options: Record<string, unknown>) {
  return { v: 1, id: 1, ok: true, kind, caller: APP, requestJson: JSON.stringify(options) };
}

function passwordAnswer(caller: unknown) {
  return { v: 1, id: 1, ok: true, kind: 'password', caller };
}

/** An app's result's `clientDataJSON`, or a failed test. */
function clientDataOf(result: ProviderResult | undefined): string {
  const value = result && 'clientDataJSON' in result ? result.clientDataJSON : undefined;
  if (typeof value !== 'string') throw new Error(`no clientDataJSON: ${JSON.stringify(result)}`);
  return value;
}

const decode = (text: string) => {
  const bytes = fromBase64url(text);
  if (!bytes) throw new Error('not base64url');
  return bytes;
};

describe('ProviderFlow: an app’s passkey (android.md §7.4, §7.5, D303, CRYPTO-INV-029)', () => {
  it('checks the rpId’s assetlinks.json before the unlock, and takes nothing over until it binds', async () => {
    const h = harness(appAnswer('get', GET), { status: 'elsewhere' });
    void h.flow.start();
    await settle();
    expect(h.assetlinks.mock.calls).toEqual([['example.com']]);
    expect(h.flow.getState()).toMatchObject({
      kind: 'unbound',
      packageName: 'com.example.app',
      unbound: { domains: ['example.com'], binding: 'unbound' },
    });
    expect(h.takeOver).not.toHaveBeenCalled();
    expect(h.results).toEqual([]);
    h.flow.choose({ choice: 'cancel' });
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('says why: a redirect, the network', async () => {
    for (const binding of ['redirect', 'network'] as const) {
      const h = harness(appAnswer('get', GET), { bindings: { 'example.com': binding } });
      void h.flow.start();
      await settle();
      expect(h.flow.getState()).toMatchObject({ kind: 'unbound', unbound: { binding } });
    }
  });

  it('signs a bound app’s get over its own clientDataJSON, at android:apk-key-hash', async () => {
    const { value, publicKey } = await stored('example.com');
    const items = [view(1, login('Example', [{ type: 'passkey', value }]))];
    const h = harness(appAnswer('get', GET), {
      items,
      bindings: { 'example.com': 'bound' },
    });
    void h.flow.start();
    await settle();
    expect(h.flow.getState().kind).toBe('unlock');
    h.set('unlocked');
    expect(h.flow.getState()).toMatchObject({
      kind: 'confirm',
      app: 'com.example.app',
      state: { kind: 'get', rpId: 'example.com' },
    });
    h.flow.choose({ choice: 'use', credentialId: hex(Uint8Array.of(5)) });
    await settle();
    const [result] = h.results;
    if (result?.kind !== 'asserted') throw new Error(`not asserted: ${JSON.stringify(result)}`);
    const clientData = decode(clientDataOf(result));
    expect(JSON.parse(new TextDecoder().decode(clientData))).toEqual({
      type: 'webauthn.get',
      challenge: CHALLENGE,
      origin: APP_ORIGIN,
      crossOrigin: false,
    });
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(clientData)));
    const key = await crypto.subtle.importKey('spki', new Uint8Array(publicKey), 'Ed25519', false, [
      'verify',
    ]);
    const signed = new Uint8Array([...decode(result.authenticatorData), ...hash]);
    expect(
      await crypto.subtle.verify('Ed25519', key, new Uint8Array(decode(result.signature)), signed),
    ).toBe(true);
  });

  it('saves a bound app’s create, with clientDataJSON at android:apk-key-hash', async () => {
    const h = harness(appAnswer('create', CREATE), {
      status: 'unlocked',
      bindings: { 'example.com': 'bound' },
    });
    void h.flow.start();
    await settle();
    h.flow.choose({ choice: 'save-new' });
    vi.useRealTimers();
    await vi.waitFor(() => {
      expect(h.results).toHaveLength(1);
    });
    const [result] = h.results;
    expect(result?.kind).toBe('created');
    expect(JSON.parse(new TextDecoder().decode(decode(clientDataOf(result))))).toMatchObject({
      type: 'webauthn.create',
      origin: APP_ORIGIN,
    });
  });

  it('ends with NotAllowedError, asking nothing, when an app’s rpId is not a registrable domain', async () => {
    const h = harness(appAnswer('get', { ...GET, rpId: 'com' }));
    void h.flow.start();
    await settle();
    expect(h.assetlinks).not.toHaveBeenCalled();
    expect(h.results).toEqual([{ kind: 'error', name: 'NotAllowedError' }]);
  });
});

const PASSWORD_ITEMS = () => [
  view(
    1,
    login('Example', [
      { type: 'text', role: 'username', value: 'ana' },
      { type: 'secret', role: 'password', value: 'pw-1' },
      { type: 'url', role: 'url', value: 'https://login.example.com' },
    ]),
  ),
  view(
    2,
    login('No password', [
      { type: 'text', role: 'username', value: 'bia' },
      { type: 'url', role: 'url', value: 'https://login.example.com' },
    ]),
  ),
  view(
    3,
    login('Other', [
      { type: 'text', role: 'username', value: 'caio' },
      { type: 'secret', role: 'password', value: 'pw-3' },
      { type: 'url', role: 'url', value: 'http://insecure.example.net' },
      { type: 'url', role: 'url', value: '10.0.0.1' },
      { type: 'url', role: 'url', value: 'https://www.example.net/login' },
      { type: 'url', role: 'url', value: 'https://app.example.net' },
    ]),
  ),
];

describe('ProviderFlow: a password (android.md §7.6, D303, CRYPTO-INV-029)', () => {
  it('lists a browser’s logins of its origin, with a user name and a password, and hands one over on the tap', async () => {
    const h = harness(passwordAnswer(BROWSER), { status: 'unlocked', items: PASSWORD_ITEMS() });
    void h.flow.start();
    await settle();
    expect(h.flow.getState()).toMatchObject({
      kind: 'password',
      logins: [{ itemId: hex(id(1)), title: 'Example', userName: 'ana' }],
    });
    expect(h.results).toEqual([]);
    await h.flow.pick(hex(id(1)));
    expect(h.results).toEqual([{ kind: 'password', userName: 'ana', password: 'pw-1' }]);
    expect(h.assetlinks).not.toHaveBeenCalled();
    expect(h.lock).toHaveBeenCalled();
  });

  it('refuses a login the window did not list', async () => {
    const h = harness(passwordAnswer(BROWSER), { status: 'unlocked', items: PASSWORD_ITEMS() });
    void h.flow.start();
    await settle();
    for (const n of [2, 3, 9]) await h.flow.pick(hex(id(n)));
    expect(h.results).toEqual([]);
    expect(h.flow.getState()).toMatchObject({ kind: 'password', note: 'not-found' });
  });

  it('searches for an app, and hands a login over only when the host of one of its https URLs binds it', async () => {
    const h = harness(passwordAnswer(APP), {
      status: 'unlocked',
      items: PASSWORD_ITEMS(),
      bindings: { 'app.example.net': 'bound' },
    });
    void h.flow.start();
    await settle();
    expect(h.flow.getState()).toMatchObject({ kind: 'password', query: '' });
    h.flow.search('other');
    expect(h.flow.getState()).toMatchObject({
      kind: 'password',
      query: 'other',
      logins: [{ itemId: hex(id(3)), userName: 'caio' }],
    });
    await h.flow.pick(hex(id(3)));
    // The exact hosts, in order; no http URL, no IP address, never the registrable domain.
    expect(h.assetlinks.mock.calls).toEqual([['www.example.net'], ['app.example.net']]);
    expect(h.results).toEqual([{ kind: 'password', userName: 'caio', password: 'pw-3' }]);
  });

  it('hands nothing to an app no host binds, and says which hosts it asked', async () => {
    const h = harness(passwordAnswer(APP), {
      status: 'unlocked',
      items: PASSWORD_ITEMS(),
      bindings: { 'login.example.com': 'redirect' },
    });
    void h.flow.start();
    await settle();
    await h.flow.pick(hex(id(1)));
    expect(h.results).toEqual([]);
    expect(h.flow.getState()).toMatchObject({
      kind: 'password',
      busy: false,
      note: { domains: ['login.example.com'], binding: 'redirect' },
    });
  });

  it('asks the unlock first, and ends with a cancellation after 300 s', async () => {
    const h = harness(passwordAnswer(APP), { items: PASSWORD_ITEMS() });
    void h.flow.start();
    await settle();
    expect(h.flow.getState().kind).toBe('unlock');
    expect(h.assetlinks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(299_999);
    expect(h.results).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });
});

const TOTP: Field = {
  type: 'totp',
  value: {
    secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  },
};

describe('ProviderFlow: an autofill request (android.md §8, D371, CRYPTO-INV-029)', () => {
  const URL_FIELD: Field = { type: 'url', role: 'url', value: 'https://login.example.com' };
  const ITEMS = () => [
    ...PASSWORD_ITEMS(),
    view(4, login('Only a code', [TOTP, URL_FIELD])),
    view(
      5,
      login('All', [
        { type: 'text', role: 'username', value: 'eva' },
        { type: 'secret', role: 'password', value: 'pw-5' },
        TOTP,
        URL_FIELD,
      ]),
    ),
    { ...view(6, login('Trashed', [TOTP, URL_FIELD])), inTrash: true },
  ];
  const fill = (fields: string[], caller: unknown = BROWSER) => ({
    v: 1,
    id: 1,
    ok: true,
    kind: 'fill',
    caller,
    fields,
  });
  const listed = (h: ReturnType<typeof harness>) => {
    const state = h.flow.getState();
    return state.kind === 'password' ? state.logins.map((l) => l.title) : undefined;
  };
  const run = async (request: unknown, bindings: Record<string, Binding> = {}) => {
    const h = harness(request, { status: 'unlocked', items: ITEMS(), bindings });
    void h.flow.start();
    await settle();
    return h;
  };
  const code = () => totpCode(TOTP.value as TotpValue, 1_790_000_000_000);

  it('lists the logins with a value for a field asked, and hands over those values only', async () => {
    const h = await run(fill(['code']));
    expect(listed(h)).toEqual(['All', 'Only a code']);
    expect(h.flow.getState()).toMatchObject({ kind: 'password', fill: true });
    await h.flow.pick(hex(id(5)));
    expect(h.results).toEqual([{ kind: 'fill', code: await code() }]);
    expect(h.lock).toHaveBeenCalled();
  });

  it('hands over what the login has when it lacks a field asked', async () => {
    const h = await run(fill(['userName', 'password', 'code']));
    expect(listed(h)).toEqual(['All', 'Example', 'No password', 'Only a code']);
    await h.flow.pick(hex(id(1)));
    expect(h.results).toEqual([{ kind: 'fill', userName: 'ana', password: 'pw-1' }]);
  });

  it('refuses a login it did not list', async () => {
    const h = await run(fill(['code']));
    // 1 has no code, 3 is another site's, 6 is in the trash, 9 does not exist.
    for (const n of [1, 3, 6, 9]) await h.flow.pick(hex(id(n)));
    expect(h.results).toEqual([]);
    expect(h.flow.getState()).toMatchObject({ kind: 'password', note: 'not-found', busy: false });
  });

  it('gives an app a code only once the host of a URL of the login binds it', async () => {
    const unbound = await run(fill(['code'], APP));
    await unbound.flow.pick(hex(id(5)));
    expect(unbound.results).toEqual([]);
    const bound = await run(fill(['code'], APP), { 'login.example.com': 'bound' });
    await bound.flow.pick(hex(id(5)));
    expect(bound.results).toEqual([{ kind: 'fill', code: await code() }]);
  });

  it('hands nothing over when the vault locks during the pick', async () => {
    const h = await run(fill(['code']));
    const picked = h.flow.pick(hex(id(5)));
    h.set('locked');
    await picked;
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });
});

describe('ProviderFlow: a card (android.md §8, D371, CRYPTO-INV-036)', () => {
  const card = (title: string, values: Record<string, string>, tags: string[] = []): Item => ({
    templateId: 'card',
    templateVersion: 1,
    title,
    fields: Object.entries(values).map(([role, value]) => ({ type: 'text', role, value })),
    tags,
  });
  const VISA = {
    cardholder: 'ANA B',
    number: '4111 1111-1111 1234',
    expiry: '2030-05',
    cvv: '987',
    pin: '4321',
  };
  const ITEMS = () => [
    ...PASSWORD_ITEMS(),
    view(20, card('Visa', VISA)),
    view(21, card('Only a PIN', { pin: '4321' })),
    { ...view(22, card('Trashed', VISA)), inTrash: true },
    view(23, card('No CVV', { number: '12' })),
  ];
  const ALL = [
    { field: 'number' },
    { field: 'cardholder' },
    { field: 'expiry', format: 'MM/YY' },
    { field: 'cvv' },
  ];
  const run = async (fields: unknown = ALL, caller: unknown = BROWSER, status = 'unlocked') => {
    const h = harness(
      { v: 1, id: 1, ok: true, kind: 'card', caller, fields },
      { status, items: ITEMS() },
    );
    void h.flow.start();
    await settle();
    return h;
  };
  const state = (h: ReturnType<typeof harness>) => {
    const s = h.flow.getState();
    if (s.kind !== 'card') throw new Error(s.kind);
    return s;
  };
  /** The result of the card 20 for `fields`, and what its confirmation said stays empty. */
  const filled = async (...fields: object[]) => {
    const h = await run(fields);
    h.flow.askCard(hex(id(20)));
    const left = state(h).asked?.left;
    h.flow.confirmCard();
    return { result: h.results[0], left };
  };

  it('lists the cards that can fill a field asked, with no secret, and fills nothing on the tap', async () => {
    const h = await run();
    expect(state(h).cards.map((c) => c.title)).toEqual(['No CVV', 'Visa']);
    expect(JSON.stringify(state(h))).not.toMatch(/4111|987|4321|2030/);
    h.flow.askCard(hex(id(20)));
    expect(state(h).asked).toMatchObject({ card: { title: 'Visa', last4: '1234' }, left: [] });
    expect(h.results).toEqual([]);
    expect(h.lock).not.toHaveBeenCalled();
  });

  it('hands over the confirmed card once, as digits and with no PIN, then locks', async () => {
    const h = await run();
    h.flow.askCard(hex(id(20)));
    h.flow.confirmCard();
    h.flow.confirmCard();
    expect(h.results).toEqual([
      {
        kind: 'card',
        number: '4111111111111234',
        cardholder: 'ANA B',
        expiry: '05/30',
        cvv: '987',
      },
    ]);
    expect(h.lock).toHaveBeenCalled();
  });

  it('hands over the values of the fields asked only', async () => {
    expect((await filled({ field: 'cvv' })).result).toEqual({ kind: 'card', cvv: '987' });
  });

  it('hands nothing over without the confirmation of a card it lists', async () => {
    const h = await run();
    h.flow.confirmCard();
    // 1 is a login, 21 has only a PIN, 22 is in the trash, 99 does not exist.
    for (const n of [1, 21, 22, 99]) {
      h.flow.askCard(hex(id(n)));
      expect(state(h).asked).toBeUndefined();
      h.flow.confirmCard();
    }
    h.flow.askCard(hex(id(20)));
    h.flow.askCard(undefined);
    h.flow.confirmCard();
    await h.flow.pick(hex(id(1)));
    expect(h.results).toEqual([]);
  });

  it('serves an app the user confirms, with no assetlinks.json fetched', async () => {
    const h = await run([{ field: 'cvv' }], APP);
    expect(state(h).caller).toMatchObject({ kind: 'app', packageName: 'com.example.app' });
    h.flow.askCard(hex(id(20)));
    h.flow.confirmCard();
    expect(h.results).toEqual([{ kind: 'card', cvv: '987' }]);
    expect(h.assetlinks).not.toHaveBeenCalled();
  });

  it('writes an expiry in the format the field declares', async () => {
    for (const [format, expiry] of [
      ['MM/YY', '05/30'],
      ['MM/YYYY', '05/2030'],
      ['YYYY-MM', '2030-05'],
    ]) {
      expect((await filled({ field: 'expiry', format })).result).toEqual({ kind: 'card', expiry });
    }
    expect(
      (await filled({ field: 'expiryMonth', format: 'MM' }, { field: 'expiryYear', format: 'YY' }))
        .result,
    ).toEqual({ kind: 'card', expiryMonth: '05', expiryYear: '30' });
  });

  it('answers the one option of a list that is the value', async () => {
    const month = (...options: string[]) =>
      filled({ field: 'cvv' }, { field: 'expiryMonth', format: 'MM', options });
    const year = (...options: string[]) =>
      filled({ field: 'cvv' }, { field: 'expiryYear', format: 'YYYY', options });
    expect((await month('', '4', ' 5 ')).result).toMatchObject({ expiryMonth: ' 5 ' });
    expect((await year('29', '30')).result).toMatchObject({ expiryYear: '30' });
    expect((await year('2029', '2030')).result).toMatchObject({ expiryYear: '2030' });
    for (const none of [month('May', 'June'), month('5', '05'), year('2031')]) {
      expect(await none).toEqual({ result: { kind: 'card', cvv: '987' }, left: ['expiry'] });
    }
  });

  it('names a value that does not fit, and lists no card none of whose values fit', async () => {
    const { result, left } = await filled(
      { field: 'number', maxLength: 15 },
      { field: 'cvv', maxLength: 3 },
    );
    expect(result).toEqual({ kind: 'card', cvv: '987' });
    expect(left).toEqual(['number']);
    expect(state(await run([{ field: 'number', maxLength: 1 }])).cards).toEqual([]);
  });

  it('hands nothing over once the vault locks', async () => {
    const h = await run();
    h.flow.askCard(hex(id(20)));
    h.set('locked');
    h.flow.confirmCard();
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });

  it('asks for the unlock first', async () => {
    const h = await run(ALL, BROWSER, 'locked');
    expect(h.flow.getState()).toEqual({ kind: 'unlock' });
    h.flow.askCard(hex(id(20)));
    h.flow.confirmCard();
    expect(h.results).toEqual([]);
  });
});

describe('ProviderFlow: an identity (android.md §8, D371, CRYPTO-INV-036)', () => {
  const identity = (title: string, values: Record<string, string>, tags: string[] = []): Item => ({
    templateId: 'identity',
    templateVersion: 1,
    title,
    fields: Object.entries(values).map(([role, value]) => ({ type: 'text', role, value })),
    tags,
  });
  const ANA = {
    firstName: 'Ana',
    lastName: 'Braga',
    email: 'ana@example.com',
    phone: '+55 81 5555-0100',
    birthDate: '1990-05-04',
    address: 'Rua A, 1\nRecife',
  };
  const ITEMS = () => [
    ...PASSWORD_ITEMS(),
    view(30, identity('Personal', ANA)),
    view(31, identity('Only a phone', { phone: '1' })),
    { ...view(32, identity('Trashed', ANA)), inTrash: true },
    view(33, identity('Empty', {})),
  ];
  const run = async (
    fields: unknown = [{ field: 'name' }, { field: 'email' }],
    caller: unknown = BROWSER,
    status = 'unlocked',
  ) => {
    const h = harness(
      { v: 1, id: 1, ok: true, kind: 'identity', caller, fields },
      { status, items: ITEMS() },
    );
    void h.flow.start();
    await settle();
    return h;
  };
  const state = (h: ReturnType<typeof harness>) => {
    const s = h.flow.getState();
    if (s.kind !== 'identity') throw new Error(s.kind);
    return s;
  };
  /** The result of the identity 30 for `fields`, and what the list said stays empty. */
  const filled = async (...fields: object[]) => {
    const h = await run(fields);
    const { left } =
      state(h).identities.find((l) => l.identity.itemId === hex(id(30))) ?? ({} as { left?: [] });
    h.flow.pickIdentity(hex(id(30)));
    return { result: h.results[0], left };
  };

  it('lists the identities that can fill a field asked, with no value', async () => {
    const h = await run([{ field: 'phone' }, { field: 'name' }]);
    expect(state(h).identities.map((l) => l.identity.title)).toEqual(['Only a phone', 'Personal']);
    expect(JSON.stringify(state(h))).not.toMatch(/Ana|Braga|5555|1990|Recife/);
    expect(state(await run()).identities.map((l) => l.identity.title)).toEqual(['Personal']);
    expect(h.results).toEqual([]);
  });

  it('hands over the tapped identity once, for the fields asked only, then locks', async () => {
    const h = await run();
    h.flow.pickIdentity(hex(id(30)));
    h.flow.pickIdentity(hex(id(30)));
    expect(h.results).toEqual([{ kind: 'identity', name: 'Ana Braga', email: 'ana@example.com' }]);
    expect(h.lock).toHaveBeenCalled();
  });

  it('writes each value as the vault holds it', async () => {
    const asked = ['firstName', 'lastName', 'phone', 'birthDate'].map((field) => ({ field }));
    expect(await filled(...asked, { field: 'address', multiline: true })).toEqual({
      result: {
        kind: 'identity',
        firstName: 'Ana',
        lastName: 'Braga',
        phone: '+55 81 5555-0100',
        birthDate: '1990-05-04',
        address: 'Rua A, 1\nRecife',
      },
      left: [],
    });
  });

  it('writes an address of one line, and a name with one part, wherever they fit', async () => {
    const h = harness(
      {
        v: 1,
        id: 1,
        ok: true,
        kind: 'identity',
        caller: BROWSER,
        fields: [{ field: 'name' }, { field: 'address' }, { field: 'addressLine1' }],
      },
      {
        status: 'unlocked',
        items: [view(40, identity('Home', { lastName: 'Braga', address: 'Rua A, 1' }))],
      },
    );
    void h.flow.start();
    await settle();
    h.flow.pickIdentity(hex(id(40)));
    expect(h.results).toEqual([
      { kind: 'identity', name: 'Braga', address: 'Rua A, 1', addressLine1: 'Rua A, 1' },
    ]);
  });

  it('names before the tap a value that does not fit, and never writes it', async () => {
    expect(
      await filled(
        { field: 'email' },
        { field: 'name', maxLength: 8 },
        { field: 'address' },
        { field: 'addressLine1' },
      ),
    ).toEqual({
      result: { kind: 'identity', email: 'ana@example.com' },
      left: ['firstName', 'lastName', 'address'],
    });
    const none = await run([{ field: 'address' }]);
    expect(state(none).identities).toEqual([]);
    none.flow.pickIdentity(hex(id(30)));
    expect(none.results).toEqual([]);
  });

  it('hands nothing over for an identity it did not list', async () => {
    const h = await run();
    // 1 is a login, 31 has only a phone, 32 is in the trash, 33 is empty, 99 does not exist.
    for (const n of [1, 31, 32, 33, 99]) h.flow.pickIdentity(hex(id(n)));
    h.flow.askCard(hex(id(30)));
    h.flow.confirmCard();
    await h.flow.pick(hex(id(30)));
    expect(h.results).toEqual([]);
  });

  it('serves an app the window names, with no assetlinks.json fetched', async () => {
    const h = await run([{ field: 'email' }], APP);
    expect(state(h).caller).toMatchObject({ kind: 'app', packageName: 'com.example.app' });
    h.flow.pickIdentity(hex(id(30)));
    expect(h.results).toEqual([{ kind: 'identity', email: 'ana@example.com' }]);
    expect(h.assetlinks).not.toHaveBeenCalled();
  });

  it('asks for the unlock first, and hands nothing over once the vault locks', async () => {
    const locked = await run(undefined, BROWSER, 'locked');
    expect(locked.flow.getState()).toEqual({ kind: 'unlock' });
    locked.flow.pickIdentity(hex(id(30)));
    expect(locked.results).toEqual([]);
    const h = await run();
    h.set('locked');
    h.flow.pickIdentity(hex(id(30)));
    expect(h.results).toEqual([{ kind: 'cancelled' }]);
  });
});

describe('ProviderFlow: a login to save (android.md §8, D372, D375, CRYPTO-INV-037)', () => {
  const URL_FIELD: Field = { type: 'url', role: 'url', value: ORIGIN };
  const saved = (n: number, userName: string, password: string, url: Field = URL_FIELD) =>
    view(
      n,
      login(`Login ${String(n)}`, [
        { type: 'text', role: 'username', value: userName },
        { type: 'secret', role: 'password', value: password },
        url,
      ]),
    );
  const save = (extra: object = { login: { userName: 'ana', password: 'typed' } }) => ({
    v: 1,
    id: 1,
    ok: true,
    kind: 'save',
    caller: BROWSER,
    ...extra,
  });
  const run = async (
    items: ItemView[] = [],
    request: unknown = save(),
    options: { status?: string; writable?: boolean } = {},
  ) => {
    const h = harness(request, { status: 'unlocked', items, ...options });
    void h.flow.start();
    await settle();
    return h;
  };
  const updateItemOf = (session: VaultSession) =>
    (session as unknown as { updateItem: ReturnType<typeof vi.fn> }).updateItem;
  const written = (h: ReturnType<typeof harness>) =>
    createItemOf(h.session).mock.calls.length + updateItemOf(h.session).mock.calls.length;

  it('asks for the unlock, then shows the site and where the login goes, and writes nothing yet', async () => {
    const h = await run([], save(), { status: 'locked' });
    expect(h.flow.getState()).toEqual({ kind: 'unlock' });
    expect(h.flow.revealed()).toBeUndefined();
    h.set('unlocked');
    const state = h.flow.getState();
    expect(state).toMatchObject({
      kind: 'save',
      offer: { site: 'login.example.com', userName: 'ana', items: [], suggested: 'new' },
      busy: false,
    });
    expect(JSON.stringify(state)).not.toContain('typed');
    expect(h.flow.revealed()).toBe('typed');
    expect(written(h)).toBe(0);
  });

  it('saves a new login once, with the page’s origin and the user name confirmed', async () => {
    const h = await run();
    const first = h.flow.save({ userName: 'ana.lima' });
    await h.flow.save({ userName: 'ana.lima' });
    await first;
    expect(createItemOf(h.session).mock.calls).toEqual([
      [
        {
          templateId: 'login',
          templateVersion: 1,
          title: 'login.example.com',
          fields: [
            { type: 'text', role: 'username', value: 'ana.lima' },
            { type: 'secret', role: 'password', value: 'typed' },
            { type: 'url', role: 'url', value: ORIGIN },
          ],
          tags: [],
        },
      ],
    ]);
    expect(h.results).toEqual([{ kind: 'saved' }]);
    expect(h.lock).toHaveBeenCalled();
    expect(h.flow.revealed()).toBeUndefined();
  });

  it('suggests the login of that user name, and changes its password alone', async () => {
    const h = await run([saved(1, 'ana', 'old'), saved(2, 'eva', 'x')]);
    expect(h.flow.getState()).toMatchObject({ offer: { suggested: hex(id(1)) } });
    await h.flow.save({ itemId: hex(id(1)) });
    const [[target, input]] = updateItemOf(h.session).mock.calls as [[Uint8Array, ItemInput]];
    expect(target).toEqual(id(1));
    expect(input.fields.map((f) => f.value)).toEqual(['ana', 'typed', ORIGIN]);
    expect(createItemOf(h.session)).not.toHaveBeenCalled();
  });

  it('never lists nor writes a login of another site, or one in the trash', async () => {
    const other: Field = { type: 'url', role: 'url', value: 'https://other.example' };
    const h = await run([
      saved(1, 'ana', 'old', other),
      { ...saved(2, 'ana', 'old'), inTrash: true },
    ]);
    expect(h.flow.getState()).toMatchObject({ offer: { items: [], suggested: 'new' } });
    for (const n of [1, 2, 9]) await h.flow.save({ itemId: hex(id(n)) });
    expect(written(h)).toBe(0);
    expect(h.results).toEqual([]);
    expect(h.flow.getState()).toMatchObject({ kind: 'save', busy: false, failed: true });
  });

  it('says why it saves nothing: already saved, or a read-only vault', async () => {
    const already = await run([saved(1, 'ana', 'typed')]);
    expect(already.flow.getState()).toMatchObject({ kind: 'not-saved', why: 'saved' });
    const readOnly = await run([], save(), { writable: false });
    expect(readOnly.flow.getState()).toMatchObject({ kind: 'not-saved', why: 'read-only' });
    for (const h of [already, readOnly]) {
      await h.flow.save({ userName: 'ana' });
      h.flow.choose({ choice: 'cancel' });
      expect(written(h)).toBe(0);
      expect(h.results).toEqual([{ kind: 'cancelled' }]);
    }
  });

  it('says there is no telling the new password with no unlock asked', async () => {
    for (const problem of ['unclear', 'no-login']) {
      const h = await run([], save({ problem }), { status: 'locked' });
      expect(h.flow.getState()).toMatchObject({ kind: 'not-saved', why: problem });
      h.set('unlocked');
      expect(h.flow.getState()).toMatchObject({ kind: 'not-saved', why: problem });
    }
  });

  it('saves nothing after Cancel, a lock or the end of the time', async () => {
    const cancelled = await run();
    cancelled.flow.choose({ choice: 'cancel' });
    const locked = await run();
    locked.set('locked');
    const late = await run();
    await vi.advanceTimersByTimeAsync(300_000);
    for (const h of [cancelled, locked, late]) {
      await h.flow.save({ userName: 'ana' });
      expect(h.flow.revealed()).toBeUndefined();
      expect(written(h)).toBe(0);
      expect(h.results).toEqual([{ kind: 'cancelled' }]);
    }
  });

  it('keeps the question when the write fails, for another try', async () => {
    const h = await run();
    createItemOf(h.session).mockRejectedValueOnce(new Error('storage'));
    await h.flow.save({ userName: 'ana' });
    expect(h.flow.getState()).toMatchObject({ kind: 'save', busy: false, failed: true });
    await h.flow.save({ userName: 'ana' });
    expect(h.results).toEqual([{ kind: 'saved' }]);
  });

  it('serves no app', async () => {
    const h = await run([], { ...save(), caller: APP });
    expect(h.results).toEqual([{ kind: 'error', name: 'NotAllowedError' }]);
  });
});
