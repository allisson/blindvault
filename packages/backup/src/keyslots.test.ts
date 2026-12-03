import {
  KeyWipedError,
  Keyring,
  deriveRecoveryKeys,
  generateKey,
  generateRecoveryPhrase,
  initCrypto,
  normalizePassword,
  randomBytes,
} from '@blindvault/crypto';
import { beforeAll, describe, expect, it } from 'vitest';

import { BackupRejectedError } from './errors';
import {
  EXPORT_KDF,
  type ParsedBackup,
  type RecoveryKeyslot,
  openBackup,
  parseBackup,
  sealBackup,
} from './format';
import {
  createPasswordKeyslot,
  createRecoveryKeyslot,
  openPasswordKeyslot,
  openRecoveryKeyslot,
} from './keyslots';
import { concat, fromBase64, fromHex, validFile, vectorKdf, vectors } from './test-helpers';

beforeAll(initCrypto);

const PASSWORD = vectors.inputs.exportPassword;

function vectorPhrase(keyring: Keyring) {
  return deriveRecoveryKeys(keyring, keyring.adopt(fromHex(vectors.inputs.phraseEntropy)));
}

async function reason(fn: () => unknown): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof BackupRejectedError) return error.reason;
    throw error;
  }
  throw new Error('accepted');
}

function withRecovery(parsed: ParsedBackup, slot: RecoveryKeyslot): ParsedBackup['header'] {
  return { ...parsed.header, keyslots: [slot] };
}

function flip(bytes: Uint8Array, at: number): Uint8Array {
  const out = bytes.slice();
  out[at] = (out[at] ?? 0) ^ 1;
  return out;
}

