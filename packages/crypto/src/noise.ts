// The Noise handshakes of overview §8.2 and crypto-spec.md §13, over the state machine copied from
// noise-protocol (./noise, D157, D200), with the psk modifier added (D337). This file holds the
// device's static key, the size limits, the X-Wing exchange of the hybrid handshakes, the wiping and
// the errors; the handshake logic is the copy's. `packages/sync` runs the messages over the
// transport.

import { CryptoError, DecryptionError, EncodingError, KeyWipedError } from './errors';
import type { DeviceIdentity } from './identity';
import { Keyring, type PrivateKey, type SymmetricKey, privateKeyBytes } from './keys';
import { type HandshakeState, type KeyPair, type Split } from './noise/handshake-state';
import { type Noise, bindNoise } from './noise/index';
import { lib } from './sodium';
import { pairingPsk, reconnectionPsk, syncPsk } from './transcripts';
import {
  XWING_CIPHERTEXT_LENGTH,
  XWING_PUBLIC_KEY_LENGTH,
  type XWingEncapsulation,
  type XWingKeyPair,
  generateXWingKeyPair,
  xwingDecapsulate,
  xwingEncapsulate,
} from './xwing';

/** The longest Noise message, handshake or transport, tag included. */
export const NOISE_MAX_MESSAGE_LENGTH = 65_535;
export const NOISE_TAG_LENGTH = 16;
/** The longest plaintext of one transport message: 65,519 bytes. */
export const NOISE_MAX_PLAINTEXT_LENGTH = NOISE_MAX_MESSAGE_LENGTH - NOISE_TAG_LENGTH;
export const HANDSHAKE_HASH_LENGTH = 64;

const STATIC_KEY_LENGTH = 32;
// The most a handshake message adds to its payload: e (32), encrypted s (48) and the tag (16).
const HANDSHAKE_OVERHEAD = 96;
/** The longest payload a handshake message may carry here, so every message fits in 65,535 bytes. */
export const NOISE_MAX_HANDSHAKE_PAYLOAD_LENGTH = NOISE_MAX_MESSAGE_LENGTH - HANDSHAKE_OVERHEAD;
const EMPTY = new Uint8Array(0);

/** The handshake failed, or was used after it failed or finished. Fixed message, no detail. */
export class NoiseError extends CryptoError {
  override name = 'NoiseError';
  constructor() {
    super('noise handshake failed');
  }
}

export type NoisePattern = 'XX' | 'KK' | 'K' | 'XXpsk3' | 'XKpsk3' | 'Kpsk0';

/** What a finished handshake yields. */
export interface NoiseResult {
  /** The final handshake hash `h`, 64 bytes. */
  readonly handshakeHash: Uint8Array;
  /** The peer's static public key, as authenticated by the handshake. */
  readonly remoteStaticKey: Uint8Array;
  readonly transport: NoiseTransport;
}

let defaultNoise: Noise | undefined;

/**
 * One side of a handshake. `writeMessage` and `readMessage` follow the pattern's order; after the
 * last message `result` is set and the handshake state is wiped. Any failure wipes the state and
 * throws `NoiseError`, and every later call throws it too.
 */
export class NoiseHandshake {
  readonly #noise: Noise;
  #state: HandshakeState | null;
  #result: NoiseResult | null = null;

  /** @internal Use `startNoise` or the functions below it. */
  constructor(
    noise: Noise,
    pattern: NoisePattern,
    initiator: boolean,
    prologue: Uint8Array,
    s: KeyPair,
    rs: Uint8Array | null,
  ) {
    this.#noise = noise;
    try {
      this.#state = noise.handshake.initialize(pattern, initiator, prologue, s, null, rs);
    } catch {
      throw new NoiseError();
    }
  }

  /** Set once the last handshake message is written or read. */
  get result(): NoiseResult | null {
    return this.#result;
  }

