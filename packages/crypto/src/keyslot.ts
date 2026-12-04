// `.bvault` keyslots (backup-format.md §3, D16, D36, D337): the file key sealed to the recovery
// keyslot public key, X-Wing or, for an envelope made before D337, X25519, and the AAD of the
// password keyslot's wrap. The file key's bytes stay here.

import { type Sealed, unwrapKey, wrapKey } from './aead';
import { DecryptionError, EncodingError } from './errors';
import {
  KEY_LENGTH,
  Keyring,
  type PrivateKey,
  type SymmetricKey,
  keyBytes,
  privateKeyBytes,
} from './keys';
import { label, layout } from './layout';
import { lib } from './sodium';
import { XWING_CIPHERTEXT_LENGTH, xwingDecapsulate, xwingEncapsulate } from './xwing';

/** `crypto_box_seal` of a 32-byte key: ephemeral public key (32), key (32) and tag (16). */
export const SEALED_KEY_LENGTH = 80;

/** The label of the X-Wing recovery keyslot: its key derivation and its wrap's AAD (D337). */
const XWING_KEYSLOT_LABEL = label('bv.bvault.v3.keyslot.recovery');

/** `layout("bv.bvault.v1.keyslot.password")`, the AAD of the password keyslot's wrap. */
export const PASSWORD_KEYSLOT_AAD = layout(label('bv.bvault.v1.keyslot.password'));

/** Seals `key` to an X25519 public key: anyone holding the public key can make a keyslot. */
export function sealKeyTo(publicKey: Uint8Array, key: SymmetricKey): Uint8Array {
  const bytes = keyBytes(key);
  if (publicKey.length !== KEY_LENGTH) throw new EncodingError('a public key is 32 bytes');
  return lib().crypto_box_seal(bytes, publicKey);
}

/**
 * Opens a sealed key into a new handle of `keyring`. Every failure, a wrong key pair, a changed
 * byte, a wrong length or a plaintext that is not 32 bytes, is the same `DecryptionError`.
 */
export function openSealedKey(
  keyring: Keyring,
  publicKey: Uint8Array,
  privateKey: PrivateKey,
  sealed: Uint8Array,
): SymmetricKey {
  const secret = privateKeyBytes(privateKey);
  if (publicKey.length !== KEY_LENGTH || sealed.length !== SEALED_KEY_LENGTH) {
    throw new DecryptionError();
  }
  let plaintext: Uint8Array;
  try {
    // An 80-byte box opens to exactly 32 bytes.
    plaintext = lib().crypto_box_seal_open(sealed, publicKey, secret);
  } catch {
    throw new DecryptionError();
  }
  return keyring.adopt(plaintext);
}

/** An X-Wing recovery keyslot: the encapsulation and the key it wraps (backup-format.md §3). */
export interface XWingSealedKey {
  /** The X-Wing ciphertext, 1,120 bytes. */
  readonly kem: Uint8Array;
  /** The key under `K`, with `kem` bound as additional data: 24-byte nonce, 48-byte `c`. */
  readonly wrap: Sealed;
}

/** `K = BLAKE2b-256(key = ss, layout("bv.bvault.v3.keyslot.recovery"))`, in `keyring`. */
function xwingKeyslotKey(keyring: Keyring, sharedSecret: Uint8Array): SymmetricKey {
  return keyring.adopt(
    lib().crypto_generichash(KEY_LENGTH, layout(XWING_KEYSLOT_LABEL), sharedSecret),
  );
}

function xwingKeyslotAad(kem: Uint8Array): Uint8Array {
  return layout(XWING_KEYSLOT_LABEL, kem);
}

/**
 * Seals `key` to an X-Wing public key (D337): a new encapsulation, whose shared secret derives the
 * key that wraps it. Anyone holding the public key can make the keyslot. The shared secret and `K`
 * are wiped before returning. A public key X-Wing refuses throws `EncodingError`.
 */
export function sealKeyToXWing(publicKey: Uint8Array, key: SymmetricKey): XWingSealedKey {
  keyBytes(key);
  const { ciphertext, sharedSecret } = xwingEncapsulate(publicKey);
  const scratch = new Keyring();
  try {
    const kek = xwingKeyslotKey(scratch, sharedSecret);
    return { kem: ciphertext, wrap: wrapKey(kek, xwingKeyslotAad(ciphertext), key) };
  } finally {
    lib().memzero(sharedSecret);
    scratch.wipeAll();
  }
}

/**
 * Opens an X-Wing keyslot into a new handle of `keyring`. Every failure, another key pair, a changed
 * byte of `kem` or of the wrap (an altered `kem` decapsulates to an unrelated secret), a `kem` whose
 * X25519 part libsodium refuses (a low-order point), a wrong length, is the same `DecryptionError`.
 * The shared secret and `K` are wiped before returning.
 */
export function openXWingSealedKey(
  keyring: Keyring,
  secretKey: PrivateKey,
  sealed: XWingSealedKey,
): SymmetricKey {
  privateKeyBytes(secretKey);
  if (sealed.kem.length !== XWING_CIPHERTEXT_LENGTH) throw new DecryptionError();
  let sharedSecret: Uint8Array;
  try {
    sharedSecret = xwingDecapsulate(sealed.kem, secretKey);
  } catch {
    throw new DecryptionError();
  }
  const scratch = new Keyring();
  try {
    const kek = xwingKeyslotKey(scratch, sharedSecret);
    return unwrapKey(keyring, kek, xwingKeyslotAad(sealed.kem), sealed.wrap);
  } finally {
    lib().memzero(sharedSecret);
    scratch.wipeAll();
  }
}