describe('recovery keyslot (backup-format.md §3, D16, D337)', () => {
  it.each(vectors.valid.map((v) => [v.case, v] as const))(
    'opens the vector file with %s by the Recovery Phrase',
    async (_, v) => {
      const keyring = new Keyring();
      const parsed = await parseBackup(fromBase64(v.file));
      const fileKey = openRecoveryKeyslot(keyring, parsed.header, vectorPhrase(keyring));
      expect((await openBackup(keyring, fileKey, parsed)).records).toHaveLength(v.meta.recordCount);
    },
  );

  it.each(['bothKeyslots', 'x25519Recovery'])(
    'fails the %s file with one error for another phrase',
    async (name) => {
      const keyring = new Keyring();
      const parsed = await parseBackup(validFile(name));
      const other = deriveRecoveryKeys(keyring, generateRecoveryPhrase(keyring).entropy);
      const before = keyring.size;
      expect(await reason(() => openRecoveryKeyslot(keyring, parsed.header, other))).toBe(
        'wrong-secret',
      );
      expect(keyring.size).toBe(before);
    },
  );

  it('fails with the same error for a changed byte of either kind of keyslot', async () => {
    const keyring = new Keyring();
    const xwing = await parseBackup(validFile('bothKeyslots'));
    const x25519 = await parseBackup(validFile('x25519Recovery'));
    const [a] = xwing.header.keyslots;
    const [b] = x25519.header.keyslots;
    if (a.kind !== 'xwing' || b.kind !== 'x25519') throw new Error('vector kinds');
    const tampered = [
      withRecovery(xwing, { ...a, kem: flip(a.kem, 50) }),
      withRecovery(xwing, { ...a, kem: flip(a.kem, 1110) }),
      withRecovery(xwing, { ...a, wrap: { ...a.wrap, c: flip(a.wrap.c, 3) } }),
      withRecovery(xwing, { ...a, wrap: { ...a.wrap, n: flip(a.wrap.n, 3) } }),
      withRecovery(x25519, { ...b, sealed: flip(b.sealed, 50) }),
    ];
    for (const header of tampered) {
      expect(await reason(() => openRecoveryKeyslot(keyring, header, vectorPhrase(keyring)))).toBe(
        'wrong-secret',
      );
    }
  });

  it.each(vectors.rejectRecoveryKeyslot.map((v) => [v.case, v] as const))(
    'refuses %s as a wrong secret, keeping no key',
    async (_, v) => {
      const keyring = new Keyring();
      const parsed = await parseBackup(fromBase64(v.file));
      const keys = vectorPhrase(keyring);
      const before = keyring.size;
      expect(await reason(() => openRecoveryKeyslot(keyring, parsed.header, keys))).toBe(v.reason);
      expect(keyring.size).toBe(before);
    },
  );

  it('reports a released keyslot secret key as such, not as a wrong phrase', async () => {
    const keyring = new Keyring();
    const xwing = await parseBackup(validFile('bothKeyslots'));
    const x25519 = await parseBackup(validFile('x25519Recovery'));
    const keys = vectorPhrase(keyring);
    keyring.release(keys.keyslotXWingSecretKey);
    expect(() => openRecoveryKeyslot(keyring, xwing.header, keys)).toThrow(KeyWipedError);
    // Each kind uses its own key: the X25519 keyslot still opens.
    expect(() => openRecoveryKeyslot(keyring, x25519.header, keys)).not.toThrow();
    keyring.release(keys.keyslotPrivateKey);
    expect(() => openRecoveryKeyslot(keyring, x25519.header, keys)).toThrow(KeyWipedError);
  });

  it.each(['xwing', 'x25519'] as const)(
    'is made from the %s public key alone, and opens with the phrase',
    async (kind) => {
      const keyring = new Keyring();
      const phrase = generateRecoveryPhrase(keyring);
      const keys = deriveRecoveryKeys(keyring, phrase.entropy);
      const fileKey = generateKey(keyring);
      const slot = createRecoveryKeyslot(
        fileKey,
        kind === 'xwing'
          ? { kind, publicKey: keys.keyslotXWingPublicKey }
          : { kind, publicKey: keys.keyslotPublicKey },
      );
      expect(slot).toMatchObject({ type: 'recovery', kind });
      if (slot.kind === 'xwing') {
        expect(slot.kem).toHaveLength(1120);
        expect(slot.wrap.c).toHaveLength(48);
      } else {
        expect(slot.sealed).toHaveLength(80);
      }
      const header = {
        phraseId: randomBytes(16),
        phraseCreatedAt: 1,
        keyslots: [slot] as const,
        stream: new Uint8Array(24),
      };
      const opened = openRecoveryKeyslot(keyring, header, keys);
      const parts = await sealBackup(
        fileKey,
        header,
        { vaultId: randomBytes(16), exportedAt: 1, masterKey: generateKey(keyring) },
        [],
        [],
      );
      const parsed = await parseBackup(concat(parts));
      expect(parsed.header.keyslots[0]).toEqual(slot);
      expect((await openBackup(keyring, opened, parsed)).records).toEqual([]);
    },
  );
});

