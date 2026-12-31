import { describe, expect, it } from 'vitest';

import { toBase64url } from '../extension/passkey-options';
import { type PasskeyResult } from '../extension/rpc';
import {
  type ProviderRequest,
  apkKeyHashOrigin,
  bindableDomain,
  parseProviderRequest,
  pickOptions,
  providerResult,
} from './android-provider';

const HASH = Uint8Array.from({ length: 32 }, (_, i) => i);
const CHALLENGE = toBase64url(Uint8Array.from({ length: 32 }, (_, i) => 255 - i));
const ORIGIN = 'https://webauthn.io';
const BROWSER = { kind: 'browser', origin: ORIGIN, packageName: 'com.android.chrome' };

/** A WebAuthn options JSON as Chrome passes it, keys the provider drops included. */
const CREATE_JSON = {
  rp: { id: 'webauthn.io', name: 'WebAuthn.io' },
  user: { id: toBase64url(Uint8Array.of(1, 2, 3)), name: 'ana', displayName: 'Ana' },
  challenge: CHALLENGE,
  pubKeyCredParams: [
    { type: 'public-key', alg: -8 },
    { type: 'public-key', alg: -7 },
  ],
  timeout: 60000,
  excludeCredentials: [
    { type: 'public-key', id: toBase64url(Uint8Array.of(9)), transports: ['internal'] },
  ],
  authenticatorSelection: {
    authenticatorAttachment: 'platform',
    residentKey: 'required',
    requireResidentKey: true,
    userVerification: 'preferred',
  },
  attestation: 'none',
  hints: ['client-device'],
  extensions: { credProps: true, prf: {} },
};

const GET_JSON = {
  challenge: CHALLENGE,
  rpId: 'webauthn.io',
  timeout: 60000,
  allowCredentials: [
    { type: 'public-key', id: toBase64url(Uint8Array.of(9)), transports: ['hybrid'] },
  ],
  userVerification: 'preferred',
  extensions: { prf: {} },
};

function answer(fields: Record<string, unknown>): Record<string, unknown> {
  return { v: 1, id: 1, ok: true, ...fields };
}

const CERT = 'ab'.repeat(32);
const APP = { kind: 'app', packageName: 'com.example.app', certSha256: [CERT] };

/** The request's passkey call, or a failed test. */
function passkey(request: ProviderRequest | undefined) {
  if (request?.kind !== 'passkey') throw new Error('not a passkey request');
  return request;
}

const appAnswer = (kind: 'get' | 'create', options: unknown, patch: Record<string, unknown> = {}) =>
  answer({ kind, caller: APP, requestJson: JSON.stringify(options), ...patch });

const createAnswer = (patch: Record<string, unknown> = {}) =>
  answer({
    kind: 'create',
    caller: BROWSER,
    requestJson: JSON.stringify(CREATE_JSON),
    clientDataHash: toBase64url(HASH),
    ...patch,
  });

describe('pickOptions (android.md §7.7, D301)', () => {
  it('copies only the keys of extension.md §7.7, each credential reduced to {type, id}', () => {
    expect(pickOptions('create', CREATE_JSON)).toEqual({
      rp: { id: 'webauthn.io', name: 'WebAuthn.io' },
      user: CREATE_JSON.user,
      challenge: CHALLENGE,
      pubKeyCredParams: CREATE_JSON.pubKeyCredParams,
      timeout: 60000,
      excludeCredentials: [{ type: 'public-key', id: toBase64url(Uint8Array.of(9)) }],
      authenticatorSelection: { authenticatorAttachment: 'platform' },
      extensions: { credProps: true },
    });
    expect(pickOptions('get', GET_JSON)).toEqual({
      challenge: CHALLENGE,
      rpId: 'webauthn.io',
      timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: toBase64url(Uint8Array.of(9)) }],
    });
  });

  it('leaves out an absent key rather than writing it as undefined', () => {
    expect(pickOptions('get', { challenge: CHALLENGE })).toEqual({ challenge: CHALLENGE });
    expect(Object.keys(pickOptions('get', { challenge: CHALLENGE }) as object)).toEqual([
      'challenge',
    ]);
  });

  it('passes a value of the wrong shape through, for the checks to refuse', () => {
    expect(pickOptions('get', { challenge: 7, allowCredentials: 'x' })).toEqual({
      challenge: 7,
      allowCredentials: 'x',
    });
    expect(pickOptions('get', [])).toBeUndefined();
    expect(pickOptions('create', null)).toBeUndefined();
  });
});

