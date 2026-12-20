// Automatic sync (sync-protocol.md §3, §4.4, D349): one sync session per peer at once, over the
// relays of this device's Local Config. On coming online, once its subscription is live on a relay
// (D359), this device offers as I to every peer it holds, not retired, and the router hands it each offer that opens, to answer as R; a retired peer
// is answered with its retired record only (D45, D219). What each merge writes goes to every other
// session, never back to its own. A session ended by a closed channel is offered again after 5
// seconds, 30 seconds and then every 2 minutes until a session with that peer connects; an offer
// still unanswered then is replaced by a fresh one, whose candidates follow the network. Ending the
// mesh, for End, a lock or a manual flow, ends every session (D93). This module logs nothing.

import { randomBytes } from '@blindvault/crypto';
import { type Mailbox, type MeshRouter, type PayloadDelivery, meshRouter } from '@blindvault/sync';
import {
  type MeshDevice,
  type MeshGrant,
  type SyncGrant,
  type SyncPurpose,
  SyncRefusedError,
  type SyncResult,
} from '@blindvault/vault';

import { type StunSettings } from './stun-settings';
import { NO_RESULT, type SyncPort, type SyncStage, Syncing, addResults, hasNotice } from './sync';

/** The delays between offers to a peer whose channel closed (D349): then every 2 minutes. */
export const MESH_RETRY_MS = [5_000, 30_000, 120_000] as const;

export interface MeshOptions {
  readonly port: SyncPort;
  /** Opened for this mesh; closed when it ends. */
  readonly mailbox: Mailbox;
  readonly grant: MeshGrant;
  /** The grant of one session: `VaultSession.openSync`, which may refuse. */
  readonly openSync: (peerDeviceId: Uint8Array, purpose: SyncPurpose) => SyncGrant;
  /** The STUN list stored when the mesh starts (D209). */
  readonly stun: StunSettings;
  /** A session's stage changed, or one started or ended. */
  readonly onChange: () => void;
  /** Each merge of any session, and each blob rejected, to add up (D349). */
  readonly onResult?: (result: SyncResult) => void;
}

/** One automatic session, as the screens show it. */
export interface MeshSession {
  readonly peer: { readonly deviceId: Uint8Array; readonly name: string };
  readonly stage: SyncStage;
}

/** Every automatic merge since the unlock as one result, and whether a notice in it is new. */
export interface MeshTotal {
  readonly result: SyncResult;
  readonly unseen: boolean;
}

/** Adds one merge, or one rejected blob, to the total: its notices are new (D225, D349). */
export function addMeshResult(total: MeshTotal | undefined, result: SyncResult): MeshTotal {
  return {
    result: total ? addResults(total.result, result) : addResults(NO_RESULT, result),
    unseen: (total?.unseen ?? false) || hasNotice(result),
  };
}

