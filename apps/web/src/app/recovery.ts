// Recovery (§13.1, D361): what is left if this device is lost, as facts this device holds, with no
// score. It never says more than the device can verify: a backup counts only while it is known to
// open with the current Recovery Phrase.

import { type ItemView } from '@blindvault/vault';

import { BACKUP_INTERVAL_MS } from './backup-reminder';
import { type DeviceSource, type ListedDevice, devicesOf } from './devices';
import { hex } from './ids';

/**
 * The last backup made on this device. `current` opens with the current phrase, `earlier` predates
 * it, and `unsure` may do either: another device wrote the phrase, and nothing here tells whether it
 * had arrived when the backup was made.
 */
export interface BackupFact {
  readonly phrase: 'current' | 'earlier' | 'unsure';
  readonly at: number;
  readonly recent: boolean;
  /** The items whose last write is dated after it, those in the trash included. */
  readonly changed: number;
}

/** Another device, not retired: in a live sync now, or its last completed sync with this one. */
export interface DeviceFact {
  readonly id: string;
  readonly name: string;
  readonly live: boolean;
  readonly at?: number;
  readonly recent: boolean;
}

/**
 * `copy`: in the last 30 days, a backup that opens with the current phrase was made here or another
 * device synced. `earlier-phrase`: the only recent copy is a backup for an earlier phrase, or, as
 * `unsure-phrase`, one that may be. `only-this`: nothing recent.
 */
export type Headline = 'copy' | 'earlier-phrase' | 'unsure-phrase' | 'only-this';

export interface RecoveryFacts {
  readonly headline: Headline;
  readonly backup: BackupFact | undefined;
  /** The live ones first, then the latest synced. */
  readonly devices: readonly DeviceFact[];
  /** When the current phrase was created; absent without a readable Recovery Envelope (D179). */
  readonly phraseCreatedAt: number | undefined;
}

export interface RecoverySource extends DeviceSource {
  readonly lastBackupAt: number | undefined;
  readonly recovery:
    { readonly phraseCreatedAt: number; readonly writtenBy: Uint8Array } | undefined;
  items(): readonly Pick<ItemView, 'hlc'>[];
}

/** A date in the future (the clock went back) counts as recent, as the backup reminder has it. */
function isRecent(at: number, now: number): boolean {
  return now - at < BACKUP_INTERVAL_MS;
}

function phraseOf(
  session: RecoverySource,
  own: ListedDevice | undefined,
  at: number,
): BackupFact['phrase'] {
  const { recovery } = session;
  if (!recovery) return 'unsure';
  if (at < recovery.phraseCreatedAt) return 'earlier';
  // Written here, or already in the vault when this device joined it.
  if (hex(recovery.writtenBy) === hex(session.deviceId)) return 'current';
  if (own && recovery.phraseCreatedAt <= Number(own.device.registeredAt)) return 'current';
  // Else it came with a sync: any sync since the backup may be the one that brought it.
  // shortcut: a merged backup can bring a phrase too, and no date of it is kept; record one if the
  // Local Config format ever changes.
  return session.lastSyncByPeer.every(([, synced]) => synced <= at) ? 'current' : 'unsure';
}

/** `live`: the devices in a live sync with this one, by the hex of their IDs. */
export function recoveryOf(
  session: RecoverySource,
  live: ReadonlySet<string>,
  now: number,
): RecoveryFacts {
  const { listed } = devicesOf(session);
  const at = session.lastBackupAt;
  const backup: BackupFact | undefined =
    at === undefined
      ? undefined
      : {
          phrase: phraseOf(
            session,
            listed.find((d) => d.own),
            at,
          ),
          at,
          recent: isRecent(at, now),
          changed: session.items().filter((i) => i.hlc.physicalMs > at).length,
        };
  const devices = listed
    .filter((d) => !d.own)
    .map((d): DeviceFact => {
      const id = hex(d.deviceId);
      const isLive = live.has(id);
      return {
        id,
        name: d.device.displayName,
        live: isLive,
        ...(d.lastSyncAt === undefined ? {} : { at: d.lastSyncAt }),
        recent: isLive || (d.lastSyncAt !== undefined && isRecent(d.lastSyncAt, now)),
      };
    })
    .sort((a, b) => Number(b.live) - Number(a.live) || (b.at ?? 0) - (a.at ?? 0));
  const headline =
    devices.some((d) => d.recent) || (backup?.recent && backup.phrase === 'current')
      ? 'copy'
      : backup?.recent
        ? backup.phrase === 'earlier'
          ? 'earlier-phrase'
          : 'unsure-phrase'
        : 'only-this';
  return { headline, backup, devices, phraseCreatedAt: session.recovery?.phraseCreatedAt };
}
