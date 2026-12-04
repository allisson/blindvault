// The sync handshake of `sync-protocol.md` §5 (CRYPTO-INV-008, D217, D337): the hybrid
// Noise_XKpsk3 between two registered devices, each with its identity and the peer's public key from
// its Device record, under `prologue_XK` over both reconnection payloads as transmitted and both
// DTLS fingerprints, its psk keyed by `K_syncPsk`. I holds R's key as the pre-message; R accepts in
// message 3 only the static key of the peer the user picked. Each handshake message is one
// transport message; after the third, every message travels inside the Noise channel. A failure
// sends nothing: the peer learns of it from the close. The psk token is in message 3, which I
// writes, so R proves `K_syncPsk` to I only with its first channel message: until it decrypts, I
// sends nothing and keeps the cap on unread bytes (§5, D341).

import {
  EncodingError,
  type DeviceIdentity,
  type HybridHandshake,
  NoiseError,
  type SymmetricKey,
  startNoiseXK,
  syncPrologue,
} from '@blindvault/crypto';

import { noiseChannel } from './channel';
import { HandshakeError } from './handshake';
import type { Role } from './payload';
import { type Transport, TransportClosedError } from './transport';

/** What `prologue_XK` binds of one side's reconnection payload. */
export interface SessionPayload {
  /** The `Noise_Kpsk0` message `m` exactly as transmitted, without the version byte. */
  readonly message: Uint8Array;
  /** The DTLS fingerprint the payload carries. */
  readonly fingerprint: Uint8Array;
}

export interface SyncHandshakeOptions {
  readonly role: Role;
  readonly identity: DeviceIdentity;
  /** The peer's public key, from the peer's Device record. */
  readonly peerPublicKey: Uint8Array;
  /** `K_syncPsk`, from the session's Master Key subkeys (D337). */
  readonly syncPskKey: SymmetricKey;
  /** I's payload, which I sent and R opened. */
  readonly initiator: SessionPayload;
  /** R's payload, which R sent and I opened. */
  readonly responder: SessionPayload;
}

export interface SyncHandshake {
  /** The final handshake hash `h`, 64 bytes. */
  readonly handshakeHash: Uint8Array;
  /**
   * The Noise channel; every later message goes through it (CRYPTO-INV-009). On I, each send waits
   * for `confirmed`, and fails as closed when it is false.
   */
  readonly channel: Transport;
  /**
   * Whether the peer is authenticated (§5, D341): on R, true, since message 3 proved I; on I, true
   * once R's first channel message decrypted, false when the channel closed before it, a peer that
   * could not be verified. The cap on unread bytes goes when it is true (D264).
   */
  readonly confirmed: Promise<boolean>;
}

/**
 * Runs `Noise_XKpsk3` over `transport`, I as initiator. On any failure the transport is closed, the
 * handshake state is wiped and a `HandshakeError` is thrown: `closed` when the link closed (the
 * peer may have refused), `invalid` when this side refused a message or its own inputs. I's
 * handshake returns once it wrote message 3; R's refusal of it shows in `confirmed`.
 */
export async function syncHandshake(
  transport: Transport,
  options: SyncHandshakeOptions,
): Promise<SyncHandshake> {
  let handshake: HybridHandshake | undefined;
  try {
    const noise = startNoiseXK({
      initiator: options.role === 'initiator',
      identity: options.identity,
      peerPublicKey: options.peerPublicKey,
      syncPskKey: options.syncPskKey,
      prologue: syncPrologue(
        options.initiator.message,
        options.responder.message,
        options.initiator.fingerprint,
        options.responder.fingerprint,
      ),
    });
    handshake = noise;

    const read = async () => {
      noise.readMessage(await transport.receive());
    };
    if (options.role === 'initiator') {
      await transport.send(noise.writeMessage());
      await read();
      await transport.send(noise.writeMessage());
    } else {
      await read();
      await transport.send(noise.writeMessage());
      await read();
    }

    const result = noise.result;
    /* v8 ignore next */
    if (!result) throw new HandshakeError('invalid');
    const channel = noiseChannel(transport, result.transport);
    const { handshakeHash } = result;
    if (options.role === 'responder') {
      // Message 3 proved I's registered identity and K_syncPsk: the cap on unread bytes goes (D264).
      channel.authenticated();
      return { handshakeHash, channel, confirmed: Promise.resolve(true) };
    }
    // R's first channel message proves K_syncPsk; until it decrypts, nothing leaves I (D341).
    const confirmed = channel.received.then((decrypted) => {
      if (decrypted) channel.authenticated();
      return decrypted;
    });
    // Sends go straight to the channel once confirmed and none is still held, so their order stays.
    let open = false;
    let held = 0;
    return {
      handshakeHash,
      confirmed,
      channel: {
        // A send of a channel that closed unconfirmed fails as closed.
        send: async (message) => {
          if (!open) {
            held++;
            const decrypted = await confirmed;
            held--;
            open = decrypted && held === 0;
          }
          await channel.send(message);
        },
        receive: () => channel.receive(),
        close: () => {
          channel.close();
        },
        closed: channel.closed,
        authenticated: () => {
          channel.authenticated();
        },
      },
    };
  } catch (error) {
    handshake?.destroy();
    transport.close();
    if (error instanceof HandshakeError) throw error;
    if (error instanceof TransportClosedError) throw new HandshakeError('closed', { cause: error });
    if (error instanceof NoiseError || error instanceof EncodingError) {
      throw new HandshakeError('invalid', { cause: error });
    }
    throw error;
  }
}