describe('password keyslot (backup-format.md §3, §4, D36, D78)', () => {
  it('opens the vector file by the export password, at the export parameters', async () => {
    const keyring = new Keyring();
    const kdf = vectorKdf();
    const parsed = await parseBackup(validFile('bothKeyslots'));
    const password = normalizePassword(PASSWORD);
    const fileKey = await openPasswordKeyslot(keyring, kdf.port(), parsed.header, password);
    // Only the file key is left: the KEK is released once the file key is out.
    expect(keyring.size).toBe(1);
    expect((await openBackup(keyring, fileKey, parsed)).records).toHaveLength(3);
    expect(password.every((b) => b === 0)).toBe(true);
    expect(kdf.requests).toHaveLength(1);
    expect(kdf.requests[0]).toMatchObject({ op: 'derive', params: EXPORT_KDF });
  });

  it('fails with one error for a wrong password', async () => {
    const keyring = new Keyring();
    const parsed = await parseBackup(validFile('bothKeyslots'));
    const password = normalizePassword('another password entirely');
    expect(
      await reason(() => openPasswordKeyslot(keyring, vectorKdf().port(), parsed.header, password)),
    ).toBe('wrong-secret');
    expect(keyring.size).toBe(0);
  });

  it('keeps no file key when the vault locks during the derivation', async () => {
    const keyring = new Keyring();
    const parsed = await parseBackup(validFile('bothKeyslots'));
    const kdf = vectorKdf(() => {
      keyring.wipeAll();
    });
    await expect(
      openPasswordKeyslot(keyring, kdf.port(), parsed.header, normalizePassword(PASSWORD)),
    ).rejects.toThrow(KeyWipedError);
    expect(keyring.size).toBe(0);
  });

  it('says when the file has no password keyslot, deriving nothing', async () => {
    const keyring = new Keyring();
    const kdf = vectorKdf();
    const parsed = await parseBackup(validFile('recoveryOnly'));
    const password = normalizePassword(PASSWORD);
    expect(
      await reason(() => openPasswordKeyslot(keyring, kdf.port(), parsed.header, password)),
    ).toBe('no-password-keyslot');
    expect(kdf.requests).toHaveLength(0);
    expect(password.every((b) => b === 0)).toBe(true);
  });

  it.each(vectors.rejectPasswordKeyslot.map((v) => [v.case, v] as const))(
    'refuses %s before Argon2id runs',
    async (_, v) => {
      const keyring = new Keyring();
      const kdf = vectorKdf();
      const parsed = await parseBackup(fromBase64(v.file));
      const password = normalizePassword(PASSWORD);
      expect(
        await reason(() => openPasswordKeyslot(keyring, kdf.port(), parsed.header, password)),
      ).toBe(v.reason);
      expect(kdf.requests).toHaveLength(0);
      expect(password.every((b) => b === 0)).toBe(true);
      // The recovery keyslot of the same file still opens.
      expect(() =>
        openRecoveryKeyslot(keyring, parsed.header, vectorPhrase(keyring)),
      ).not.toThrow();
    },
  );

  it('is made at the export parameters with a new salt, and opens with the same password', async () => {
    const keyring = new Keyring();
    const kdf = vectorKdf();
    const fileKey = generateKey(keyring);
    const before = keyring.size;
    const a = await createPasswordKeyslot(
      keyring,
      kdf.port(),
      fileKey,
      normalizePassword('pw one'),
    );
    const b = await createPasswordKeyslot(
      keyring,
      kdf.port(),
      fileKey,
      normalizePassword('pw one'),
    );
    expect(keyring.size).toBe(before);
    expect(a).toMatchObject({ type: 'password', ...EXPORT_KDF });
    expect(a.salt).toHaveLength(16);
    expect(a.salt).not.toEqual(b.salt);
    const keys = deriveRecoveryKeys(keyring, generateRecoveryPhrase(keyring).entropy);
    const header = {
      phraseId: randomBytes(16),
      phraseCreatedAt: 1,
      keyslots: [
        createRecoveryKeyslot(fileKey, { kind: 'xwing', publicKey: keys.keyslotXWingPublicKey }),
        a,
      ] as const,
    };
    const parts = await sealBackup(
      fileKey,
      header,
      { vaultId: randomBytes(16), exportedAt: 1, masterKey: generateKey(keyring) },
      [randomBytes(10)],
      [],
    );
    const parsed = await parseBackup(concat(parts));
    const opened = await openPasswordKeyslot(
      keyring,
      kdf.port(),
      parsed.header,
      normalizePassword('pw one'),
    );
    expect((await openBackup(keyring, opened, parsed)).records).toHaveLength(1);
    expect(
      await reason(() =>
        openPasswordKeyslot(keyring, kdf.port(), parsed.header, normalizePassword('pw two')),
      ),
    ).toBe('wrong-secret');
  });
});