describe('parseProviderRequest (android.md §7.7, D301)', () => {
  it('takes a privileged browser’s create with its origin and clientDataHash', () => {
    const request = passkey(parseProviderRequest(createAnswer()));
    expect(request.caller).toEqual(BROWSER);
    expect(request).toMatchObject({ clientDataHash: HASH });
    expect(request.call.kind).toBe('create');
    expect(request.call.origin).toBe(ORIGIN);
    expect(request.call.topOrigin).toBe(ORIGIN);
    expect(request.call.options).toMatchObject({ rp: { id: 'webauthn.io' }, timeout: 60000 });
  });

  it('takes a get', () => {
    const request = passkey(
      parseProviderRequest(createAnswer({ kind: 'get', requestJson: JSON.stringify(GET_JSON) })),
    );
    expect(request.call.kind).toBe('get');
    expect(request.call.options).toMatchObject({ rpId: 'webauthn.io' });
  });

  it('refuses a missing, an unknown or a mistyped key', () => {
    const withoutHash = Object.fromEntries(
      Object.entries(createAnswer()).filter(([k]) => k !== 'clientDataHash'),
    );
    expect(parseProviderRequest(withoutHash)).toBeUndefined();
    expect(parseProviderRequest(createAnswer({ extra: 1 }))).toBeUndefined();
    expect(parseProviderRequest(createAnswer({ kind: 'delete' }))).toBeUndefined();
    expect(parseProviderRequest(createAnswer({ requestJson: CREATE_JSON }))).toBeUndefined();
  });

  it('refuses a clientDataHash that is not 32 bytes of canonical base64url', () => {
    for (const hash of [
      toBase64url(HASH.subarray(1)),
      toBase64url(new Uint8Array(33)),
      `${toBase64url(HASH)}=`,
      toBase64url(HASH).replace(/.$/, '+'),
      32,
    ]) {
      expect(parseProviderRequest(createAnswer({ clientDataHash: hash }))).toBeUndefined();
    }
  });

  it('refuses a caller that is neither a privileged browser with an https origin nor an app', () => {
    const callers: unknown[] = [
      { ...BROWSER, origin: 'http://webauthn.io' },
      { ...BROWSER, origin: 'https://webauthn.io/' },
      { ...BROWSER, origin: 'https://webauthn.io/path' },
      { ...BROWSER, origin: 'null' },
      { ...BROWSER, packageName: '' },
      { ...BROWSER, extra: true },
      { kind: 'browser', origin: ORIGIN },
      'browser',
    ];
    for (const caller of callers) {
      expect(parseProviderRequest(createAnswer({ caller }))).toBeUndefined();
    }
  });

  it('refuses options JSON that does not parse, is too long, or fails the checks', () => {
    expect(parseProviderRequest(createAnswer({ requestJson: '{' }))).toBeUndefined();
    expect(parseProviderRequest(createAnswer({ requestJson: '[]' }))).toBeUndefined();
    const long = JSON.stringify({ ...CREATE_JSON, padding: 'x'.repeat(65536) });
    expect(parseProviderRequest(createAnswer({ requestJson: long }))).toBeUndefined();
    const shortChallenge = JSON.stringify({
      ...CREATE_JSON,
      challenge: toBase64url(new Uint8Array(8)),
    });
    expect(parseProviderRequest(createAnswer({ requestJson: shortChallenge }))).toBeUndefined();
    const noUser = JSON.stringify({ ...CREATE_JSON, user: undefined });
    expect(parseProviderRequest(createAnswer({ requestJson: noUser }))).toBeUndefined();
    // A get's options under a create.
    expect(
      parseProviderRequest(createAnswer({ requestJson: JSON.stringify(GET_JSON) })),
    ).toBeUndefined();
  });
});