  /** The next handshake message, carrying `payload`. */
  writeMessage(payload: Uint8Array = EMPTY): Uint8Array {
    const state = this.#live();
    try {
      if (payload.length > NOISE_MAX_HANDSHAKE_PAYLOAD_LENGTH) throw new NoiseError();
      const buffer = new Uint8Array(payload.length + HANDSHAKE_OVERHEAD);
      const split = this.#noise.handshake.writeMessage(state, payload, buffer);
      const message = buffer.slice(0, this.#noise.handshake.writeMessage.bytes);
      if (split) this.#finish(state, split);
      return message;
    } catch {
      this.destroy();
      throw new NoiseError();
    }
  }

  /** Reads the peer's next handshake message and returns its payload. */
  readMessage(message: Uint8Array): Uint8Array {
    const state = this.#live();
    try {
      if (message.length > NOISE_MAX_MESSAGE_LENGTH) throw new NoiseError();
      const buffer = new Uint8Array(message.length);
      const split = this.#noise.handshake.readMessage(state, message, buffer);
      const payload = buffer.slice(0, this.#noise.handshake.readMessage.bytes);
      lib().memzero(buffer);
      if (split) this.#finish(state, split);
      return payload;
    } catch {
      this.destroy();
      throw new NoiseError();
    }
  }

  /**
   * The 32-byte psk of a psk pattern (D337), set once, before the message holding the `psk` token is
   * written or read. The handshake keeps its own copy and wipes it with its state. A second psk, a
   * psk of another length, or one on a pattern without a `psk` token fails the handshake.
   */
  setPsk(psk: Uint8Array): void {
    const state = this.#live();
    try {
      this.#noise.handshake.setPsk(state, psk);
    } catch {
      this.destroy();
      throw new NoiseError();
    }
  }

  /** Wipes the handshake state, and the transport keys if the handshake had not finished. */
  destroy(): void {
    if (this.#state) this.#noise.handshake.destroy(this.#state);
    this.#state = null;
  }

  #live(): HandshakeState {
    if (!this.#state || this.#result) throw new NoiseError();
    return this.#state;
  }

  #finish(state: HandshakeState, split: Split): void {
    const handshakeHash = new Uint8Array(HANDSHAKE_HASH_LENGTH);
    try {
      if (!state.symmetricState || !state.rs) throw new NoiseError();
      this.#noise.symmetricState.getHandshakeHash(state.symmetricState, handshakeHash);
      const remoteStaticKey = state.rs.slice();
      this.#result = {
        handshakeHash,
        remoteStaticKey,
        transport: new NoiseTransport(this.#noise, split),
      };
    } catch (error) {
      lib().memzero(split.tx);
      lib().memzero(split.rx);
      throw error;
    } finally {
      this.destroy();
    }
  }
}

/**
 * The two CipherStates a handshake splits into. `encrypt` and `decrypt` handle one transport
 * message each, in order. A failed decryption wipes both keys, as `wipe()` does; any use after
 * that throws `KeyWipedError`.
 */
export class NoiseTransport {
  readonly #noise: Noise;
  readonly #tx: Uint8Array;
  readonly #rx: Uint8Array;
  #wiped = false;

  /** @internal Made by `NoiseHandshake`. */
  constructor(noise: Noise, split: Split) {
    this.#noise = noise;
    this.#tx = split.tx;
    this.#rx = split.rx;
  }

  get wiped(): boolean {
    return this.#wiped;
  }

  encrypt(plaintext: Uint8Array): Uint8Array {
    this.#keyed(this.#tx);
    if (plaintext.length > NOISE_MAX_PLAINTEXT_LENGTH) {
      throw new EncodingError('a Noise transport message is at most 65,535 bytes');
    }
    const out = new Uint8Array(plaintext.length + NOISE_TAG_LENGTH);
    try {
      this.#noise.cipherState.encryptWithAd(this.#tx, out, EMPTY, plaintext);
    } catch {
      this.wipe();
      throw new KeyWipedError();
    }
    return out;
  }

  decrypt(ciphertext: Uint8Array): Uint8Array {
    this.#keyed(this.#rx);
    try {
      if (ciphertext.length < NOISE_TAG_LENGTH || ciphertext.length > NOISE_MAX_MESSAGE_LENGTH) {
        throw new DecryptionError();
      }
      const out = new Uint8Array(ciphertext.length - NOISE_TAG_LENGTH);
      this.#noise.cipherState.decryptWithAd(this.#rx, out, EMPTY, ciphertext);
      return out;
    } catch {
      this.wipe();
      throw new DecryptionError();
    }
  }

  /**
   * A CipherState without a key would pass plaintext through, as the copied code does during a
   * handshake: here it is refused like a wiped one (N-10).
   */
  #keyed(state: Uint8Array): void {
    if (this.#wiped) throw new KeyWipedError();
    if (!this.#noise.cipherState.hasKey(state)) {
      this.wipe();
      throw new KeyWipedError();
    }
  }

  wipe(): void {
    lib().memzero(this.#tx);
    lib().memzero(this.#rx);
    this.#wiped = true;
  }
}

/** @internal The handshake of any copied pattern, for the vectors; the app uses the functions below. */
export function startNoise(
  options: {
    pattern: NoisePattern;
    initiator: boolean;
    prologue: Uint8Array;
    staticKey: KeyPair;
    remoteStaticKey?: Uint8Array;
    /** The psk, for a psk pattern whose psk is known at the start. */
    psk?: Uint8Array;
  },
  noise: Noise = (defaultNoise ??= bindNoise()),
): NoiseHandshake {
  const { publicKey, secretKey } = options.staticKey;
  if (publicKey.length !== STATIC_KEY_LENGTH || secretKey.length !== STATIC_KEY_LENGTH) {
    throw new EncodingError('an X25519 key is 32 bytes');
  }
  const handshake = new NoiseHandshake(
    noise,
    options.pattern,
    options.initiator,
    options.prologue,
    options.staticKey,
    options.remoteStaticKey ?? null,
  );
  if (options.psk) handshake.setPsk(options.psk);
  return handshake;
}

/** @internal The X-Wing side of a hybrid handshake; the vectors fix it with their seeds. */
export interface HybridKem {
  keyPair(keyring: Keyring): XWingKeyPair;
  encapsulate(publicKey: Uint8Array): XWingEncapsulation;
}

/** @internal What the vectors fix in a hybrid handshake: the ephemeral keys and the X-Wing side. */
export interface HybridTesting {
  readonly noise?: Noise;
  readonly kem?: HybridKem;
}

const RANDOM_KEM: HybridKem = { keyPair: generateXWingKeyPair, encapsulate: xwingEncapsulate };

type HybridPattern = 'XXpsk3' | 'XKpsk3';

/** The three messages of each hybrid handshake, and their payloads (crypto-spec.md §13). */
const HYBRID_MESSAGE_LENGTHS: Record<HybridPattern, readonly [number, number, number]> = {
  XXpsk3: [1264, 1216, 64],
  XKpsk3: [1264, 1168, 64],
};
const HYBRID_PAYLOAD_LENGTHS = [XWING_PUBLIC_KEY_LENGTH, XWING_CIPHERTEXT_LENGTH, 0] as const;

/**
 * `Noise_XXpsk3` or `Noise_XKpsk3` with the X-Wing exchange of crypto-spec.md §13 in its payloads
 * (D337): message 1 carries the initiator's ephemeral X-Wing public key, message 2 the responder's
 * encapsulation to it, message 3 nothing. Each side derives the psk from the shared secret and sets
 * it before message 3, then wipes the X-Wing secret key and the shared secret. A message or payload
 * of another length, a public key the encapsulation refuses, a message out of turn, or a remote
 * static key other than the expected one fails the handshake: the state is wiped and `NoiseError`
 * thrown, then and on every later call.
 */
export class HybridHandshake {
  readonly #noise: NoiseHandshake;
  readonly #lengths: readonly [number, number, number];
  readonly #initiator: boolean;
  readonly #derivePsk: (sharedSecret: Uint8Array) => Uint8Array;
  readonly #kem: HybridKem;
  readonly #expectedRemote: Uint8Array | null;
  readonly #pskSecret: Uint8Array | null;
  readonly #keyring = new Keyring();
  #secretKey: PrivateKey | null = null;
  #peerPublicKey: Uint8Array | null = null;
  #index = 0;
  #result: NoiseResult | null = null;
  #failed = false;

  /** @internal Use `startNoiseXX` or `startNoiseXK`. */
  constructor(options: {
    noise: NoiseHandshake;
    pattern: HybridPattern;
    initiator: boolean;
    derivePsk: (sharedSecret: Uint8Array) => Uint8Array;
    kem: HybridKem;
    expectedRemote: Uint8Array | null;
    /** The handshake's own copy of a secret `derivePsk` reads: wiped once the psk is set, or on destroy. */
    pskSecret?: Uint8Array;
  }) {
    this.#noise = options.noise;
    this.#pskSecret = options.pskSecret ?? null;
    this.#lengths = HYBRID_MESSAGE_LENGTHS[options.pattern];
    this.#initiator = options.initiator;
    this.#derivePsk = options.derivePsk;
    this.#kem = options.kem;
    this.#expectedRemote = options.expectedRemote;
  }

  /** Set once the third message is written or read, and the remote static key checked. */
  get result(): NoiseResult | null {
    return this.#result;
  }

  /** The next handshake message; its payload is fixed by its place in the handshake. */
  writeMessage(): Uint8Array {
    this.#turn(true);
    try {
      let payload: Uint8Array = EMPTY;
      if (this.#index === 0) {
        const pair = this.#kem.keyPair(this.#keyring);
        this.#secretKey = pair.secretKey;
        payload = pair.publicKey;
      } else if (this.#index === 1) {
        const { ciphertext, sharedSecret } = this.#kem.encapsulate(required(this.#peerPublicKey));
        this.#setPsk(sharedSecret);
        payload = ciphertext;
      }
      const message = this.#noise.writeMessage(payload);
      this.#advance();
      return message;
    } catch {
      this.#fail();
      throw new NoiseError();
    }
  }

  /** Reads the peer's next handshake message. */
  readMessage(message: Uint8Array): void {
    this.#turn(false);
    try {
      if (message.length !== this.#lengths[this.#index]) throw new NoiseError();
      const payload = this.#noise.readMessage(message);
      if (payload.length !== HYBRID_PAYLOAD_LENGTHS[this.#index]) throw new NoiseError();
      if (this.#index === 0) {
        this.#peerPublicKey = payload;
      } else if (this.#index === 1) {
        const sharedSecret = xwingDecapsulate(payload, required(this.#secretKey));
        this.#keyring.wipeAll();
        this.#setPsk(sharedSecret);
      }
      this.#advance();
    } catch {
      this.#fail();
      throw new NoiseError();
    }
  }

  /**
   * Wipes the handshake state, the X-Wing secret key, the copy of the psk's secret, and the transport
   * keys if not finished.
   */
  destroy(): void {
    this.#noise.destroy();
    this.#keyring.wipeAll();
    this.#wipePskSecret();
  }

  #wipePskSecret(): void {
    if (this.#pskSecret) lib().memzero(this.#pskSecret);
  }

  /** Initiator writes messages 1 and 3, responder message 2; anything else fails. */
  #turn(writing: boolean): void {
    const initiatorTurn = this.#index % 2 === 0;
    if (
      this.#failed ||
      this.#result ||
      this.#index > 2 ||
      writing !== (initiatorTurn === this.#initiator)
    ) {
      this.#fail();
      throw new NoiseError();
    }
  }

  #setPsk(sharedSecret: Uint8Array): void {
    try {
      const psk = this.#derivePsk(sharedSecret);
      try {
        this.#noise.setPsk(psk);
      } finally {
        lib().memzero(psk);
      }
    } finally {
      lib().memzero(sharedSecret);
      this.#wipePskSecret();
    }
  }

  #advance(): void {
    this.#index += 1;
    if (this.#index < 3) return;
    const result = this.#noise.result;
    /* v8 ignore next */
    if (!result) throw new NoiseError();
    if (this.#expectedRemote && !lib().memcmp(result.remoteStaticKey, this.#expectedRemote)) {
      result.transport.wipe();
      throw new NoiseError();
    }
    this.#keyring.wipeAll();
    this.#result = result;
  }

  #fail(): void {
    this.#failed = true;
    this.destroy();
  }
}

function required<T>(value: T | null): T {
  if (value === null) throw new NoiseError();
  return value;
}

function staticKeyOf(identity: DeviceIdentity): KeyPair {
  return { publicKey: identity.publicKey, secretKey: privateKeyBytes(identity.privateKey) };
}

function peerKey(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== STATIC_KEY_LENGTH) throw new EncodingError('an X25519 key is 32 bytes');
  return publicKey;
}

/**
 * The pairing handshake (`pairing-protocol.md` §5, D337): `Noise_XXpsk3_25519_ChaChaPoly_BLAKE2b`
 * with the device identity as the static key and the X-Wing exchange in its payloads, its psk keyed
 * by the pairing secret of the initiator's payload. The handshake copies the private key and the
 * pairing secret into its own state, and wipes the copies when it finishes or fails (the secret as
 * soon as the psk is set); the caller's are the caller's to wipe.
 */
export function startNoiseXX(
  options: {
    initiator: boolean;
    prologue: Uint8Array;
    identity: DeviceIdentity;
    /** The 32-byte pairing secret of the initiator's payload. */
    pairingSecret: Uint8Array;
  },
  testing: HybridTesting = {},
): HybridHandshake {
  if (options.pairingSecret.length !== 32) throw new EncodingError('a pairing secret is 32 bytes');
  const noise = startNoise(
    {
      pattern: 'XXpsk3',
      initiator: options.initiator,
      prologue: options.prologue,
      staticKey: staticKeyOf(options.identity),
    },
    testing.noise,
  );
  // Copied once nothing else can throw: the handshake owns the copy and wipes it.
  const secret = options.pairingSecret.slice();
  return new HybridHandshake({
    noise,
    pattern: 'XXpsk3',
    initiator: options.initiator,
    derivePsk: (sharedSecret) => pairingPsk(secret, sharedSecret),
    kem: testing.kem ?? RANDOM_KEM,
    expectedRemote: null,
    pskSecret: secret,
  });
}

/**
 * The sync handshake (`sync-protocol.md` §5, CRYPTO-INV-008, D217, D337):
 * `Noise_XKpsk3_25519_ChaChaPoly_BLAKE2b` between two registered devices, with the X-Wing exchange
 * in its payloads and its psk keyed by `K_syncPsk`. `peerPublicKey` is the picked peer's, from its
 * Device record: the initiator's pre-message, and for the responder the only static key it accepts
 * in message 3. A peer that does not hold the private key of that public key, or the vault's Master
 * Key, fails the handshake.
 */
export function startNoiseXK(
  options: {
    initiator: boolean;
    prologue: Uint8Array;
    identity: DeviceIdentity;
    peerPublicKey: Uint8Array;
    syncPskKey: SymmetricKey;
  },
  testing: HybridTesting = {},
): HybridHandshake {
  const peerPublicKey = peerKey(options.peerPublicKey).slice();
  return new HybridHandshake({
    noise: startNoise(
      {
        pattern: 'XKpsk3',
        initiator: options.initiator,
        prologue: options.prologue,
        staticKey: staticKeyOf(options.identity),
        ...(options.initiator ? { remoteStaticKey: peerPublicKey } : {}),
      },
      testing.noise,
    ),
    pattern: 'XKpsk3',
    initiator: options.initiator,
    derivePsk: (sharedSecret) => syncPsk(options.syncPskKey, sharedSecret),
    kem: testing.kem ?? RANDOM_KEM,
    expectedRemote: options.initiator ? null : peerPublicKey,
  });
}

interface NoiseKOptions {
  identity: DeviceIdentity;
  /** The peer's public key, from the peer's Device record. */
  peerPublicKey: Uint8Array;
  prologue: Uint8Array;
  /** `K_syncPsk`, which keys the psk (D337). */
  syncPskKey: SymmetricKey;
}

/**
 * The single message of `Noise_Kpsk0_25519_ChaChaPoly_BLAKE2b` from `identity` to `peerPublicKey`,
 * carrying `payload` (the reconnection payload, `sync-protocol.md` §4.2, D214, D337). The ephemeral
 * key is new for each message. The transport keys the pattern splits into have no use and are wiped
 * at once.
 */
export function sealNoiseK(
  options: NoiseKOptions & { payload: Uint8Array },
  noise?: Noise,
): Uint8Array {
  const handshake = startNoiseK(options, true, noise);
  const message = handshake.writeMessage(options.payload);
  finishNoiseK(handshake);
  return message;
}

/**
 * Reads a `Noise_Kpsk0` message sent by `peerPublicKey` to `identity` and returns its payload.
 * Throws `NoiseError` for a message from another key, to another key, under another prologue or
 * another `K_syncPsk`, or altered.
 */
export function openNoiseK(options: NoiseKOptions & { message: Uint8Array }): Uint8Array {
  const handshake = startNoiseK(options, false);
  const payload = handshake.readMessage(options.message);
  finishNoiseK(handshake);
  return payload;
}

function startNoiseK(options: NoiseKOptions, initiator: boolean, noise?: Noise): NoiseHandshake {
  const remoteStaticKey = peerKey(options.peerPublicKey);
  const psk = reconnectionPsk(options.syncPskKey);
  try {
    return startNoise(
      {
        pattern: 'Kpsk0',
        initiator,
        prologue: options.prologue,
        staticKey: staticKeyOf(options.identity),
        remoteStaticKey,
        psk,
      },
      noise,
    );
  } finally {
    lib().memzero(psk);
  }
}

function finishNoiseK(handshake: NoiseHandshake): void {
  // Kpsk0 has one message: the result is always set once it is written or read.
  /* v8 ignore next */
  if (!handshake.result) throw new NoiseError();
  handshake.result.transport.wipe();
}