interface Entry {
  readonly flow: Syncing;
  readonly peer: MeshSession['peer'];
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export class Mesh {
  readonly #options: MeshOptions;
  readonly #flows = new Map<string, Entry>();
  /** The next offer to each peer whose channel closed. */
  readonly #retries = new Map<string, ReturnType<typeof setTimeout>>();
  #router: MeshRouter | undefined;
  #over = false;

  constructor(options: MeshOptions) {
    this.#options = options;
  }

  /** Whether the mesh ended: by `end`, or by this device's own record arriving retired (D69). */
  get over(): boolean {
    return this.#over;
  }

  get sessions(): MeshSession[] {
    return [...this.#flows.values()].map(({ flow, peer }) => ({ peer, stage: flow.stage }));
  }

  /** Reads the relay, and offers to every peer held, not retired, each time it comes online (D359). */
  start(): void {
    const { grant, mailbox } = this.#options;
    this.#router = meshRouter({
      mailbox,
      topic: grant.topic,
      deviceId: grant.deviceId,
      identity: grant.identity,
      vaultId: grant.vaultId,
      syncPskKey: grant.syncPskKey,
      peers: () => grant.peers(),
      onOffer: (peer, delivery) => {
        const device = peer as MeshDevice;
        const key = toHex(device.deviceId);
        // The router dropped this device's own offer for it (§3): that flow ends untold.
        this.#flows.get(key)?.flow.end();
        this.#flows.delete(key);
        this.#run(device, device.retired ? 'retirement' : 'sync', {
          delivery,
          role: 'responder',
        });
      },
      onLive: (live) => {
        if (live) this.#online();
      },
    });
  }

  /**
   * The subscription is live after being live on no relay: what was published meanwhile may be
   * lost, so each peer with no session gets an offer, and an offer of this device's still
   * unanswered is replaced by a fresh one (D359).
   */
  #online(): void {
    for (const peer of this.#options.grant.peers()) {
      if (peer.retired) continue;
      const key = toHex(peer.deviceId);
      const current = this.#flows.get(key);
      if (current?.flow.stage.kind === 'offer' && current.flow.role === 'initiator') {
        current.flow.end();
        this.#flows.delete(key);
      }
      this.#offer(peer);
    }
  }

  /** Ends every session, with `abort` and its reason once it is open (§11.2), and stops offering. */
  end(reason: 'ended' | 'locked' = 'ended'): void {
    if (this.#over) return;
    this.#over = true;
    for (const timer of this.#retries.values()) clearTimeout(timer);
    this.#retries.clear();
    for (const { flow } of this.#flows.values()) flow.end(reason);
    this.#flows.clear();
    this.#router?.close();
    this.#options.mailbox.close();
  }

  /** A commit may have retired a peer: each session checks its own again (§6, D220). */
  recheck(): void {
    for (const { flow } of this.#flows.values()) flow.recheck();
  }

  /** An offer as I, unless `peer` has a session or `openSync` refuses it. */
  #offer(peer: MeshDevice): void {
    const router = this.#router;
    if (!router || this.#over || this.#flows.has(toHex(peer.deviceId))) return;
    const sessionId = randomBytes(16);
    const delivery = router.offer(peer, sessionId);
    if (!delivery) return;
    this.#run(peer, 'sync', { delivery, sessionId, role: 'initiator' });
  }

  #run(
    peer: MeshDevice,
    purpose: SyncPurpose,
    relay: {
      readonly delivery: PayloadDelivery;
      readonly sessionId?: Uint8Array;
      readonly role: 'initiator' | 'responder';
    },
  ): void {
    let grant: SyncGrant;
    try {
      grant = this.#options.openSync(peer.deviceId, purpose);
    } catch (error) {
      relay.delivery.close();
      if (error instanceof SyncRefusedError) return;
      throw error;
    }
    const key = toHex(peer.deviceId);
    const flow: Syncing = new Syncing({
      port: this.#options.port,
      // Peers over a relay may be anywhere: STUN as stored (D209).
      sameNetwork: false,
      stun: this.#options.stun,
      grant,
      role: relay.role,
      relay: {
        delivery: relay.delivery,
        ...(relay.sessionId ? { sessionId: relay.sessionId } : {}),
      },
      onChange: () => {
        this.#changed(key, flow);
      },
      onWritten: (written) => {
        for (const other of this.#flows.values())
          if (other.flow !== flow) other.flow.forward(written);
      },
      ...(this.#options.onResult ? { onResult: this.#options.onResult } : {}),
    });
    this.#flows.set(key, { flow, peer: { deviceId: grant.peerDeviceId, name: grant.peerName } });
    flow.begin();
    this.#options.onChange();
  }

  #changed(key: string, flow: Syncing): void {
    if (this.#over || this.#flows.get(key)?.flow !== flow) return;
    const stage = flow.stage;
    if (stage.kind === 'connected') this.#stopRetry(key);
    if (stage.kind === 'failed') {
      this.#flows.delete(key);
      // This device's own record arrived retired: it is no longer online (D69).
      if (stage.reason === 'retired') {
        this.end();
      } else if (
        (stage.reason === 'closed' || stage.reason === 'expired') &&
        !this.#retries.has(key)
      ) {
        // An offer a relay dropped expires unanswered: offered again, as a closed channel (D358).
        this.#retry(key, 0);
      }
    }
    this.#options.onChange();
  }

  #retry(key: string, count: number): void {
    const delay = MESH_RETRY_MS[Math.min(count, MESH_RETRY_MS.length - 1)];
    const timer = setTimeout(() => {
      this.#retries.delete(key);
      const peer = this.#options.grant
        .peers()
        .find((each) => toHex(each.deviceId) === key && !each.retired);
      if (!peer) return;
      const current = this.#flows.get(key);
      // An offer still unanswered goes, untold: a fresh one carries the network as it is now.
      if (current?.flow.stage.kind === 'offer' && current.flow.role === 'initiator') {
        current.flow.end();
        this.#flows.delete(key);
      }
      this.#offer(peer);
      this.#retry(key, count + 1);
    }, delay);
    this.#retries.set(key, timer);
  }

  #stopRetry(key: string): void {
    clearTimeout(this.#retries.get(key));
    this.#retries.delete(key);
  }
}