describe('parseProviderRequest: an app (android.md §7.3, §7.5, D303)', () => {
  it('takes an app’s get and create at https://<rpId>, with its android:apk-key-hash origin', () => {
    const get = passkey(parseProviderRequest(appAnswer('get', GET_JSON)));
    expect(get.caller).toEqual({ kind: 'app', packageName: 'com.example.app', certSha256: CERT });
    expect(get.call.origin).toBe('https://webauthn.io');
    expect(get.call.topOrigin).toBe('https://webauthn.io');
    expect(get).toMatchObject({ clientOrigin: apkKeyHashOrigin(CERT) });
    expect(get).not.toHaveProperty('clientDataHash');
    const create = passkey(parseProviderRequest(appAnswer('create', CREATE_JSON)));
    expect(create.call.origin).toBe('https://webauthn.io');
  });

  it('writes the origin as base64url of the certificate’s SHA-256', () => {
    expect(apkKeyHashOrigin('00'.repeat(31) + 'ff')).toBe(
      `android:apk-key-hash:${toBase64url(Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 255 : 0)))}`,
    );
  });

  it('refuses an app’s request with a clientDataHash, or without an rpId', () => {
    expect(
      parseProviderRequest(appAnswer('get', GET_JSON, { clientDataHash: toBase64url(HASH) })),
    ).toBeUndefined();
    const noRpId = Object.fromEntries(Object.entries(GET_JSON).filter(([k]) => k !== 'rpId'));
    expect(parseProviderRequest(appAnswer('get', noRpId))).toBeUndefined();
    const noRp = { ...CREATE_JSON, rp: { name: 'WebAuthn.io' } };
    expect(parseProviderRequest(appAnswer('create', noRp))).toBeUndefined();
  });

  it('refuses an rpId that is not a registrable host name (D303)', () => {
    for (const rpId of [
      'com',
      'localhost',
      '1.2.3.4',
      'WebAuthn.io',
      'web_authn.io',
      'co.uk',
      'a..io',
    ]) {
      expect(parseProviderRequest(appAnswer('get', { ...GET_JSON, rpId }))).toBeUndefined();
    }
  });

  it('refuses an app with no signer, two, or a malformed one (D303)', () => {
    for (const certSha256 of [[], [CERT, 'cd'.repeat(32)], ['AB'.repeat(32)], ['ab'], CERT]) {
      const caller = { ...APP, certSha256 };
      expect(
        parseProviderRequest(
          answer({ kind: 'get', caller, requestJson: JSON.stringify(GET_JSON) }),
        ),
      ).toBeUndefined();
    }
    expect(
      parseProviderRequest(
        answer({ kind: 'get', caller: { ...APP, x: 1 }, requestJson: JSON.stringify(GET_JSON) }),
      ),
    ).toBeUndefined();
  });
});

describe('parseProviderRequest: a password (android.md §7.6, D303)', () => {
  it('takes a password request from a browser or an app, with no other key', () => {
    expect(parseProviderRequest(answer({ kind: 'password', caller: BROWSER }))).toEqual({
      kind: 'password',
      caller: BROWSER,
    });
    expect(parseProviderRequest(answer({ kind: 'password', caller: APP }))).toEqual({
      kind: 'password',
      caller: { ...APP, certSha256: CERT },
    });
    expect(
      parseProviderRequest(answer({ kind: 'password', caller: APP, requestJson: '{}' })),
    ).toBeUndefined();
    expect(
      parseProviderRequest(
        answer({ kind: 'password', caller: BROWSER, clientDataHash: toBase64url(HASH) }),
      ),
    ).toBeUndefined();
  });
});

