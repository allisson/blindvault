// The relay test of the Relays page (`sync-protocol.md` §4.6, D360): one connection, never
// reconnected, to a topic of 32 random bytes made for the test, through the adapter's own framing.
// Once the relay confirms the subscription, random bytes of a payload's length go out and must come
// back. The relay learns an address that tested it, never the vault's topic or any byte of it.

import { randomBytes } from '@blindvault/crypto';

import { type Mailbox, RELAY_TOPIC_LENGTH } from './mailbox';
import { mqttMailbox } from './mqtt';
import { nostrMailbox } from './nostr';
import { MIN_RECONNECTION_MESSAGE_LENGTH } from './reconnect';
import { type OpenRelaySocket, checkRelayUrl } from './relay-socket';
import { openWebSocket } from './websocket';

/** How long a test may take from the press, its result then known (D360). */
export const RELAY_PROBE_TIMEOUT_MS = 10_000;
/** The most of a Nostr `OK` false reason kept: text the relay wrote, shown as such. */
export const RELAY_PROBE_REASON_LENGTH = 120;

export type RelayProbeResult =
  | { readonly kind: 'works' }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'no-subscription' }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'no-echo' };

export interface RelayProbeOptions {
  readonly kind: 'nostr' | 'mqtt';
  /** A `wss:` address; anything else throws `RangeError`, opening nothing. */
  readonly url: string;
  /** Opens a WebSocket; the browser's own unless a test serves the relay. */
  readonly openSocket?: OpenRelaySocket;
}

/** The reason of a Nostr `["OK", id, false, reason]`, or `null` for any other frame. */
function refusal(frame: string | Uint8Array): string | null {
  if (typeof frame !== 'string') return null;
  let message: unknown;
  try {
    message = JSON.parse(frame);
  } catch {
    return null;
  }
  if (!Array.isArray(message) || message[0] !== 'OK' || message[2] !== false) return null;
  const reason: unknown = message[3];
  return typeof reason === 'string' ? reason.slice(0, RELAY_PROBE_REASON_LENGTH) : '';
}

const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

export function probeRelay(options: RelayProbeOptions): Promise<RelayProbeResult> {
  checkRelayUrl(options.url);
  const openSocket = options.openSocket ?? openWebSocket;
  const topic = randomBytes(RELAY_TOPIC_LENGTH);
  const bytes = randomBytes(MIN_RECONNECTION_MESSAGE_LENGTH + 1);
  return new Promise((resolve) => {
    let stage: 'connecting' | 'subscribing' | 'echoing' = 'connecting';
    let done = false;
    let mailbox: Mailbox | null = null;
    const finish = (result: RelayProbeResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      mailbox?.close();
      resolve(result);
    };
    const byStage = (): RelayProbeResult => {
      if (stage === 'connecting') return { kind: 'unreachable' };
      if (stage === 'subscribing') return { kind: 'no-subscription' };
      return { kind: 'no-echo' };
    };
    const timer = setTimeout(() => {
      finish(byStage());
    }, RELAY_PROBE_TIMEOUT_MS);
    // The adapter reconnects a lost connection; the test ends at its first loss instead.
    const once: OpenRelaySocket = (url, protocol, events) => {
      const socket = openSocket(url, protocol, {
        onOpen: () => {
          if (stage === 'connecting') stage = 'subscribing';
          events.onOpen();
        },
        onMessage: (frame) => {
          const reason = stage === 'echoing' ? refusal(frame) : null;
          if (reason !== null) {
            finish({ kind: 'refused', reason });
            return;
          }
          events.onMessage(frame);
        },
        onClose: () => {
          finish(byStage());
          events.onClose();
        },
      });
      return {
        send: (frame) => {
          socket.send(frame);
        },
        // The adapter closes on a refusal (`CLOSED`, a `CONNACK` or `SUBACK` code): the test ends.
        close: () => {
          socket.close();
          finish(byStage());
        },
      };
    };
    const relays = [options.url];
    const opened =
      options.kind === 'nostr'
        ? nostrMailbox({ relays, openSocket: once })
        : mqttMailbox({ relays, openSocket: once });
    mailbox = opened;
    opened.subscribe(
      topic,
      (got) => {
        if (stage === 'echoing' && same(got, bytes)) finish({ kind: 'works' });
      },
      (live) => {
        // Going back to not live always comes with the connection's loss, which ends the test.
        if (!live || stage !== 'subscribing') return;
        stage = 'echoing';
        opened.publish(topic, bytes);
      },
    );
  });
}
