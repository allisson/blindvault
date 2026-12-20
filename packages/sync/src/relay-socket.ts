// One relay connection of a mailbox adapter (`sync-protocol.md` §4.5, D350, D351): a WebSocket to a
// `wss:` relay of Local Config, reconnected after 5 seconds, 30 seconds and then every 2 minutes
// while the mailbox is open. A relay that fails never stops the others.

/** What the adapter hears from one socket. */
export interface RelaySocketEvents {
  onOpen(): void;
  onMessage(frame: string | Uint8Array): void;
  /** The socket closed or failed; it is never used again. */
  onClose(): void;
}

export interface RelaySocket {
  send(frame: string | Uint8Array): void;
  close(): void;
}

/** Opens a socket to `url`, with `protocol` as its WebSocket subprotocol when not `null`. */
export type OpenRelaySocket = (
  url: string,
  protocol: string | null,
  events: RelaySocketEvents,
) => RelaySocket;

/** The waits before each reconnection: the last one repeats until the connection opens. */
export const RECONNECT_DELAYS_MS = [5_000, 30_000, 120_000] as const;

/** Refuses a relay address that is not an absolute `wss:` URL (D350). */
export function checkRelayUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new RangeError('relay address is not a URL');
  }
  if (parsed.protocol !== 'wss:') throw new RangeError('relay address must be wss:');
}

export interface RelayLinkHandlers {
  /** The connection opened: `send` goes on it until it is lost, and is `false` after. */
  onOpen(send: (frame: string | Uint8Array) => boolean): void;
  /** A frame from the relay; `lose` closes the connection, which is then reconnected. */
  onMessage(frame: string | Uint8Array, lose: () => void): void;
  /** A connection that had opened is gone: lost, refused by `lose`, or closed for good. */
  onLost?(): void;
}

export interface RelayLink {
  /** Sends on the open connection; `false`, sending nothing, while there is none. */
  send(frame: string | Uint8Array): boolean;
  /** Closes the connection for good. Idempotent. */
  close(): void;
}

/** Keeps one relay connected until closed, reconnecting on the schedule of §4.5. */
export function relayLink(
  url: string,
  protocol: string | null,
  openSocket: OpenRelaySocket,
  handlers: RelayLinkHandlers,
): RelayLink {
  let failures = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let current: {
    readonly send: (frame: string | Uint8Array) => boolean;
    readonly retire: () => void;
  } | null = null;

  const connect = () => {
    timer = null;
    let alive = true;
    let open = false;
    const retire = () => {
      alive = false;
      current = null;
      socket.close();
      if (open) handlers.onLost?.();
    };
    const lose = () => {
      if (!alive) return;
      retire();
      // Closed for good from within `retire`: no reconnection.
      if (closed) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(failures, RECONNECT_DELAYS_MS.length - 1)];
      failures += 1;
      timer = setTimeout(connect, delay);
    };
    const send = (frame: string | Uint8Array) => {
      if (!alive || !open) return false;
      socket.send(frame);
      return true;
    };
    const socket = openSocket(url, protocol, {
      onOpen: () => {
        if (!alive) return;
        open = true;
        failures = 0;
        handlers.onOpen(send);
      },
      onMessage: (frame) => {
        if (alive) handlers.onMessage(frame, lose);
      },
      onClose: lose,
    });
    current = { send, retire };
  };

  connect();
  return {
    send: (frame) => current?.send(frame) ?? false,
    close() {
      closed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      current?.retire();
    },
  };
}