describe('parseProviderRequest: a fill (android.md §8, D371)', () => {
  it('takes the fields the shell found, each known and once, and no other key', () => {
    const fill = (fields: unknown, extra = {}) =>
      parseProviderRequest(answer({ kind: 'fill', caller: BROWSER, fields, ...extra }));
    expect(fill(['password', 'code'])).toEqual({
      kind: 'fill',
      caller: BROWSER,
      fields: ['password', 'code'],
    });
    for (const bad of [undefined, [], 'code', ['pin'], ['code', 'pin'], ['code', 'code'], [1]]) {
      expect(fill(bad)).toBeUndefined();
    }
    expect(fill(['code'], { requestJson: '{}' })).toBeUndefined();
  });
});

describe('parseProviderRequest: a card (android.md §8, D371, CRYPTO-INV-036)', () => {
  const card = (fields: unknown, extra = {}) =>
    parseProviderRequest(answer({ kind: 'card', caller: BROWSER, fields, ...extra }));

  it('takes the fields the shell found, with what each takes', () => {
    const fields = [
      { field: 'number', maxLength: 19 },
      { field: 'expiry', format: 'MM/YYYY' },
      { field: 'expiryMonth', format: 'MM', options: ['Month', '01'] },
    ];
    expect(card(fields)).toEqual({ kind: 'card', caller: BROWSER, fields });
  });

  it('refuses an unknown, repeated or malformed field, and any other key', () => {
    for (const bad of [
      undefined,
      [],
      'number',
      ['number'],
      [{ field: 'pin' }],
      [{ field: 'password' }],
      [{ field: 'toString' }],
      [{ field: 'number' }, { field: 'number' }],
      [{ field: 'number' }, { field: 'pin' }],
      [{ field: 'number', value: '1' }],
      [{ field: 'number', format: 'MM' }],
      [{ field: 'expiry' }],
      [{ field: 'expiry', format: 'YY' }],
      [{ field: 'cvv', maxLength: -1 }],
      [{ field: 'cvv', maxLength: '4' }],
      [{ field: 'cardholder', multiline: true }],
      [{ field: 'name' }],
      [{ field: 'cvv', options: [] }],
      [{ field: 'cvv', options: [1] }],
      [{ field: 'cvv', options: ['x'.repeat(201)] }],
      [{ field: 'cvv', options: Array.from({ length: 201 }, String) }],
    ]) {
      expect(card(bad)).toBeUndefined();
    }
    expect(card([{ field: 'number' }], { requestJson: '{}' })).toBeUndefined();
  });
});

describe('parseProviderRequest: an identity (android.md §8, D371, CRYPTO-INV-036)', () => {
  const identity = (fields: unknown, extra = {}) =>
    parseProviderRequest(answer({ kind: 'identity', caller: BROWSER, fields, ...extra }));

  it('takes the fields the shell found, with what each takes', () => {
    const fields = [
      { field: 'name', maxLength: 40 },
      { field: 'phone', options: ['1', '2'] },
      { field: 'address', multiline: true },
      { field: 'addressLine1' },
    ];
    expect(identity(fields)).toEqual({ kind: 'identity', caller: BROWSER, fields });
  });

  it('refuses an unknown, repeated or malformed field, and any other key', () => {
    for (const bad of [
      undefined,
      [],
      ['name'],
      [{ field: 'number' }],
      [{ field: 'password' }],
      [{ field: 'name' }, { field: 'name' }],
      [{ field: 'name' }, { field: 'cvv' }],
      [{ field: 'birthDate', format: 'MM' }],
      [{ field: 'name', multiline: true }],
      [{ field: 'addressLine1', multiline: true }],
      [{ field: 'address', multiline: false }],
      [{ field: 'address', lines: 2 }],
      [{ field: 'name', maxLength: -1 }],
      [{ field: 'name', options: [] }],
    ]) {
      expect(identity(bad)).toBeUndefined();
    }
    expect(identity([{ field: 'name' }], { requestJson: '{}' })).toBeUndefined();
  });
});

describe('bindableDomain (android.md §7.4, D303)', () => {
  it('takes a lowercase host name under a registrable domain, nothing else', () => {
    for (const ok of ['example.com', 'login.example.co.uk', 'a-b.example.com']) {
      expect(bindableDomain(ok)).toBe(true);
    }
    for (const bad of [
      'com',
      'co.uk',
      'localhost',
      '1.2.3.4',
      'Example.com',
      '-a.example.com',
      'example.com.',
      'exämple.com',
      'example.com:443',
      `${'a'.repeat(64)}.com`,
      '',
    ]) {
      expect(bindableDomain(bad)).toBe(false);
    }
  });
});

describe('providerResult (android.md §7.7, D301)', () => {
  const asserted: PasskeyResult = {
    kind: 'asserted',
    id: 'aWQ',
    clientDataJSON: 'Y2Q',
    authenticatorData: 'YWQ',
    signature: 'c2ln',
    userHandle: 'dWg',
  };
  const created: PasskeyResult = {
    kind: 'created',
    id: 'aWQ',
    clientDataJSON: 'Y2Q',
    attestationObject: 'YW8',
    authenticatorData: 'YWQ',
    publicKey: 'cGs',
    publicKeyAlgorithm: -7,
  };

  it('leaves clientDataJSON out for a privileged browser, which writes its own', () => {
    const without = (r: PasskeyResult) =>
      Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'clientDataJSON'));
    expect(providerResult(asserted)).toEqual(without(asserted));
    expect(providerResult(created)).toEqual(without(created));
    expect(providerResult(asserted)).not.toHaveProperty('clientDataJSON');
  });

  it('keeps clientDataJSON for an app, which gets the window’s (D303)', () => {
    const app = { kind: 'app', packageName: 'com.example.app', certSha256: CERT } as const;
    expect(providerResult(asserted, app)).toEqual(asserted);
    expect(providerResult(created, app)).toEqual(created);
  });

  it('passes a password as it is', () => {
    const password = { kind: 'password', userName: 'ana', password: 'pw' } as const;
    expect(providerResult(password)).toEqual(password);
  });

  it('passes errors, a cancellation and another authenticator as they are', () => {
    expect(providerResult({ kind: 'error', name: 'InvalidStateError' })).toEqual({
      kind: 'error',
      name: 'InvalidStateError',
    });
    expect(providerResult({ kind: 'cancelled' })).toEqual({ kind: 'cancelled' });
    expect(providerResult({ kind: 'browser' })).toEqual({ kind: 'browser' });
  });
});

describe('parseProviderRequest: a save (android.md §8, D372, D375, CRYPTO-INV-037)', () => {
  const save = (extra: object, caller: unknown = BROWSER) =>
    parseProviderRequest(answer({ kind: 'save', caller, ...extra }));
  const login = { userName: 'ana', password: 'pw' };

  it('takes a site’s login, or why there is none', () => {
    expect(save({ login })).toEqual({ kind: 'save', caller: BROWSER, typed: login });
    expect(save({ login: { userName: '', password: 'pw' } })).toMatchObject({
      typed: { userName: '', password: 'pw' },
    });
    for (const problem of ['unclear', 'no-login']) {
      expect(save({ problem })).toEqual({ kind: 'save', caller: BROWSER, typed: problem });
    }
  });

  it('refuses an app’s, and any other shape', () => {
    const app = { kind: 'app', packageName: 'com.example.app', certSha256: ['ab'.repeat(32)] };
    expect(save({ login }, app)).toBeUndefined();
    for (const bad of [
      {},
      { login, problem: 'unclear' },
      { problem: 'other' },
      { login, fields: ['password'] },
      { login: 'pw' },
      { login: { password: 'pw' } },
      { login: { ...login, origin: 'https://evil.example' } },
      { login: { userName: 'ana', password: '' } },
      { login: { userName: 'ana', password: 1 } },
      { login: { userName: 'ana', password: 'p'.repeat(4097) } },
    ]) {
      expect(save(bad)).toBeUndefined();
    }
  });
});
