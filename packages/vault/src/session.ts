// The unlocked vault session (D163): key handles, the HLC, the decrypted state loaded at unlock
// and every domain operation, written through a `RecordStore`. Locking wipes it (CRYPTO-INV-010).

import {
  type Keyslots,
  createPasswordKeyslot,
  createRecoveryKeyslot,
  sealBackup,
} from '@blindvault/backup';
import {
  type CborMap,
  type CborValue,
  CryptoError,
  DecryptionError,
  type DeviceIdentity,
  type Hlc,
  ITEM_CAP,
  type KdfParams,
  type KdfPort,
  Keyring,
  type KeyslotKind,
  type KeyslotPublicKey,
  LocalPurpose,
  type MasterSubkeys,
  NewerRecordError,
  PRF_INPUT_LENGTH,
  PUBLIC_KEY_LENGTH,
  RECORD_FORMAT_VERSION,
  type RecordEnvelope,
  type RecordHeader,
  RecordRejectedError,
  type RecoveryCheckResult,
  RecordType,
  SALT_LENGTH,
  type Sealed,
  type SymmetricKey,
  TAG_LENGTH,
  blobMatches,
  checkKdfParams,
  checkReadmissionMac,
  checkRecoveryEnvelope,
  decodeEnvelope,
  deriveMasterSubkeys,
  deriveRecoveryKeys,
  deviceId,
  type Envelope,
  encodeCbor,
  encodeEnvelope,
  generateDeviceIdentity,
  generateKey,
  isMasterKeyOf,
  itemContentLength,
  keyslotPublicKeyOf,
  localAad,
  openBlob,
  openLocalConfigPart,
  parseRecoveryPhrase,
  randomId,
  openRecoveryEnvelope,
  readmissionMac,
  recoveryEnvelopeRecordId,
  sameKey,
  sealLocalConfigPart,
  sealPurgedTombstone,
  sealRecord,
  sealRecoveryEnvelope,
  sealVaultKeyRecord,
  unwrapKey,
  vaultKeyRecordId,
  verifyRecord,
  versionId,
  wrapKey,
  relayTopic as deriveRelayTopic,
} from '@blindvault/crypto';

import {
  AttachmentCorruptError,
  type BlockedRecord,
  BulkBlockedError,
  type BulkBlockedItem,
  ContentInvalidError,
  ExportRejectedError,
  JoinRejectedError,
  MergeRejectedError,
  PairingRefusedError,
  PasswordResetRejectedError,
  RecordBlockedError,
  type RegenerationBlock,
  RegenerationBlockedError,
  RetirementRefusedError,
  RecordNotFoundError,
  RestoreRejectedError,
  SubtreeBlockedError,
  SyncRefusedError,
  SyncRejectedError,
  UnlockRejectedError,
  VaultLockedError,
} from './errors';
import {
  type Device,
  type Folder,
  type Kept,
  deviceToCbor,
  folderToCbor,
  readDevice,
  readFolder,
} from './folder';
import { FUTURE_CLOCK_BOUND_MS, HlcClock, compareHlc } from './hlc';
import { idBytes, idKey, sameBytes } from './ids';
import { type MappedItem } from './import/mapping';
import {
  type AttachmentValue,
  type Item,
  type ItemReading,
  type ReadOnlyRule,
  TAGS_MAX,
  TAG_MAX,
  TITLE_MAX,
  citedBlobIds,
  itemToCbor,
  normalizeTags,
  readItem,
} from './item';
import {
  LOCAL_CONFIG_FORMAT_VERSION,
  MAX_SAVE_REFUSED,
  DEFAULT_PREFERENCES,
  KEYSTORE_IV_LENGTH,
  KEYSTORE_SEALED_LENGTH,
  type LocalConfigCleartext,
  type LocalConfigState,
  type RelaySettings,
  type Preferences,
  localConfigStateToCbor,
  localConfigToCbor,
  preferencesValid,
  relaySettingsValid,
  readLocalConfigState,
  saveRefusedValid,
} from './local-config';
import { incomingDeviceWins, incomingWins, sameVersion } from './merge';
import { type RecordKey, type RecordStore, type StoredBlob, type StoredRecord } from './store';
import { codePointLength, compareBytes, isId } from './text';
import { type TreeNode, buildTree, displayedParents, isWithin } from './tree';

/** Item Versions kept per item: the 20 greatest `(hlc, versionId)` (D6). */
export const HISTORY_LIMIT = 20;
/** A tombstone's content is purged 30 days after the physical time of its HLC (D7, D27). */
export const PURGE_DELAY_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * A purged tombstone's purge date as an HLC: no honest device purges before it, so one beyond the
 * future-clock bound is rejected as a record beyond it is (D262).
 */
function purgeHlc(header: RecordHeader): Hlc {
  return { ...header.hlc, physicalMs: header.hlc.physicalMs + PURGE_DELAY_MS };
}
/** Item Versions verified per batch after unlock, between two yields to the UI (D277). */
const VERSION_BATCH = 500;

/** While unlocked, the automatic purge and the history cut run this often (D94). */
export const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

const FIRST_EPOCH = 1;
/** The Recovery Envelope metadata keys this app knows (crypto-spec.md §9.5 step 8, D98). */
const RECOVERY_METADATA_KEYS = 3;

/** The local password, the unlock passkey's PRF KEK, or the Keystore KEK on Android (D290). */
export type UnlockMethod = 'password' | 'passkey' | 'keystore';

/** The Master Key wrap and its purpose for `method`; `undefined` when it is not set up. */
function wrapOf(
  cleartext: Omit<LocalConfigCleartext, 'encrypted'>,
  method: UnlockMethod,
): { readonly wrap: Sealed; readonly purpose: LocalPurpose } | undefined {
  switch (method) {
    case 'password':
      return { wrap: cleartext.kek.mkWrap, purpose: LocalPurpose.mkWrapDeviceKek };
    case 'passkey':
      return cleartext.prf && { wrap: cleartext.prf.mkWrap, purpose: LocalPurpose.mkWrapPrfKek };
    case 'keystore':
      return (
        cleartext.keystore && {
          wrap: cleartext.keystore.mkWrap,
          purpose: LocalPurpose.mkWrapKeystoreKek,
        }
      );
  }
}

/** What a caller writes: the session alone sets `trashOperationId`. */
export type ItemInput = Omit<Item, 'trashOperationId'>;

/** Why a record is read-only (overview §6, D52, D74). */
export type ReadOnlyReason = 'newer-content' | 'future-clock';

export interface ItemView {
  readonly id: Uint8Array;
  readonly hlc: Hlc;
  readonly inTrash: boolean;
  /** For an item in the trash: when the automatic purge removes its content (Unix ms). */
  readonly purgeAt?: number;
  /** The decoded item; absent while it holds content from a newer app version. */
  readonly item?: Item;
  readonly readOnly?: ReadOnlyReason;
  /** The `record-content.md` §2 rule, for `newer-content`. */
  readonly readOnlyRule?: ReadOnlyRule;
}

export interface VersionView {
  readonly versionId: Uint8Array;
  /** The `hlc` of the snapshotted state. */
  readonly hlc: Hlc;
  readonly item?: Item;
  readonly readOnly?: ReadOnlyReason;
  readonly readOnlyRule?: ReadOnlyRule;
}

export interface FolderView {
  readonly id: Uint8Array;
  readonly hlc: Hlc;
  readonly name: string;
  /** The stored parent; the tree may show the folder elsewhere (orphan and cycle rules, D14). */
  readonly parentId?: Uint8Array;
  readonly inTrash: boolean;
  readonly trashOperationId?: Uint8Array;
  /** For a folder in the trash: when the automatic purge removes its content (Unix ms). */
  readonly purgeAt?: number;
  /** Content keys from a newer app version, kept on every write (D59). */
  readonly unknownKeys: readonly string[];
  /** A folder is never read-only for its content (D59), only for its HLC (D74). */
  readonly readOnly?: 'future-clock';
}

/** An item in the tree, with the title and folder it is placed by. */
export type TreeItem = ItemView & { readonly name: string; readonly folderId?: Uint8Array };

export type FolderTree = TreeNode<FolderView, TreeItem>;

export interface DeviceView {
  readonly deviceId: Uint8Array;
  readonly hlc: Hlc;
  readonly device: Device;
  /** Content keys from a newer app version, kept on every write (D59). */
  readonly unknownKeys: readonly string[];
}

/** The current Recovery Phrase, as the held Recovery Envelope's metadata says (§5.4). */
export interface RecoveryView {
  /**
   * Seals a backup's recovery keyslot without the phrase (D16): X-Wing, or X25519 for an envelope
   * made before D337, which Settings recommends regenerating (D337).
   */
  readonly keyslot: KeyslotPublicKey;
  readonly phraseId: Uint8Array;
  /** Unix ms. */
  readonly phraseCreatedAt: number;
  /** The device that wrote the held envelope: another one's phrase arrived here later than its date. */
  readonly writtenBy: Uint8Array;
}

/**
 * What Check Recovery Phrase found (§5.4, D24, D180), or why it could not run: no Recovery
 * Envelope (a D177 preview vault, D179), or one kept aside as corrupt at unlock.
 */
export type RecoveryCheck = RecoveryCheckResult | 'no-envelope' | 'corrupt-envelope';

export interface BackupOptions {
  /**
   * The Device KEK of the local password (`password`) or the PRF KEK of a passkey assertion with
   * user verification (`passkey`), derived again for this export (D181). The caller wipes it.
   */
  readonly kek: SymmetricKey;
  readonly method: UnlockMethod;
  /**
   * The export password, normalized and already checked for strength (D134, D155), with the
   * Argon2id worker that derives its KEK. The password is wiped and the worker terminated.
   */
  readonly exportPassword?: { readonly password: Uint8Array; readonly port: KdfPort };
}

/** A `.bvault` file (backup-format.md), ready to hand to the browser. */
export interface BackupFile {
  /** The file as the parts of a `Blob`: the header, then each encrypted chunk (§6, D278). */
  readonly parts: readonly Uint8Array[];
  /** Unix ms, as in the payload and the Local Config's last backup date. */
  readonly exportedAt: number;
  /** The Items citing a blob this device does not hold, which the file lacks (§8 step 5, D279). */
  readonly missing: readonly RecordKey[];
  /**
   * The recovery keyslot's kind, the held envelope's: `x25519` for an envelope made before D337,
   * whose backups are not post-quantum until the phrase is regenerated (§8 step 4, D337).
   */
  readonly recoveryKeyslot: KeyslotKind;
}

export interface RegenerateOptions {
  /**
   * The Device KEK of the local password (`password`) or the PRF KEK of a passkey assertion with
   * user verification (`passkey`), derived again for this regeneration (D185). The caller wipes it.
   */
  readonly kek: SymmetricKey;
  readonly method: UnlockMethod;
  /** The entropy of the new Recovery Phrase, once confirmed (D179). The caller wipes it. */
  readonly entropy: SymmetricKey;
}

/** A Recovery Phrase named by its `phraseId` and creation date (Unix ms), as a notice shows it. */
export interface PhraseName {
  readonly phraseId: Uint8Array;
  readonly phraseCreatedAt: number;
}

export interface CreateOptions {
  readonly store: RecordStore;
  /** A new keyring holding only `kek` and `recoveryEntropy`; the session owns it from now on. */
  readonly keyring: Keyring;
  /** The Device KEK of the new local password; released once the Master Key is wrapped. */
  readonly kek: SymmetricKey;
  /** The entropy of the Recovery Phrase just confirmed; released once the envelope is sealed. */
  readonly recoveryEntropy: SymmetricKey;
  readonly salt: Uint8Array;
  readonly kdfParams: KdfParams;
  /** This device's Device record name (D30). */
  readonly displayName: string;
  readonly now?: () => number;
}

export interface RefoundOptions extends CreateOptions {
  /**
   * The Device KEK of the local password (`password`) or the PRF KEK of a passkey assertion with
   * user verification (`passkey`) of the vault re-founded: only a proof of the user (D187), left to
   * the caller.
   */
  readonly current: { readonly kek: SymmetricKey; readonly method: UnlockMethod };
}

export interface RestoreOptions {
  readonly store: RecordStore;
  /** A new keyring holding only `kek` and the backup's Master Key; the session owns it from now on. */
  readonly keyring: Keyring;
  /** The Device KEK of the new local password; released once the Master Key is wrapped. */
  readonly kek: SymmetricKey;
  readonly salt: Uint8Array;
  readonly kdfParams: KdfParams;
  readonly backup: BackupRecords;
  /**
   * The `vaultId` of the vault this restore replaces, another one (D89): kept in the cleartext part
   * of Local Config until `forgetReplacedVault` (D96).
   */
  readonly replacesVaultId?: Uint8Array;
  readonly now?: () => number;
}

/** A backup validated by `packages/backup` (backup-format.md §8 steps 1 to 8). */
export interface BackupRecords {
  readonly vaultId: Uint8Array;
  /** In the caller's keyring, which the caller wipes. */
  readonly masterKey: SymmetricKey;
  readonly records: readonly StoredRecord[];
}

/** The blobs of a validated backup, for backup-format.md §8 step 11 (D278). */
export interface BackupBlobs {
  /** The `blobId` of every blob in the file, in its order. */
  readonly blobIds: readonly Uint8Array[];
  /** The blobs in that order; a call that throws ends the reading. */
  readonly blobs: {
    next(): Promise<{ readonly blobId: Uint8Array; readonly blob: Uint8Array } | undefined>;
  };
}

/** What step 11 of a restore or a merge did with the backup's blobs (backup-format.md §8, D279). */
export interface BlobRestore {
  /** A blob read failed, the file having changed: the blobs not yet written wait for a sync. */
  readonly stopped: boolean;
  /** The Items citing a blob neither held nor in the file. */
  readonly missing: readonly RecordKey[];
}

/** What a backup merge did and the notices it calls for, shown once (sync-protocol.md §1.6, D182). */
export interface MergeResult {
  /** Records this device did not hold. */
  readonly added: number;
  /** Held records the backup's copy replaced, a record kept aside as corrupt included. */
  readonly replaced: number;
  /** Item Versions written: received, or made from a conflict loser (D6). */
  readonly versions: number;
  /**
   * The Recovery Envelope's `phraseId` differs from the last one seen (D43), unless
   * `phraseSuperseded` says more.
   */
  readonly phraseChanged: boolean;
  /**
   * The envelope this device wrote, replaced by one of another `phraseId`: the phrase it names is
   * superseded (D145, D185).
   */
  readonly phraseSuperseded?: PhraseName;
  /** Device records never seen before, the own one excepted (D48, D53). */
  readonly newDevices: readonly DeviceView[];
  /** Device records seen before, now retired, the own one excepted (D47). */
  readonly retiredDevices: readonly DeviceView[];
  /** Conflict losers written by this device that the history kept no room for (D70). */
  readonly droppedLosers: readonly { readonly itemId: Uint8Array; readonly title: string }[];
}

export interface UnlockOptions {
  readonly store: RecordStore;
  /** The cleartext Local Config, read before the KEK was derived from it. */
  readonly localConfig: LocalConfigCleartext;
  /** A new keyring holding only `kek`; the session owns it from now on, and wipes it on failure. */
  readonly keyring: Keyring;
  /** The Device KEK (`password`) or the PRF KEK (`passkey`); released once used. */
  readonly kek: SymmetricKey;
  readonly method: UnlockMethod;
  readonly now?: () => number;
}

/** B's commit of a pairing (pairing-protocol.md §8 steps 5, 6, D33, D202). */
export interface JoinOptions {
  /**
   * An empty store: B joins only into an empty storage here (D202). A replaced vault of the same
   * `vaultId` is cleared by the store's first commit (D153).
   */
  readonly store: RecordStore;
  /**
   * B's keyring, holding `kek`, the identity's private key and `masterKey`; the session owns it
   * from now on, and wipes it on failure.
   */
  readonly keyring: Keyring;
  /** The Device KEK of the local password created before the handshake; released once used. */
  readonly kek: SymmetricKey;
  readonly salt: Uint8Array;
  readonly kdfParams: KdfParams;
  /** The identity B generated before the handshake, whose static key A authenticated (D33). */
  readonly identity: DeviceIdentity;
  readonly vaultId: Uint8Array;
  /** As `master-key` delivered it, in `keyring`. */
  readonly masterKey: SymmetricKey;
  /** The record envelopes of the full transfer, unverified (sync-protocol.md §2.2). */
  readonly records: readonly Uint8Array[];
  /** A's static key, authenticated in the handshake. */
  readonly peerPublicKey: Uint8Array;
  /**
   * The `vaultId` of the vault this pairing replaces, another one (D89, D150): kept in the
   * cleartext part of Local Config until `forgetReplacedVault` (D96).
   */
  readonly replacesVaultId?: Uint8Array;
  readonly now?: () => number;
}

/** A's password or passkey, given again to start a pairing (D202). */
export interface OpenPairingOptions {
  /** The Device KEK (`password`) or the PRF KEK of a passkey assertion with user verification; left to the caller. */
  readonly kek: SymmetricKey;
  readonly method: UnlockMethod;
  /** This device's Device record name, required when it holds no Device record of its own (D141). */
  readonly displayName?: string;
}

/**
 * A pairing started on A (pairing-protocol.md §8, D202): the Master Key, opened for it alone, and
 * A's writes. The Master Key is wiped by `wipe()`, which the caller runs when the session ends, and
 * by a lock (D93).
 */
export interface PairingGrant {
  readonly vaultId: Uint8Array;
  readonly masterKey: SymmetricKey;
  /** This device's identity, for the `Noise_XXpsk3` handshake (pairing-protocol.md §5); wiped on lock. */
  readonly identity: DeviceIdentity;
  /**
   * Writes, in one commit, the Device record of `publicKey` with `displayName`, and this device's
   * own when it holds none (D30, D141). `PairingRefusedError` (`known-device`) when that key already
   * has a Device record, this device's included.
   */
  admit(publicKey: Uint8Array, displayName: string): Promise<void>;
  /** Every stored record envelope, read again and verified (D181): `PairingRefusedError` otherwise. */
  records(): Promise<Uint8Array[]>;
  /** Records the completed sync with the device `peerId` (D34). */
  completed(peerId: Uint8Array): Promise<void>;
  /**
   * `retired-peer` when the Device record of `peerPublicKey` held here is retired: the check before
   * each blob unit leaves (`sync-protocol.md` §6, §10.1, S-03).
   */
  checkPeer(peerPublicKey: Uint8Array): void;
  /** The blobs A sends in the blob phase (pairing-protocol.md §8, D279). */
  readonly blobs: BlobGrant;
  wipe(): void;
}

/**
 * The blobs of this vault, as the blob phase of a sync or an admission reads and writes them
 * (attachments.md §6, `sync-protocol.md` §10.1, D278, D279). Every call throws `VaultLockedError`
 * once the vault is locked.
 */
export interface BlobGrant {
  /**
   * The `blobId` of every blob a held record cites and storage does not hold, read after the
   * operations queued before it, once the Item Versions are verified (D277).
   */
  lacking(): Promise<Uint8Array[]>;
  /** The blob of `blobId` as stored, or `undefined` when none is held. */
  read(blobId: Uint8Array): Promise<Uint8Array | undefined>;
  /** Deletes a held blob that failed its check, so the next sync asks for it again. */
  discard(blobId: Uint8Array): Promise<void>;
  /** Writes a received blob, checked against `blobId`, in its own transaction (attachments.md §4). */
  write(blobId: Uint8Array, blob: Uint8Array): Promise<void>;
  /** The Items that cite `blobId`, themselves or through an Item Version, each once. */
  citing(blobId: Uint8Array): RecordKey[];
}

/**
 * A record a re-admission or a sync rejected and did not merge (sync-protocol.md §2.3, §9, D206,
 * D222). `unsupported-format` comes only from a sync: a re-admission aborts instead.
 */
export interface RejectedRecord {
  readonly reason:
    'verification-failed' | 'future-clock' | 'immutable-record' | 'unsupported-format';
  /** Absent for an envelope that does not even decode. */
  readonly record?: RecordKey;
}

/** A re-admission merge: what a backup merge reports, and the records rejected (D206). */
export interface ReadmissionResult extends MergeResult {
  readonly rejected: readonly RejectedRecord[];
}

/**
 * A re-admission on this device (pairing-protocol.md §9, D22, D29, D35, D49, D206): no key leaves
 * the session, which already holds `K_readmission`. Errors that end the re-admission are
 * `JoinRejectedError`, with the abort reason to send.
 */
export interface ReadmissionGrant {
  /** This device's identity, for the `Noise_XXpsk3` handshake (pairing-protocol.md §5). */
  readonly identity: DeviceIdentity;
  /** This device's key-confirmation MAC for its own role (crypto-spec.md §13). */
  mac(role: 'initiator' | 'responder', handshakeHash: Uint8Array): Uint8Array;
  /** Whether `mac` is the peer's for the peer's `role`, compared with `sodium_memcmp`. */
  checkMac(role: 'initiator' | 'responder', handshakeHash: Uint8Array, mac: Uint8Array): boolean;
  /** The `devices` flags: this device's own record held, and the peer's. */
  held(peerPublicKey: Uint8Array): { readonly own: boolean; readonly peer: boolean };
  /** §9 step 1: `retired-peer` when the peer's own Device record held here is retired (D45, D49). */
  checkPeer(peerPublicKey: Uint8Array): void;
  /**
   * §9 step 4: writes in one commit the peer's Device record and this device's own, as `writes`
   * says; nothing to write commits nothing. `protocol-error` when a record to write is already held.
   */
  admit(
    writes: { readonly own: boolean; readonly peer: boolean },
    peerPublicKey: Uint8Array,
    peerName: string,
    ownName: string,
  ): Promise<void>;
  /** Every stored record envelope, read again and verified (D181): `PairingRefusedError` otherwise. */
  records(): Promise<Uint8Array[]>;
  /**
   * §9 steps 5, 6: merges the peer's records by the rules of sync and records the completed sync
   * with it, in one commit. A newer record (`unsupported-format`), two of one identity
   * (`protocol-error`) or the peer's own record retired (`retired-peer`) write nothing; a record
   * that fails verification, is beyond the future-clock bound or breaks D42 or D44 is rejected and
   * reported, and the rest merges (sync-protocol.md §2.3, D206).
   */
  merge(envelopes: readonly Uint8Array[], peerPublicKey: Uint8Array): Promise<ReadmissionResult>;
  /** The blobs of the blob phase, asked and sent (pairing-protocol.md §9, D279). */
  readonly blobs: BlobGrant;
}

/** One record as a sync summary lists it (sync-protocol.md §7): the six fields of its header. */
export interface RecordSummary {
  readonly recordFormatVersion: number;
  readonly recordType: number;
  readonly recordId: Uint8Array;
  readonly hlc: Hlc;
  readonly deleted: boolean;
  readonly keyEpoch: number;
}

/** A sync merge (sync-protocol.md §9, D222): what a re-admission reports, and whether it retired this device. */
export interface SyncResult extends ReadmissionResult {
  /** This device's own Device record arrived retired: the session ends after the commit (D69). */
  readonly ownRetired: boolean;
  /**
   * The envelopes the merge wrote, Item Versions included, in commit order: what automatic sync
   * forwards to its other live sessions (D349). A record already held writes nothing.
   */
  readonly written: readonly Uint8Array[];
}

/**
 * A sync with one peer on this device (sync-protocol.md §3, §4, D216): what the reconnection payload
 * and `Noise_XKpsk3` take. No key leaves the session but the handles of the identity and of
 * `K_syncPsk`.
 */
export interface SyncGrant {
  /** This device's identity, for `Noise_Kpsk0` and `Noise_XKpsk3` (sync-protocol.md §4.2, §5). */
  readonly identity: DeviceIdentity;
  /** `K_syncPsk`, which keys the psk of both (D337); wiped on lock with the session. */
  readonly syncPskKey: SymmetricKey;
  readonly vaultId: Uint8Array;
  /** The peer's static public key, from its Device record. */
  readonly peerPublicKey: Uint8Array;
  readonly peerDeviceId: Uint8Array;
  readonly peerName: string;
  /**
   * §6 (D31, D45, D219), right after `Noise_XKpsk3`: the envelope of the peer's Device record when this
   * device holds it retired, read again from storage and verified, to send as `retired`; otherwise
   * `undefined`. `SyncRejectedError` (`verification-failed`) when the stored record fails.
   */
  peerRetirement(): Promise<Uint8Array | undefined>;
  /**
   * §6: merges a received `retired` (section 1, without 1.1) in one commit, which shows the D41
   * notice. `SyncRejectedError` (`protocol-error`), writing nothing, unless it is this device's own
   * Device record, retired, passing verification on receipt and within the future-clock bound.
   */
  mergeOwnRetirement(envelope: Uint8Array): Promise<MergeResult>;
  /**
   * §7: the header of every record held, but those kept aside as corrupt at unlock (D182); waits
   * for the versions verified after unlock (D277).
   */
  summary(): Promise<RecordSummary[]>;
  /**
   * §8: the stored envelopes of `selected`, in its order, read again and verified (D181); one no
   * longer stored is skipped. `SyncRejectedError` (`verification-failed`) names a record that fails.
   */
  records(
    selected: readonly { readonly recordType: number; readonly recordId: Uint8Array }[],
  ): Promise<Uint8Array[]>;
  /**
   * §9: merges the peer's records by section 1 without 1.1 and records the completed sync with it,
   * in one commit; issues no HLC, so it runs while the vault is read-only (D73). A record that fails
   * verification, is of an unknown format or type, is beyond the future-clock bound or breaks D42 or
   * D44 is rejected and reported, and the rest merges. Two records of one identity
   * (`SyncRejectedError`, `protocol-error`) write nothing.
   */
  merge(envelopes: readonly Uint8Array[]): Promise<SyncResult>;
  /**
   * §10: merges a transfer of the live session as `merge` does, except that it never removes the
   * peer from the incomplete-backup list: it holds only pushed writes (D225, D227).
   */
  mergeLive(envelopes: readonly Uint8Array[]): Promise<SyncResult>;
  /**
   * §10 (D225): calls `watcher` once each local write has committed, with the envelopes it wrote,
   * Item Versions included: a write that issued an HLC. A merge, the purge and the history cut issue
   * none and are not reported. Returns the call that stops it; a lock stops every one. `watcher`
   * must not throw: the write has already committed.
   */
  watch(watcher: (envelopes: readonly Uint8Array[]) => void): () => void;
  /** The blobs of the blob phase, asked and sent (sync-protocol.md §10.1, D278). */
  readonly blobs: BlobGrant;
}

/** A Device record this device holds, not its own, as automatic sync reads it (D349). */
export interface MeshDevice {
  readonly deviceId: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly retired: boolean;
}

/**
 * Automatic sync on this device (sync-protocol.md §4.4, D349): the keys a payload from any peer is
 * read with, and the relay topic. No key leaves the session but the handles.
 */
export interface MeshGrant {
  readonly deviceId: Uint8Array;
  readonly identity: DeviceIdentity;
  /** `K_syncPsk`; wiped on lock with the session. */
  readonly syncPskKey: SymmetricKey;
  readonly vaultId: Uint8Array;
  readonly topic: Uint8Array;
  /** Every Device record held but this device's own, the retired ones included, read at each call. */
  peers(): MeshDevice[];
}

/** A sync, or a sync that only tells a retired peer it is retired (sync-protocol.md §3, D219). */
export type SyncPurpose = 'sync' | 'retirement';

export interface ResetPasswordOptions {
  readonly store: RecordStore;
  /** The cleartext Local Config, read before the KEK was derived. */
  readonly localConfig: LocalConfigCleartext;
  /**
   * A new keyring holding only `entropy` and `kek`; the session owns it from now on, and wipes it on
   * failure.
   */
  readonly keyring: Keyring;
  /** The entropy of the Recovery Phrase as typed; released once the envelope is opened. */
  readonly entropy: SymmetricKey;
  /** The Device KEK of the new local password; released once the Master Key is wrapped. */
  readonly kek: SymmetricKey;
  readonly salt: Uint8Array;
  readonly kdfParams: KdfParams;
  readonly now?: () => number;
}

interface HeldItem {
  readonly header: RecordHeader;
  /** `null` for a purged tombstone. */
  readonly content: CborMap | null;
  readonly reading: ItemReading | null;
}

interface LiveItem extends HeldItem {
  readonly content: CborMap;
  readonly reading: { readonly readOnly: false; readonly item: Item };
}

/**
 * An Item Version as held (D277): one small object per version, since a vault holds up to 20 per
 * item. Its header is kept as numbers, its `versionId` as the key of its map, and its item's ID and
 * device ID are shared; `header` builds the header again. Its content is read again from storage
 * when shown or restored; only a version received in a merge keeps it, as written.
 */
class HeldVersion {
  readonly #recordFormatVersion: number;
  readonly #keyEpoch: number;
  readonly #physicalMs: number;
  readonly #counter: number;
  readonly #deleted: boolean;
  readonly #versionKey: string;
  readonly #deviceId: Uint8Array;
  readonly itemId: Uint8Array;
  /** The `blobId`s its content cites, copied (attachments.md §5). */
  readonly blobIds: readonly Uint8Array[];
  readonly content: CborMap | undefined;

  constructor(
    header: RecordHeader,
    versionKey: string,
    shared: { readonly itemId: Uint8Array; readonly deviceId: Uint8Array },
    blobIds: readonly Uint8Array[],
    content?: CborMap,
  ) {
    this.#recordFormatVersion = header.recordFormatVersion;
    this.#keyEpoch = header.keyEpoch;
    this.#physicalMs = header.hlc.physicalMs;
    this.#counter = header.hlc.counter;
    this.#deleted = header.deleted;
    this.#versionKey = versionKey;
    this.#deviceId = shared.deviceId;
    this.itemId = shared.itemId;
    this.blobIds = blobIds;
    this.content = content;
  }

  get header(): RecordHeader {
    return {
      recordFormatVersion: this.#recordFormatVersion,
      recordType: RecordType.itemVersion,
      recordId: idBytes(this.#versionKey),
      keyEpoch: this.#keyEpoch,
      hlc: { physicalMs: this.#physicalMs, counter: this.#counter, deviceId: this.#deviceId },
      deleted: this.#deleted,
    };
  }
}

interface HeldFolder {
  readonly header: RecordHeader;
  readonly folder: Kept<Folder> | null;
}

interface LiveFolder extends HeldFolder {
  readonly folder: Kept<Folder>;
}

interface HeldDevice {
  readonly header: RecordHeader;
  readonly device: Kept<Device>;
}

interface HeldRecovery {
  readonly header: RecordHeader;
  /** The metadata, verified to hold its three fields (crypto-spec.md §9.5 step 8). */
  readonly content: CborMap;
  /** As stored: Check Recovery Phrase opens its `mk` (D24). */
  readonly envelope: RecordEnvelope;
}

interface Write {
  readonly header: RecordHeader;
  /** The content written; `null` for a purged tombstone and for a Vault Key record. */
  readonly content: CborMap | null;
  readonly envelope: RecordEnvelope;
  /** For a Vault Key record of an epoch not held before: its key, held once committed. */
  readonly vaultKey?: SymmetricKey;
}

/** An Item Version a merge may keep: held, received, or made from a conflict loser (§1.4). */
interface Candidate {
  readonly header: RecordHeader;
  readonly held: boolean;
  /** Not held: written if the history cut keeps it. */
  readonly write?: Write;
  /** Made from a conflict loser: who wrote that state, for the D70 notice. */
  readonly loser?: { readonly deviceId: Uint8Array; readonly title: string };
}

/** What re-founding carries over from the old vault's decrypted state (D60, D86). */
interface Carried {
  readonly folders: readonly { readonly id: Uint8Array; readonly folder: Kept<Folder> }[];
  readonly items: readonly { readonly content: CborMap; readonly reading: ItemReading }[];
}

/**
 * What a merge records in Local Config (sync-protocol.md §1.5, §9, D43, D48), with the peers whose
 * records were rejected for their format or type (D68, D115, D227).
 */
type Seen = Pick<
  LocalConfigState,
  'seenDevices' | 'seenRetiredDevices' | 'lastPhraseId' | 'rejectedPeers'
>;

type Cleartext = Omit<LocalConfigCleartext, 'encrypted'>;

interface Plan<T> {
  readonly writes: readonly Write[];
  readonly deletes: readonly RecordKey[];
  readonly result: T;
  /** A new cleartext part or new preferences: commits the Local Config even with no record. */
  readonly cleartext?: Cleartext;
  readonly preferences?: Preferences;
  /** The date of the last backup made on this device (§13.4). */
  readonly lastBackupAt?: number;
  readonly seen?: Seen;
  /** A completed sync with a peer (D34): `[deviceId, date]`. */
  readonly lastSync?: readonly [Uint8Array, number];
  /** New relay settings, or `null` to remove them (sync-protocol.md §4.6). */
  readonly relay?: RelaySettings | null;
  /** The whole new list of refused sites (extension.md §6.5). */
  readonly saveRefused?: readonly string[];
  /** The blobs of new attachments, committed with the writes (attachments.md §4). */
  readonly blobs?: readonly StoredBlob[];
}

/** The records held, decrypted at unlock. */
interface State {
  readonly vaultKeys: Map<number, SymmetricKey>;
  /** The Vault Key records' headers, by epoch: immutable once held (D42). */
  readonly vaultKeyHeaders: Map<number, RecordHeader>;
  readonly items: Map<string, HeldItem>;
  /** By `itemId`, then by `versionId`. */
  readonly versions: Map<string, Map<string, HeldVersion>>;
  /** One copy of each device ID the versions cite (D277). */
  readonly versionDevices: Map<string, Uint8Array>;
  readonly folders: Map<string, HeldFolder>;
  readonly devices: Map<string, HeldDevice>;
  /** `null` for a vault created before the Recovery Envelope existed (D177, D179). */
  recovery: HeldRecovery | null;
  readonly corrupt: RecordKey[];
}

function emptyState(): State {
  return {
    vaultKeys: new Map(),
    vaultKeyHeaders: new Map(),
    items: new Map(),
    versions: new Map(),
    versionDevices: new Map(),
    folders: new Map(),
    devices: new Map(),
    recovery: null,
    corrupt: [],
  };
}

function copyHlc(hlc: Hlc): Hlc {
  return { physicalMs: hlc.physicalMs, counter: hlc.counter, deviceId: hlc.deviceId.slice() };
}

/** Descending `(hlc, versionId)`: the order of the history cut (D6). */
function newestFirst(a: RecordHeader, b: RecordHeader): number {
  return compareHlc(b.hlc, a.hlc) || compareBytes(b.recordId, a.recordId);
}

function sameContent(a: CborMap, b: CborMap): boolean {
  return sameBytes(encodeCbor(a), encodeCbor(b));
}

/** `item` without `trashOperationId`, at `folderId` (absent: the vault root). */
function liveItem(item: ItemInput, folderId: Uint8Array | undefined): Item {
  return {
    templateId: item.templateId,
    templateVersion: item.templateVersion,
    title: item.title,
    fields: item.fields,
    tags: item.tags,
    ...(item.notes !== undefined ? { notes: item.notes } : {}),
    ...(folderId !== undefined ? { folderId } : {}),
  };
}

/** A tag a bulk action takes: normalized as stored, one tag of 1 to 64 code points (D347). */
function bulkTag(tag: string): string {
  const [normalized] = normalizeTags([tag]);
  if (normalized === undefined || codePointLength(normalized) > TAG_MAX) {
    throw new ContentInvalidError('tag');
  }
  return normalized;
}

function versionReading(content: CborMap): ItemReading {
  // An Item Version is exactly {item, itemId}; any other key is from a newer app version (§2).
  if (content.size !== 2) return { readOnly: true, rule: 1 };
  return readItem(content.get('item') as CborValue, null);
}

/** The `itemId` of an Item Version's content. Verification checked it (steps 9, 10). */
function itemIdOf(content: CborMap | null): Uint8Array {
  const itemId = content?.get('itemId');
  if (!(itemId instanceof Uint8Array)) throw new ContentInvalidError('item version');
  return itemId;
}

/** No blob cited: one array shared by every such version (D277). */
const NO_BLOBS: readonly Uint8Array[] = [];

/** The `blobId`s an Item Version's content cites, copied. */
function versionBlobIds(content: CborMap | null): readonly Uint8Array[] {
  const cited = citedBlobIds(content?.get('item'));
  return cited.length === 0 ? NO_BLOBS : cited.map((id) => id.slice());
}

/**
 * Holds an Item Version, its content only when given, for a merge. Its IDs are copied once: a view
 * would keep the whole decrypted content, or the whole envelope, alive (D277).
 */
function addVersion(
  state: State,
  header: RecordHeader,
  itemId: Uint8Array,
  blobIds: readonly Uint8Array[],
  content?: CborMap,
): void {
  const itemKey = idKey(itemId);
  const versions = state.versions.get(itemKey) ?? new Map<string, HeldVersion>();
  const [first] = versions.values();
  const deviceKey = idKey(header.hlc.deviceId);
  let deviceId = state.versionDevices.get(deviceKey);
  if (!deviceId) {
    deviceId = header.hlc.deviceId.slice();
    state.versionDevices.set(deviceKey, deviceId);
  }
  const versionKey = idKey(header.recordId);
  const shared = { itemId: first?.itemId ?? itemId.slice(), deviceId };
  versions.set(versionKey, new HeldVersion(header, versionKey, shared, blobIds, content));
  state.versions.set(itemKey, versions);
}

function readOnlyOf(reading: ItemReading, beyond: boolean) {
  if (reading.readOnly) {
    return { readOnly: 'newer-content' as const, readOnlyRule: reading.rule };
  }
  return { item: reading.item, ...(beyond ? { readOnly: 'future-clock' as const } : {}) };
}

/**
 * Decrypts every stored record with the `crypto-spec.md` §9.5 verification. A record that fails
 * it, holds an invalid Folder or Device value (D59), or sits under another key than its header's
 * is kept aside as corrupt: never shown and never written. `known` are Vault Keys already held, used
 * first for their epochs, so a merged record verifies under the local Vault Key (D57). An Item
 * Version keeps its content only with `keepVersions`, for a merge (D277). Read into `state`, a new
 * one unless given.
 */
function load(
  keyring: Keyring,
  stored: readonly StoredRecord[],
  vaultId: Uint8Array,
  subkeys: MasterSubkeys,
  known?: ReadonlyMap<number, SymmetricKey>,
  keepVersions = false,
  state: State = emptyState(),
): { state: State; held: Hlc[] } {
  const held: Hlc[] = [];
  const keys = {
    vaultId,
    vaultKey: (epoch: number) => known?.get(epoch) ?? state.vaultKeys.get(epoch),
    vaultKeyWrapKey: subkeys.vaultKeyWrap,
    versionIdKey: subkeys.versionId,
  };
  // Vault Key records first: every other record needs the Vault Key of its epoch.
  const ordered = [
    ...stored.filter((s) => s.recordType === RecordType.vaultKey),
    ...stored.filter((s) => s.recordType !== RecordType.vaultKey),
  ];
  for (const s of ordered) {
    const corrupt = () => state.corrupt.push({ recordType: s.recordType, recordId: s.recordId });
    let verified;
    try {
      verified = verifyRecord(keyring, s.envelope, keys);
    } catch (error) {
      if (error instanceof CryptoError) {
        corrupt();
        continue;
      }
      throw error;
    }
    const { header } = verified.envelope;
    const { content, vaultKey } = verified;
    if (header.recordType !== s.recordType || !sameBytes(header.recordId, s.recordId)) {
      if (vaultKey) keyring.release(vaultKey);
      corrupt();
      continue;
    }
    held.push(header.hlc);
    if (vaultKey) {
      state.vaultKeys.set(header.keyEpoch, vaultKey);
      state.vaultKeyHeaders.set(header.keyEpoch, header);
      continue;
    }
    const key = idKey(header.recordId);
    try {
      switch (header.recordType) {
        case RecordType.item:
          state.items.set(key, {
            header,
            content,
            reading: content ? readItem(content, header.deleted) : null,
          });
          break;
        case RecordType.itemVersion:
          addVersion(
            state,
            header,
            itemIdOf(content),
            versionBlobIds(content),
            keepVersions ? (content ?? undefined) : undefined,
          );
          break;
        case RecordType.folder:
          state.folders.set(key, {
            header,
            folder: content ? readFolder(content, header.deleted) : null,
          });
          break;
        case RecordType.device:
          state.devices.set(key, { header, device: readDevice(content) });
          break;
        case RecordType.recoveryEnvelope:
          // Verification fixed its recordId (one per vault) and checked its metadata.
          if (!content) throw new ContentInvalidError('recovery envelope');
          state.recovery = { header, content, envelope: s.envelope };
          break;
        default:
          break;
      }
    } catch (error) {
      if (!(error instanceof ContentInvalidError)) throw error;
      held.pop();
      corrupt();
    }
  }
  return { state, held };
}

interface SessionParts {
  readonly store: RecordStore;
  readonly keyring: Keyring;
  readonly subkeys: MasterSubkeys;
  readonly identity: DeviceIdentity;
  readonly cleartext: Omit<LocalConfigCleartext, 'encrypted'>;
  readonly localState: LocalConfigState;
  readonly clock: HlcClock;
  readonly state: State;
  readonly now: () => number;
}

export class VaultSession {
  readonly #store: RecordStore;
  readonly #keyring: Keyring;
  readonly #subkeys: MasterSubkeys;
  readonly #identity: DeviceIdentity;
  #cleartext: Cleartext;
  #localState: LocalConfigState;
  readonly #clock: HlcClock;
  #state: State;
  readonly #now: () => number;
  #queue: Promise<unknown> = Promise.resolve();
  /** The Item Versions verified after unlock (D277): every operation but the first purge waits. */
  #verified: Promise<void> = Promise.resolve();
  /** Whether every Item Version is verified, so that blob collection knows every citation. */
  #versionsVerified = true;
  /** Told the records of each local write once committed (sync-protocol.md §10, D225). */
  readonly #watchers = new Set<(envelopes: readonly Uint8Array[]) => void>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #locked = false;
  /** The export date of the last file made and not yet reported saved (D291). */
  #madeBackupAt: number | undefined;
  /** The keyrings of pairings started on this device, wiped on lock (D93, D202). */
  readonly #grants = new Set<Keyring>();

  private constructor(parts: SessionParts) {
    this.#store = parts.store;
    this.#keyring = parts.keyring;
    this.#subkeys = parts.subkeys;
    this.#identity = parts.identity;
    this.#cleartext = parts.cleartext;
    this.#localState = parts.localState;
    this.#clock = parts.clock;
    this.#state = parts.state;
    this.#now = parts.now;
  }

  /**
   * Creates a vault. One commit writes the Vault Key record, the Recovery Envelope of the confirmed
   * phrase (§5.4, D2, D16), this device's Device record (D30) and the Local Config, which records
   * the new `phraseId` as the last one seen (D43).
   */
  static create(options: CreateOptions): Promise<VaultSession> {
    return VaultSession.#found(options);
  }

  /**
   * Re-founds `old` (§14, D28, D187): `current` must open its Master Key wrap of `current.method`
   * (`UnlockRejectedError` otherwise), as a proof of the user only. One commit writes a new vault,
   * as `create` does, with every Item and Folder of `old` that is neither a tombstone nor in the
   * trash under a new random ID and a fresh HLC (D72, D99): a valid one has its `folderId` or
   * `parentId` rewritten, or removed when that folder is not carried over (D86); a read-only item
   * keeps its content unchanged (D60). The Local Config records the replaced `vaultId` (D89, D96)
   * and keeps the preferences of `old` (D187). `old` is left unchanged; the caller locks it.
   */
  static refound(old: VaultSession, options: RefoundOptions): Promise<VaultSession> {
    const { keyring } = options;
    try {
      old.confirmUser(options.current);
    } catch (error) {
      keyring.wipeAll();
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return VaultSession.#found(options, {
      replacesVaultId: old.#cleartext.vaultId.slice(),
      preferences: old.#localState.preferences,
      carried: old.#carried(),
    });
  }

  /**
   * Proves the user before a re-founding (D187): `kek` must open the Master Key wrap of `method`,
   * or `UnlockRejectedError`. Nothing is kept; `kek` is left to the caller.
   */
  confirmUser(current: { readonly kek: SymmetricKey; readonly method: UnlockMethod }): void {
    this.#unlocked();
    const scratch = new Keyring();
    try {
      this.#openMasterKey(scratch, current.kek, current.method);
    } finally {
      scratch.wipeAll();
    }
  }

  /** The peers whose records this device rejected (D115), for the re-founding warning (D116). */
  get rejectedPeers(): Uint8Array[] {
    this.#unlocked();
    return (this.#localState.rejectedPeers ?? []).map((id) => id.slice());
  }

  /**
   * Removes `peer` from the incomplete-backup list at the user's explicit word, for a peer lost or
   * retired, in a commit of the Local Config only; a peer not listed commits nothing (D115, D227).
   */
  dismissRejectedPeer(peer: Uint8Array): Promise<void> {
    return this.#run(() => {
      const rejectedPeers = this.#withRejected(peer, false);
      return {
        writes: [],
        deletes: [],
        result: undefined,
        ...(rejectedPeers ? { seen: { rejectedPeers } } : {}),
      };
    });
  }

  /** A re-admission aborted for a newer record: `peer` recorded, nothing else (D206, D227). */
  #recordRejected(peer: Uint8Array): Promise<void> {
    return this.#run(() => {
      const rejectedPeers = this.#withRejected(peer, true);
      return {
        writes: [],
        deletes: [],
        result: undefined,
        ...(rejectedPeers ? { seen: { rejectedPeers } } : {}),
      };
    });
  }

  /** The incomplete-backup list with `peer` in it or out of it, or `undefined` when unchanged. */
  #withRejected(peer: Uint8Array, listed: boolean): Uint8Array[] | undefined {
    const held = this.#localState.rejectedPeers ?? [];
    if (held.some((id) => sameBytes(id, peer)) === listed) return undefined;
    return listed
      ? sortedIds([...held, peer])
      : held.filter((id) => !sameBytes(id, peer)).map((id) => id.slice());
  }

  /** What re-founding carries over, read now from the decrypted state (D60, D72, D86). */
  #carried(): Carried {
    const folders = [...this.#state.folders.values()].filter(
      (f): f is LiveFolder => f.folder !== null && !f.header.deleted,
    );
    const items = [...this.#state.items.values()].filter(
      (i): i is HeldItem & { content: CborMap; reading: ItemReading } =>
        i.content !== null && i.reading !== null && !i.header.deleted,
    );
    return {
      folders: folders.map((f) => ({ id: f.header.recordId, folder: f.folder })),
      items: items.map((i) => ({ content: i.content, reading: i.reading })),
    };
  }

  static async #found(
    options: CreateOptions,
    refounding?: {
      readonly replacesVaultId: Uint8Array;
      readonly preferences: Preferences;
      readonly carried: Carried;
    },
  ): Promise<VaultSession> {
    const { store, keyring, kek, recoveryEntropy, salt, kdfParams, displayName } = options;
    const now = options.now ?? Date.now;
    try {
      checkKdfParams(kdfParams);
      const vaultId = randomId();
      const localConfigId = randomId();
      const masterKey = generateKey(keyring);
      const mkWrap = wrapKey(
        kek,
        localAad(LocalPurpose.mkWrapDeviceKek, vaultId, localConfigId),
        masterKey,
      );
      keyring.release(kek);
      const recovery = deriveRecoveryKeys(keyring, recoveryEntropy);
      keyring.release(recoveryEntropy);
      const phrase = { phraseId: randomId(), phraseCreatedAt: Math.floor(now()) };
      const subkeys = deriveMasterSubkeys(keyring, masterKey);
      const identity = generateDeviceIdentity(keyring);
      const clock = HlcClock.create(identity.deviceId, now);
      const state = emptyState();
      state.vaultKeys.set(FIRST_EPOCH, generateKey(keyring));
      const session = new VaultSession({
        store,
        keyring,
        subkeys,
        identity,
        cleartext: {
          vaultId,
          localConfigId,
          kek: { salt, opslimit: kdfParams.opslimit, memlimit: kdfParams.memlimit, mkWrap },
          ...(refounding ? { replacesVaultId: refounding.replacesVaultId } : {}),
        },
        localState: {
          preferences: refounding?.preferences ?? DEFAULT_PREFERENCES,
          hlc: clock.state,
          lastPhraseId: phrase.phraseId,
        },
        clock,
        state,
        now,
      });
      try {
        await session.#run(() => {
          const founding = session.#founding(displayName, {
            masterKey,
            envelopeKey: recovery.envelopeKey,
            metadata: new Map<CborValue, CborValue>([
              ['keyslotXWingPublicKey', recovery.keyslotXWingPublicKey],
              ['phraseCreatedAt', phrase.phraseCreatedAt],
              ['phraseId', phrase.phraseId],
            ]),
          });
          if (!refounding) return founding;
          return {
            ...founding,
            writes: [...founding.writes, ...session.#carry(refounding.carried)],
          };
        });
      } finally {
        // Only the public key outlives creation: the phrase-derived secrets go now (§5.4).
        keyring.release(recovery.envelopeKey);
        keyring.release(recovery.keyslotPrivateKey);
        keyring.release(recovery.keyslotXWingSecretKey);
      }
      session.#startMaintenance();
      return session;
    } catch (error) {
      keyring.wipeAll();
      throw error;
    }
  }

  /**
   * A fresh restore (overview §10, D33): the backup's records, verified again and read as unlock
   * reads them, then written as they came with a new Local Config in one commit. Any record kept
   * aside as corrupt, the content checks of D59 included, rejects the whole restore with
   * `RestoreRejectedError` and writes nothing (D61, D64). The device gets a new identity and writes
   * no Device record (D30). A record beyond the future-clock bound does not advance the HLC, so the
   * vault stays writable and only that record is read-only until within the bound (D39, D109).
   */
  static async restore(options: RestoreOptions): Promise<VaultSession> {
    const { keyring, backup, replacesVaultId } = options;
    if (replacesVaultId && (!isId(replacesVaultId) || sameBytes(replacesVaultId, backup.vaultId))) {
      keyring.wipeAll();
      // The same vault is replaced in its own database (D153), never through this field.
      throw new RangeError('replacesVaultId is the ID of another vault');
    }
    return VaultSession.#fresh({
      ...options,
      ...backup,
      identity: () => generateDeviceIdentity(keyring),
      check: (state) => {
        const [corrupt] = state.corrupt;
        if (corrupt) throw new RestoreRejectedError(corrupt);
      },
    });
  }

  /**
   * B's commit of a pairing (pairing-protocol.md §8 steps 5 and 6, sync-protocol.md §2.2, D33,
   * D202): the received records, verified as a fresh restore verifies them, written as they came
   * with a new Local Config in one commit, under the identity B generated before the handshake. It
   * throws `JoinRejectedError` with the abort reason to send, writing nothing: `unsupported-format`
   * for a newer record whatever else fails (D68, D81), `protocol-error` for two records of one
   * identity (D158), `verification-failed` for a record that fails verification or the content
   * checks, `protocol-error` when B's own Device record or A's is missing or holds another key, and
   * `retired-peer` when A's own is retired (D45). A record beyond the future-clock bound is read-only
   * until within it (D101). The commit records every device as seen (D53) and the completed sync
   * with A (D34). A store that already holds records throws `RangeError`, as does a
   * `replacesVaultId` that is not the ID of another vault (D150, D153).
   */
  static async join(options: JoinOptions): Promise<VaultSession> {
    const { keyring, identity, peerPublicKey, replacesVaultId } = options;
    const now = options.now ?? Date.now;
    let records: StoredRecord[];
    try {
      if (
        replacesVaultId &&
        (!isId(replacesVaultId) || sameBytes(replacesVaultId, options.vaultId))
      ) {
        // The same vault is replaced in its own database (D153), never through this field.
        throw new RangeError('replacesVaultId is the ID of another vault');
      }
      if ((await options.store.records()).length > 0) {
        throw new RangeError('a pairing joins only into an empty storage');
      }
      if (peerPublicKey.length !== PUBLIC_KEY_LENGTH) throw new RangeError('peerPublicKey');
      records = receivedRecords(options.records);
    } catch (error) {
      keyring.wipeAll();
      throw error;
    }
    const peerId = deviceId(peerPublicKey);
    return VaultSession.#fresh({
      ...options,
      records,
      now,
      identity: () => identity,
      lastSyncByPeer: [[peerId, Math.floor(now())]],
      check: (state) => {
        const [corrupt] = state.corrupt;
        if (corrupt) throw new JoinRejectedError('verification-failed', corrupt);
        const own = state.devices.get(idKey(identity.deviceId));
        const peer = state.devices.get(idKey(peerId));
        if (
          !own ||
          !peer ||
          !sameBytes(own.device.value.publicKey, identity.publicKey) ||
          !sameBytes(peer.device.value.publicKey, peerPublicKey)
        ) {
          throw new JoinRejectedError('protocol-error');
        }
        if (peer.device.value.retired) throw new JoinRejectedError('retired-peer');
      },
    });
  }

  /**
   * A vault received whole, by a fresh restore or a pairing (overview §10, D33): every record
   * verified and read as unlock reads them, `check` run on them, then written as they came with a
   * new Local Config in one commit. The device writes no Device record (D30). A record beyond the
   * future-clock bound does not advance the HLC, so the vault stays writable and only that record is
   * read-only until within the bound (D39, D109).
   */
  static async #fresh(options: {
    readonly store: RecordStore;
    readonly keyring: Keyring;
    readonly kek: SymmetricKey;
    readonly salt: Uint8Array;
    readonly kdfParams: KdfParams;
    readonly vaultId: Uint8Array;
    readonly masterKey: SymmetricKey;
    readonly records: readonly StoredRecord[];
    readonly identity: () => DeviceIdentity;
    readonly check: (state: State) => void;
    readonly replacesVaultId?: Uint8Array;
    readonly lastSyncByPeer?: LocalConfigState['lastSyncByPeer'];
    readonly now?: () => number;
  }): Promise<VaultSession> {
    const { store, keyring, kek, salt, kdfParams, vaultId, masterKey, records, replacesVaultId } =
      options;
    const now = options.now ?? Date.now;
    try {
      checkKdfParams(kdfParams);
      const localConfigId = randomId();
      const mkWrap = wrapKey(
        kek,
        localAad(LocalPurpose.mkWrapDeviceKek, vaultId, localConfigId),
        masterKey,
      );
      keyring.release(kek);
      const subkeys = deriveMasterSubkeys(keyring, masterKey);
      const { state, held } = load(keyring, records, vaultId, subkeys);
      options.check(state);
      const identity = options.identity();
      const start = HlcClock.create(identity.deviceId, now).state;
      const clock = HlcClock.resume(identity.deviceId, start, held, now);
      const phraseId = state.recovery?.content.get('phraseId');
      // D53: every device received is seen, every retired one seen as retired, without a notice.
      const devices = [...state.devices.values()];
      const retired = devices.filter((d) => d.device.value.retired);
      const session = new VaultSession({
        store,
        keyring,
        subkeys,
        identity,
        cleartext: {
          vaultId,
          localConfigId,
          kek: { salt, opslimit: kdfParams.opslimit, memlimit: kdfParams.memlimit, mkWrap },
          ...(replacesVaultId ? { replacesVaultId: replacesVaultId.slice() } : {}),
        },
        localState: {
          preferences: DEFAULT_PREFERENCES,
          hlc: clock.state,
          ...(phraseId instanceof Uint8Array ? { lastPhraseId: phraseId } : {}),
          ...(options.lastSyncByPeer ? { lastSyncByPeer: options.lastSyncByPeer } : {}),
          ...(devices.length > 0 ? { seenDevices: sortedIds(devices.map(deviceIdOf)) } : {}),
          ...(retired.length > 0 ? { seenRetiredDevices: sortedIds(retired.map(deviceIdOf)) } : {}),
        },
        clock,
        state,
        now,
      });
      // Not through the operation queue: the session is not returned until this commit lands.
      const localConfig = session.#localConfig();
      await store.commit({ put: records, delete: [], localConfig: localConfig.bytes });
      session.#localState = localConfig.localState;
      // The vault has committed: a failed purge pass leaves it as it is, as on the timer.
      await session.#run(() => session.#maintenance()).catch(() => undefined);
      session.#startMaintenance();
      return session;
    } catch (error) {
      keyring.wipeAll();
      throw error;
    }
  }

  /**
   * Unlocks with the KEK derived from the local password or the passkey's PRF output. A KEK that
   * does not open the Master Key wrap throws `UnlockRejectedError`; an encrypted part that does not
   * open or read throws `ContentInvalidError` (corrupt Local Config). Runs the purge before
   * returning.
   */
  static async unlock(options: UnlockOptions): Promise<VaultSession> {
    const { store, localConfig, keyring, kek, method } = options;
    const now = options.now ?? Date.now;
    const { vaultId, localConfigId } = localConfig;
    try {
      const opening = wrapOf(localConfig, method);
      if (!opening) throw new UnlockRejectedError();
      let masterKey: SymmetricKey;
      try {
        masterKey = unwrapKey(
          keyring,
          kek,
          localAad(opening.purpose, vaultId, localConfigId),
          opening.wrap,
        );
      } catch (error) {
        if (error instanceof DecryptionError) throw new UnlockRejectedError();
        throw error;
      }
      keyring.release(kek);
      const subkeys = deriveMasterSubkeys(keyring, masterKey);
      let identity: DeviceIdentity;
      let localState: LocalConfigState;
      try {
        const opened = openLocalConfigPart(
          keyring,
          subkeys.localConfig,
          localAad(LocalPurpose.localConfig, vaultId, localConfigId),
          localConfig.encrypted,
        );
        identity = opened.identity;
        localState = readLocalConfigState(
          opened.content,
          localConfig.formatVersion ?? LOCAL_CONFIG_FORMAT_VERSION,
        );
      } catch (error) {
        if (error instanceof CryptoError) throw new ContentInvalidError('local config');
        throw error;
      }
      // Item Versions are verified after the vault is shown (D277).
      const stored = await store.records();
      const versions = stored.filter((r) => r.recordType === RecordType.itemVersion);
      const others = stored.filter((r) => r.recordType !== RecordType.itemVersion);
      const { state, held } = load(keyring, others, vaultId, subkeys);
      const session = new VaultSession({
        store,
        keyring,
        subkeys,
        identity,
        cleartext: {
          vaultId,
          localConfigId,
          kek: localConfig.kek,
          ...(localConfig.prf ? { prf: localConfig.prf } : {}),
          ...(localConfig.keystore ? { keystore: localConfig.keystore } : {}),
          ...(localConfig.replacesVaultId ? { replacesVaultId: localConfig.replacesVaultId } : {}),
        },
        localState,
        clock: HlcClock.resume(identity.deviceId, localState.hlc, held, now),
        state,
        now,
      });
      // Until the versions are verified, collection would miss their citations.
      session.#versionsVerified = false;
      // The purge now; the versions of a purged item go with the pass after verification.
      await session.#run(() => session.#maintenance(), false);
      session.#verified = session.#verifyVersions(versions);
      session.#verified.catch(() => undefined);
      session.#run(() => session.#maintenance()).catch(() => undefined);
      // Collection waits for the versions: one not yet verified cites nothing known.
      session.#runCollection().catch(() => undefined);
      session.#startMaintenance();
      return session;
    } catch (error) {
      keyring.wipeAll();
      throw error;
    }
  }

  /**
   * Resets a forgotten local password with the Recovery Phrase (§14, D173, D184), the vault locked.
   * The phrase opens the `mk` of the Recovery Envelope this device holds; the Master Key it yields
   * is proved by opening the encrypted part of this device's Local Config, then every record is
   * read as at unlock. Only Local Config is written: the Master Key wrapped under `kek`, with its
   * salt and calibrated parameters; the PRF and Keystore KEK wraps are kept. No HLC is issued, so it runs while the
   * vault is read-only for a clock gone back (D73). `PasswordResetRejectedError` writes nothing.
   */
  static async resetPassword(options: ResetPasswordOptions): Promise<VaultSession> {
    const { store, localConfig, keyring, entropy, kek, salt, kdfParams } = options;
    const now = options.now ?? Date.now;
    const { vaultId, localConfigId } = localConfig;
    try {
      checkKdfParams(kdfParams);
      if (salt.length !== SALT_LENGTH) throw new RangeError('salt is 16 bytes');
      const records = await store.records();
      const envelopeId = recoveryEnvelopeRecordId(vaultId);
      const held = records.find(
        (r) => r.recordType === RecordType.recoveryEnvelope && sameBytes(r.recordId, envelopeId),
      );
      if (!held) throw new PasswordResetRejectedError('no-envelope');
      const recovery = deriveRecoveryKeys(keyring, entropy);
      keyring.release(entropy);
      keyring.release(recovery.keyslotPrivateKey);
      keyring.release(recovery.keyslotXWingSecretKey);
      let masterKey: SymmetricKey;
      try {
        masterKey = openRecoveryEnvelope(keyring, held.envelope, vaultId, recovery.envelopeKey);
      } catch (error) {
        if (error instanceof DecryptionError) throw new PasswordResetRejectedError('wrong-phrase');
        throw error;
      } finally {
        keyring.release(recovery.envelopeKey);
      }
      const mkWrap = wrapKey(
        kek,
        localAad(LocalPurpose.mkWrapDeviceKek, vaultId, localConfigId),
        masterKey,
      );
      keyring.release(kek);
      const subkeys = deriveMasterSubkeys(keyring, masterKey);
      keyring.release(masterKey);
      let identity: DeviceIdentity;
      let localState: LocalConfigState;
      try {
        const opened = openLocalConfigPart(
          keyring,
          subkeys.localConfig,
          localAad(LocalPurpose.localConfig, vaultId, localConfigId),
          localConfig.encrypted,
        );
        identity = opened.identity;
        localState = readLocalConfigState(
          opened.content,
          localConfig.formatVersion ?? LOCAL_CONFIG_FORMAT_VERSION,
        );
      } catch (error) {
        // An envelope only a Master Key holder could write, or a damaged Local Config (D184).
        if (error instanceof CryptoError)
          throw new PasswordResetRejectedError('master-key-mismatch');
        throw error;
      }
      const { state, held: heldHlcs } = load(keyring, records, vaultId, subkeys);
      const cleartext: Cleartext = {
        vaultId,
        localConfigId,
        kek: localConfig.kek,
        ...(localConfig.prf ? { prf: localConfig.prf } : {}),
        ...(localConfig.keystore ? { keystore: localConfig.keystore } : {}),
        ...(localConfig.replacesVaultId ? { replacesVaultId: localConfig.replacesVaultId } : {}),
      };
      const session = new VaultSession({
        store,
        keyring,
        subkeys,
        identity,
        cleartext,
        localState,
        clock: HlcClock.resume(identity.deviceId, localState.hlc, heldHlcs, now),
        state,
        now,
      });
      const next = { salt: salt.slice(), ...kdfParams, mkWrap };
      try {
        await session.#run(() => ({
          writes: [],
          deletes: [],
          result: undefined,
          cleartext: { ...cleartext, kek: next },
        }));
      } catch (error) {
        session.lock();
        throw error;
      }
      // The reset has committed: a failed purge pass leaves it as it is, as on the timer.
      await session.#run(() => session.#maintenance()).catch(() => undefined);
      session.#startMaintenance();
      return session;
    } catch (error) {
      keyring.wipeAll();
      throw error;
    }
  }

  // --- local settings ----------------------------------------------------------------------------

  /**
   * Changes the local password (D168). `current` must open the Master Key wrap, so a holder of the
   * unlocked device cannot set a password of their own (`UnlockRejectedError` otherwise); the
   * Master Key is then re-wrapped under `next`, with its new salt and calibrated parameters. Only
   * Local Config is written: no record changes, no HLC is issued. The caller wipes both KEKs.
   */
  async changePassword(options: {
    readonly current: SymmetricKey;
    readonly next: SymmetricKey;
    readonly salt: Uint8Array;
    readonly kdfParams: KdfParams;
  }): Promise<void> {
    const { current, next, salt, kdfParams } = options;
    checkKdfParams(kdfParams);
    if (salt.length !== SALT_LENGTH) throw new RangeError('salt is 16 bytes');
    await this.#run(() => {
      const { vaultId, localConfigId } = this.#cleartext;
      const aad = localAad(LocalPurpose.mkWrapDeviceKek, vaultId, localConfigId);
      let masterKey: SymmetricKey;
      try {
        masterKey = unwrapKey(this.#keyring, current, aad, this.#cleartext.kek.mkWrap);
      } catch (error) {
        if (error instanceof DecryptionError) throw new UnlockRejectedError();
        throw error;
      }
      let mkWrap: Sealed;
      try {
        mkWrap = wrapKey(next, aad, masterKey);
      } finally {
        this.#keyring.release(masterKey);
      }
      const kek = { salt: salt.slice(), ...kdfParams, mkWrap };
      return { writes: [], deletes: [], result: undefined, cleartext: { ...this.#cleartext, kek } };
    });
  }

  /**
   * Sets up passkey unlock (§5.5, D172): `current`, the Device KEK of the local password, must open
   * the Master Key wrap (`UnlockRejectedError` otherwise), so a holder of the unlocked device cannot
   * add a passkey of their own; the Master Key is then wrapped under `prfKek`, the PRF KEK of an
   * assertion with user verification (D75). Replaces a passkey set up before. Only Local Config is
   * written. The caller wipes both KEKs.
   */
  async setPasskey(options: {
    readonly current: SymmetricKey;
    readonly prfKek: SymmetricKey;
    readonly credentialId: Uint8Array;
    readonly prfInput: Uint8Array;
  }): Promise<void> {
    const { current, prfKek, credentialId, prfInput } = options;
    if (credentialId.length === 0) throw new RangeError('credential ID is empty');
    if (prfInput.length !== PRF_INPUT_LENGTH) throw new RangeError('PRF input is 32 bytes');
    await this.#run(() => {
      const { vaultId, localConfigId } = this.#cleartext;
      let masterKey: SymmetricKey;
      try {
        masterKey = unwrapKey(
          this.#keyring,
          current,
          localAad(LocalPurpose.mkWrapDeviceKek, vaultId, localConfigId),
          this.#cleartext.kek.mkWrap,
        );
      } catch (error) {
        if (error instanceof DecryptionError) throw new UnlockRejectedError();
        throw error;
      }
      let mkWrap: Sealed;
      try {
        mkWrap = wrapKey(
          prfKek,
          localAad(LocalPurpose.mkWrapPrfKek, vaultId, localConfigId),
          masterKey,
        );
      } finally {
        this.#keyring.release(masterKey);
      }
      const prf = { credentialId: credentialId.slice(), prfInput: prfInput.slice(), mkWrap };
      return { writes: [], deletes: [], result: undefined, cleartext: { ...this.#cleartext, prf } };
    });
  }

  /** Removes passkey unlock: deletes the PRF wrap, not the credential (D120). */
  async removePasskey(): Promise<void> {
    await this.#run(() => {
      const { prf, ...cleartext } = this.#cleartext;
      return { writes: [], deletes: [], result: undefined, ...(prf ? { cleartext } : {}) };
    });
  }

  /**
   * Sets up the Keystore KEK on Android (`android.md` §5, D290), as `setPasskey`: `current`, the
   * Device KEK of the local password, must open the Master Key wrap (`UnlockRejectedError`
   * otherwise); the Master Key is then wrapped under `keystoreKek`, bound to `localConfigId`, and
   * stored with the IV and the secret the Android Keystore encrypted. Replaces a state set up
   * before. Only Local Config is written. The caller wipes both KEKs.
   */
  async setKeystore(options: {
    readonly current: SymmetricKey;
    readonly keystoreKek: SymmetricKey;
    readonly iv: Uint8Array;
    readonly sealed: Uint8Array;
  }): Promise<void> {
    const { current, keystoreKek, iv, sealed } = options;
    if (iv.length !== KEYSTORE_IV_LENGTH) throw new RangeError('Keystore IV is 12 bytes');
    if (sealed.length !== KEYSTORE_SEALED_LENGTH) {
      throw new RangeError('Keystore sealed secret is 48 bytes');
    }
    await this.#run(() => {
      const { vaultId, localConfigId } = this.#cleartext;
      let masterKey: SymmetricKey;
      try {
        masterKey = unwrapKey(
          this.#keyring,
          current,
          localAad(LocalPurpose.mkWrapDeviceKek, vaultId, localConfigId),
          this.#cleartext.kek.mkWrap,
        );
      } catch (error) {
        if (error instanceof DecryptionError) throw new UnlockRejectedError();
        throw error;
      }
      let mkWrap: Sealed;
      try {
        mkWrap = wrapKey(
          keystoreKek,
          localAad(LocalPurpose.mkWrapKeystoreKek, vaultId, localConfigId),
          masterKey,
        );
      } finally {
        this.#keyring.release(masterKey);
      }
      const keystore = { iv: iv.slice(), sealed: sealed.slice(), mkWrap };
      return {
        writes: [],
        deletes: [],
        result: undefined,
        cleartext: { ...this.#cleartext, keystore },
      };
    });
  }

  /** Removes the Keystore KEK state; the caller deletes the Keystore key (`android.md` §5). */
  async removeKeystore(): Promise<void> {
    await this.#run(() => {
      const { keystore, ...cleartext } = this.#cleartext;
      return { writes: [], deletes: [], result: undefined, ...(keystore ? { cleartext } : {}) };
    });
  }

  /**
   * Drops the replaced `vaultId` from the cleartext part of Local Config, once the caller deleted
   * that vault's database (D89, D96). Nothing to drop writes nothing.
   */
  async forgetReplacedVault(): Promise<void> {
    await this.#run(() => {
      const { replacesVaultId, ...cleartext } = this.#cleartext;
      return {
        writes: [],
        deletes: [],
        result: undefined,
        ...(replacesVaultId ? { cleartext } : {}),
      };
    });
  }

  /**
   * Sets the security preferences (D151). A value outside its range is refused with
   * `RangeError`, never clamped; unchanged preferences write nothing.
   */
  async setPreferences(preferences: Preferences): Promise<void> {
    const next: Preferences = {
      autoLockMinutes: preferences.autoLockMinutes,
      hiddenLockSeconds: preferences.hiddenLockSeconds,
      clipboardClearSeconds: preferences.clipboardClearSeconds,
    };
    if (!preferencesValid(next)) throw new RangeError('preference outside its range');
    await this.#run(() => {
      const held = this.#localState.preferences;
      const same = (Object.keys(next) as (keyof Preferences)[]).every((k) => next[k] === held[k]);
      return { writes: [], deletes: [], result: undefined, ...(same ? {} : { preferences: next }) };
    });
  }

  /** This device's relay settings (sync-protocol.md §4.6, D349); `undefined` is off. A copy. */
  get relay(): RelaySettings | undefined {
    this.#unlocked();
    const relay = this.#localState.relay;
    return (
      relay && { on: relay.on, relays: relay.relays.map((r) => ({ kind: r.kind, url: r.url })) }
    );
  }

  /**
   * Sets this device's relay settings, or removes them with `undefined` (sync-protocol.md §4.6,
   * D351). Settings that break §4.6 are refused with `RangeError`; unchanged ones write nothing.
   */
  async setRelay(relay: RelaySettings | undefined): Promise<void> {
    const next = relay && {
      on: relay.on,
      relays: relay.relays.map((r) => ({ kind: r.kind, url: r.url })),
    };
    if (next && !relaySettingsValid(next)) throw new RangeError('relay settings break §4.6');
    await this.#run(() => {
      const same = JSON.stringify(next) === JSON.stringify(this.#localState.relay);
      return {
        writes: [],
        deletes: [],
        result: undefined,
        ...(same ? {} : { relay: next ?? null }),
      };
    });
  }

  /** The sites the user refused offers on, on this device, ascending (extension.md §6.5, D372). A copy. */
  get saveRefused(): readonly string[] {
    this.#unlocked();
    return [...(this.#localState.saveRefused ?? [])];
  }

  /**
   * Adds `origin` to the refused sites, or takes it out (extension.md §6.5, D372). An origin filling
   * cannot use, or one more than the list holds, is refused with `RangeError`; no change writes
   * nothing.
   */
  async setSaveRefused(origin: string, refused: boolean): Promise<void> {
    if (!saveRefusedValid([origin])) throw new RangeError('not an origin filling can use');
    await this.#run(() => {
      const held = this.#localState.saveRefused ?? [];
      if (held.includes(origin) === refused) return { writes: [], deletes: [], result: undefined };
      if (refused && held.length >= MAX_SAVE_REFUSED) throw new RangeError('refused sites full');
      const saveRefused = refused ? [...held, origin].sort() : held.filter((o) => o !== origin);
      return { writes: [], deletes: [], result: undefined, saveRefused };
    });
  }

  // --- lock ------------------------------------------------------------------------------------

  get locked(): boolean {
    return this.#locked;
  }

  /**
   * Wipes every key and drops the decrypted state (overview §7, CRYPTO-INV-010). An operation in
   * progress is aborted: its promise rejects with `VaultLockedError`, though a commit already
   * handed to the store may still land.
   */
  lock(): void {
    if (this.#locked) return;
    this.#locked = true;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#keyring.wipeAll();
    for (const grant of this.#grants) grant.wipeAll();
    this.#grants.clear();
    this.#watchers.clear();
    this.#state = emptyState();
    // Sync history, devices seen and the last phrase go too; preferences and HLC are not secret.
    const { preferences, hlc } = this.#localState;
    this.#localState = { preferences, hlc };
  }

  #unlocked(): void {
    if (this.#locked) throw new VaultLockedError();
  }

  // --- reading ---------------------------------------------------------------------------------

  /**
   * Resolves once the Item Versions are verified after unlock (D277), each held or kept aside as
   * corrupt; a lock ends it early.
   */
  get verified(): Promise<void> {
    this.#unlocked();
    return this.#verified;
  }

  get vaultId(): Uint8Array {
    this.#unlocked();
    return this.#cleartext.vaultId.slice();
  }

  get deviceId(): Uint8Array {
    this.#unlocked();
    return this.#identity.deviceId.slice();
  }

  get preferences(): Preferences {
    this.#unlocked();
    return this.#localState.preferences;
  }

  /** The current Recovery Phrase, or `undefined` for a vault without a Recovery Envelope (D179). */
  get recovery(): RecoveryView | undefined {
    this.#unlocked();
    const held = this.#state.recovery;
    if (!held) return undefined;
    const { content } = held;
    return {
      keyslot: keyslotPublicKeyOf(content),
      phraseId: (content.get('phraseId') as Uint8Array).slice(),
      phraseCreatedAt: content.get('phraseCreatedAt') as number,
      writtenBy: held.header.hlc.deviceId.slice(),
    };
  }

  /**
   * Check Recovery Phrase (§5.4, D24, D180): whether `input`, the phrase as typed, opens the held
   * Recovery Envelope to this vault's Master Key and derives its recovery keyslot public key, so
   * backups open with it. Input that is not a phrase throws `PhraseRejectedError`. Writes nothing,
   * migrates nothing (only one `recordFormatVersion` exists, D38) and keeps no key it derived.
   */
  checkRecoveryPhrase(input: string): RecoveryCheck {
    this.#unlocked();
    const held = this.#state.recovery;
    if (!held) {
      const corrupt = this.#state.corrupt.some((k) => k.recordType === RecordType.recoveryEnvelope);
      return corrupt ? 'corrupt-envelope' : 'no-envelope';
    }
    const typed = new Keyring();
    try {
      return checkRecoveryEnvelope(
        held.envelope,
        this.#cleartext.vaultId,
        parseRecoveryPhrase(typed, input),
        this.#subkeys,
        keyslotPublicKeyOf(held.content),
      );
    } finally {
      typed.wipeAll();
    }
  }

  /** Why Recovery Phrase regeneration is blocked now, or `undefined` when it is possible (D185). */
  get regenerationBlock(): RegenerationBlock | undefined {
    this.#unlocked();
    const held = this.#state.recovery;
    if (!held) {
      // An envelope kept aside as corrupt is replaced by regeneration (D185).
      const corrupt = this.#state.corrupt.some((k) => k.recordType === RecordType.recoveryEnvelope);
      if (!corrupt) return { reason: 'no-envelope' };
    }
    const writableAt = this.#clock.writableAt;
    if (writableAt !== null) return { reason: 'read-only', until: writableAt };
    if (!held) return undefined;
    // Verification checked the three known keys: any other is from a newer app version (D98).
    if (held.content.size !== RECOVERY_METADATA_KEYS) return { reason: 'newer-content' };
    if (this.#clock.beyondBound(held.header.hlc)) {
      return { reason: 'future-clock', until: held.header.hlc.physicalMs - FUTURE_CLOCK_BOUND_MS };
    }
    return undefined;
  }

  /**
   * Regenerates the Recovery Phrase (§5.4, D2, D185): `kek` must open the Master Key wrap of
   * `method` (`UnlockRejectedError` otherwise), since the session holds no Master Key. One commit
   * writes a new Recovery Envelope for `entropy`, with a new `phraseId`, under an HLC above the held
   * envelope's, and records the new `phraseId` as the last one seen (D43); no other record changes.
   * A block throws `RegenerationBlockedError` before anything is opened. The Master Key and the
   * phrase-derived keys live in a keyring of their own, wiped before this returns.
   */
  regenerateRecoveryPhrase(options: RegenerateOptions): Promise<RecoveryView> {
    const { kek, method, entropy } = options;
    return this.#run(() => {
      const block = this.regenerationBlock;
      if (block) throw new RegenerationBlockedError(block);
      const scratch = new Keyring();
      try {
        const masterKey = this.#openMasterKey(scratch, kek, method);
        const recovery = deriveRecoveryKeys(scratch, entropy);
        const phraseId = randomId();
        const phraseCreatedAt = Math.floor(this.#now());
        const metadata = new Map<CborValue, CborValue>([
          ['keyslotXWingPublicKey', recovery.keyslotXWingPublicKey],
          ['phraseCreatedAt', phraseCreatedAt],
          ['phraseId', phraseId],
        ]);
        const { vaultId } = this.#cleartext;
        // A corrupt envelope's header is not trusted: only the HLC state bounds the new one.
        const hlc = this.#clock.issue(this.#state.recovery?.header.hlc);
        const h = header(
          RecordType.recoveryEnvelope,
          recoveryEnvelopeRecordId(vaultId),
          hlc,
          false,
          this.#epoch(),
        );
        const envelope = sealRecoveryEnvelope(
          h,
          vaultId,
          this.#vaultKey(h.keyEpoch),
          recovery.envelopeKey,
          masterKey,
          metadata,
        );
        return {
          writes: [{ header: h, content: metadata, envelope }],
          deletes: [],
          result: {
            keyslot: { kind: 'xwing', publicKey: recovery.keyslotXWingPublicKey.slice() },
            phraseId: phraseId.slice(),
            phraseCreatedAt,
            writtenBy: h.hlc.deviceId.slice(),
          },
          seen: { lastPhraseId: phraseId },
        };
      } finally {
        scratch.wipeAll();
      }
    });
  }

  /** The `phraseId` of the last Recovery Envelope this device has seen (D43, D48). */
  get lastPhraseId(): Uint8Array | undefined {
    this.#unlocked();
    return this.#localState.lastPhraseId?.slice();
  }

  /** The last backup made on this device (Unix ms), as Local Config records it (§13.4). */
  get lastBackupAt(): number | undefined {
    this.#unlocked();
    const at = this.#localState.lastBackupAt;
    return at === undefined ? undefined : Number(at);
  }

  /** Local Config lists peers whose records this device rejected: a backup may lack them (D115). */
  get backupMayBeIncomplete(): boolean {
    this.#unlocked();
    return (this.#localState.rejectedPeers?.length ?? 0) > 0;
  }

  // --- backup ----------------------------------------------------------------------------------

  /**
   * Makes a `.bvault` file (backup-format.md §8, D181). `kek` must open the Master Key wrap of
   * `method` (`UnlockRejectedError` otherwise), since the session holds no Master Key. Every stored
   * record is read again and verified as on receipt; one that fails, or one kept aside at unlock,
   * throws `ExportRejectedError` naming it (D64). Waits for the Item Versions to be verified
   * (D277), then streams every held blob after the records, read from storage one at a time, and
   * names the Items citing a blob not held (§8 step 5, D279). The Master Key, the file key and the
   * export KEK live in a keyring of their own, wiped before this returns. Writes nothing and issues
   * no HLC: `recordBackup` records the date once the file is saved (D291).
   */
  exportBackup(options: BackupOptions): Promise<BackupFile> {
    const { kek, method, exportPassword } = options;
    return this.#run(async () => {
      const scratch = new Keyring();
      // Held, so a lock during the export password's Argon2id wipes the Master Key (R-11).
      this.#grants.add(scratch);
      // The worker terminates itself once it answers; one never asked is terminated here.
      let derived = false;
      try {
        const [corrupt] = this.#state.corrupt;
        if (corrupt) throw new ExportRejectedError('corrupt-record', copyKey(corrupt));
        const recovery = this.recovery;
        if (!recovery) throw new ExportRejectedError('no-envelope');
        const masterKey = this.#openMasterKey(scratch, kek, method);
        const stored = await this.#store.records();
        this.#unlocked();
        this.#verifyAll(scratch, stored);
        const fileKey = generateKey(scratch);
        const recoverySlot = createRecoveryKeyslot(fileKey, recovery.keyslot);
        let keyslots: Keyslots = [recoverySlot];
        if (exportPassword) {
          derived = true;
          const { password, port } = exportPassword;
          keyslots = [recoverySlot, await createPasswordKeyslot(scratch, port, fileKey, password)];
        }
        this.#unlocked();
        const exportedAt = Math.floor(this.#now());
        // Inside the queue: no collection deletes a blob between this list and its read. A held
        // blob that fails its hash is left out and dropped: its items are named missing, and the
        // next sync asks for a good copy (A-01).
        const blobIds: Uint8Array[] = [];
        const unsound: Uint8Array[] = [];
        for (const id of await this.#store.blobIds()) {
          this.#unlocked();
          const blob = await this.#store.blob(id);
          (blob && blobMatches(blob, id) ? blobIds : unsound).push(id);
        }
        this.#unlocked();
        if (unsound.length > 0) await this.#store.deleteBlobs(unsound);
        const held = new Set(blobIds.map(idKey));
        const missing = this.#citing([...this.#cited().keys()].filter((k) => !held.has(k)));
        const parts = await sealBackup(
          fileKey,
          { phraseId: recovery.phraseId, phraseCreatedAt: recovery.phraseCreatedAt, keyslots },
          { vaultId: this.#cleartext.vaultId, exportedAt, masterKey },
          stored.map((s) => s.envelope),
          blobIds.map((id) => async () => {
            this.#unlocked();
            const blob = await this.#store.blob(id);
            if (!blob || !blobMatches(blob, id))
              throw new Error('a blob changed during the export');
            return blob;
          }),
        );
        this.#madeBackupAt = exportedAt;
        return {
          writes: [],
          deletes: [],
          result: { parts, exportedAt, missing, recoveryKeyslot: recovery.keyslot.kind },
        };
      } finally {
        scratch.wipeAll();
        this.#grants.delete(scratch);
        if (exportPassword) {
          exportPassword.password.fill(0);
          if (!derived) exportPassword.port.terminate();
        }
      }
    });
  }

  /**
   * The app reports the last file made saved (D291): records its export date as the last backup in
   * Local Config, once, in a commit of the Local Config only. With no file made since, or since the
   * last report, it commits nothing.
   */
  recordBackup(): Promise<void> {
    return this.#run(() => {
      const at = this.#madeBackupAt;
      this.#madeBackupAt = undefined;
      return {
        writes: [],
        deletes: [],
        result: undefined,
        ...(at !== undefined ? { lastBackupAt: at } : {}),
      };
    });
  }

  /** The Master Key, opened into `keyring` from the wrap of `method` (D181). */
  #openMasterKey(keyring: Keyring, kek: SymmetricKey, method: UnlockMethod): SymmetricKey {
    const { vaultId, localConfigId } = this.#cleartext;
    const opening = wrapOf(this.#cleartext, method);
    if (!opening) throw new UnlockRejectedError();
    try {
      return unwrapKey(
        keyring,
        kek,
        localAad(opening.purpose, vaultId, localConfigId),
        opening.wrap,
      );
    } catch (error) {
      if (error instanceof DecryptionError) throw new UnlockRejectedError();
      throw error;
    }
  }

  /** Verifies every stored record as `load` does (crypto-spec.md §9.5, D64); keys go to `keyring`. */
  #verifyAll(
    keyring: Keyring,
    stored: readonly StoredRecord[],
    refusal: (record: RecordKey) => Error = (k) => new ExportRejectedError('corrupt-record', k),
  ): void {
    const keys = {
      vaultId: this.#cleartext.vaultId,
      vaultKey: (epoch: number) => this.#state.vaultKeys.get(epoch),
      vaultKeyWrapKey: this.#subkeys.vaultKeyWrap,
      versionIdKey: this.#subkeys.versionId,
    };
    for (const s of stored) {
      const refuse = () => refusal(copyKey(s));
      let header: RecordHeader;
      try {
        header = verifyRecord(keyring, s.envelope, keys).envelope.header;
      } catch (error) {
        if (error instanceof CryptoError) throw refuse();
        throw error;
      }
      if (header.recordType !== s.recordType || !sameBytes(header.recordId, s.recordId)) {
        throw refuse();
      }
    }
  }

  // --- backup merge ----------------------------------------------------------------------------

  /**
   * A backup merge (overview §10, sync-protocol.md §1, D13, D57, D182): the backup's records, verified
   * under this vault's keys as on receipt, merged by the rules of sync and written with the Local
   * Config in one commit. Another vault, another Master Key, a record that fails verification or the
   * content checks, one beyond the future-clock bound or one that breaks the immutability of D42 or
   * D44 throws `MergeRejectedError` and writes nothing. Asks for no local password and issues no HLC,
   * so it runs while the vault is read-only for a clock gone back (D73). The caller wipes the
   * backup's keyring.
   */
  mergeBackup(backup: BackupRecords): Promise<MergeResult> {
    return this.#run(() => this.#merge(backup));
  }

  /**
   * backup-format.md §8 step 11 (D278, D279), once a fresh restore or a backup merge committed:
   * reads the backup's blobs in order and writes each one a held record cites and storage lacks, in
   * its own transaction; any other is dropped. A read that fails, the file having changed after the
   * first pass, stops the reading: what was written stays, and the rest waits for a sync. A blob no
   * record cites any more once written is collected. Names the Items citing a blob neither held nor
   * in the file. `VaultLockedError` once the vault is locked.
   */
  async restoreBlobs(backup: BackupBlobs): Promise<BlobRestore> {
    const lacking = new Set((await this.blobGrant().lacking()).map(idKey));
    let stopped = false;
    for (;;) {
      let next: Awaited<ReturnType<BackupBlobs['blobs']['next']>>;
      try {
        next = await backup.blobs.next();
      } catch {
        stopped = true;
        break;
      }
      if (!next) break;
      const key = idKey(next.blobId);
      if (!lacking.has(key)) continue;
      this.#unlocked();
      await this.#store.putBlob({ blobId: next.blobId.slice(), blob: next.blob });
      // As the blob phase does (A-02): its last citation may have left with a commit made since it
      // was read as lacking, whose collection did not see it (D335).
      if (!this.#cited().has(key)) void this.#runCollection().catch(() => undefined);
    }
    this.#unlocked();
    const inFile = new Set(backup.blobIds.map(idKey));
    return { stopped, missing: this.#citing([...lacking].filter((k) => !inFile.has(k))) };
  }

  #merge(backup: BackupRecords): Plan<MergeResult> {
    const { vaultId } = this.#cleartext;
    if (!sameBytes(backup.vaultId, vaultId)) throw new MergeRejectedError('different-vault');
    if (!isMasterKeyOf(backup.masterKey, this.#subkeys)) {
      throw new MergeRejectedError('master-key-mismatch');
    }
    const incoming = load(
      this.#keyring,
      backup.records,
      vaultId,
      this.#subkeys,
      this.#state.vaultKeys,
      true,
    );
    let planned = false;
    try {
      const [corrupt] = incoming.state.corrupt;
      if (corrupt) throw new MergeRejectedError('corrupt-record', copyKey(corrupt));
      const purged = [
        ...[...incoming.state.items.values()].filter((i) => i.content === null),
        ...[...incoming.state.folders.values()].filter((f) => f.folder === null),
      ].map((r) => purgeHlc(r.header));
      const beyond = [...incoming.held, ...purged].filter((h) => this.#clock.beyondBound(h));
      if (beyond.length > 0) {
        const latest = Math.max(...beyond.map((h) => h.physicalMs));
        throw new MergeRejectedError('future-clock', undefined, latest - FUTURE_CLOCK_BOUND_MS);
      }
      this.#checkImmutable(incoming.state);
      const plan = this.#mergePlan(incoming.state, backup.records);
      for (const hlc of incoming.held) this.#clock.receive(hlc);
      planned = true;
      return plan;
    } finally {
      // A held epoch keeps its own key; a new one's key is kept only if the merge goes ahead.
      for (const [epoch, key] of incoming.state.vaultKeys) {
        if (!planned || this.#state.vaultKeys.has(epoch)) this.#keyring.release(key);
      }
    }
  }

  /** sync-protocol.md §1.3: a held Vault Key epoch, or a held `phraseId`, may not change (D42, D44). */
  #checkImmutable(incoming: State): void {
    const [changed] = this.#immutableChanged(incoming);
    if (changed) throw new MergeRejectedError('immutable-record', changed);
  }

  /** The records of `incoming` that change a held immutable record (§1.3, D42, D44). */
  #immutableChanged(incoming: State): RecordKey[] {
    const changed: RecordKey[] = [];
    for (const [epoch, header] of incoming.vaultKeyHeaders) {
      const held = this.#state.vaultKeyHeaders.get(epoch);
      const heldKey = this.#state.vaultKeys.get(epoch);
      const key = incoming.vaultKeys.get(epoch);
      if (!held || !heldKey || !key) continue;
      if (compareHlc(held.hlc, header.hlc) !== 0 || !sameKey(key, heldKey)) {
        changed.push(headerKey(header));
      }
    }
    const envelope = incoming.recovery;
    const held = this.#state.recovery;
    if (
      envelope &&
      held &&
      sameBytes(phraseIdOf(envelope), phraseIdOf(held)) &&
      (compareHlc(envelope.header.hlc, held.header.hlc) !== 0 ||
        !sameContent(envelope.content, held.content))
    ) {
      changed.push(headerKey(envelope.header));
    }
    return changed;
  }

  /** The writes of a merge that passed every check (sync-protocol.md §1.2 to §1.6). */
  #mergePlan(incoming: State, records: readonly StoredRecord[]): Plan<MergeResult> {
    const envelopes = new Map(records.map((r) => [recordKeyOf(r), r.envelope]));
    const corrupt = new Set(this.#state.corrupt.map(recordKeyOf));
    const writes: Write[] = [];
    const deletes: RecordKey[] = [];
    let added = 0;
    let replaced = 0;
    const now = this.#now();
    const due = (h: RecordHeader) => h.deleted && now >= h.hlc.physicalMs + PURGE_DELAY_MS;
    const vaultKeyOf = (epoch: number) =>
      this.#state.vaultKeys.get(epoch) ?? incoming.vaultKeys.get(epoch);
    /** The backup's record as it came, or purged on arrival when it is a tombstone past its date. */
    const take = (header: RecordHeader, content: CborMap | null, held: boolean): Write => {
      const key = recordKeyOf(header);
      if (held || corrupt.has(key)) replaced += 1;
      else added += 1;
      const write: Write =
        content && due(header)
          ? {
              header,
              content: null,
              envelope: sealPurgedTombstone(
                header,
                this.#cleartext.vaultId,
                present(vaultKeyOf(header.keyEpoch)),
              ),
            }
          : { header, content, envelope: present(envelopes.get(key)) };
      writes.push(write);
      return write;
    };

    // Vault Keys of an epoch not held (§1.3); a held one was checked unchanged.
    for (const [epoch, header] of incoming.vaultKeyHeaders) {
      if (this.#state.vaultKeyHeaders.has(epoch)) continue;
      const write = take(header, null, false);
      writes[writes.length - 1] = {
        ...write,
        vaultKey: present(incoming.vaultKeys.get(epoch)),
      };
    }

    // Items, then their history (§1.3, §1.4).
    const finalItems = new Map<string, HeldItem>();
    const history = new Map<string, { itemId: Uint8Array; versions: Map<string, Candidate> }>();
    const candidates = (itemId: Uint8Array) => {
      const itemKey = idKey(itemId);
      let entry = history.get(itemKey);
      if (!entry) {
        const versions = new Map<string, Candidate>();
        for (const v of this.#state.versions.get(itemKey)?.values() ?? []) {
          versions.set(idKey(v.header.recordId), { header: v.header, held: true });
        }
        entry = { itemId, versions };
        history.set(itemKey, entry);
      }
      return entry.versions;
    };
    for (const [key, item] of incoming.items) {
      const local = this.#state.items.get(key);
      let loser: HeldItem | undefined;
      if (local) {
        if (sameVersion(local.header, item.header)) continue;
        const wins = incomingWins(local.header, item.header);
        // The same state in another format is a migration: it makes no version (D38).
        const migration = compareHlc(local.header.hlc, item.header.hlc) === 0;
        loser = migration ? undefined : wins ? local : item;
        if (!wins) {
          this.#addLoser(candidates(item.header.recordId), loser);
          continue;
        }
      }
      const write = take(item.header, item.content, local !== undefined);
      finalItems.set(key, {
        header: item.header,
        content: write.content,
        reading: write.content ? item.reading : null,
      });
      this.#addLoser(candidates(item.header.recordId), loser);
    }
    for (const versions of incoming.versions.values()) {
      for (const [versionKey, version] of versions) {
        const map = candidates(version.itemId);
        if (map.has(versionKey)) continue;
        const key = recordKeyOf(version.header);
        if (corrupt.has(key)) replaced += 1;
        map.set(versionKey, {
          header: version.header,
          held: false,
          write: {
            header: version.header,
            content: present(version.content),
            envelope: present(envelopes.get(key)),
          },
        });
      }
    }
    let versionsWritten = 0;
    const droppedLosers: { itemId: Uint8Array; title: string }[] = [];
    for (const [itemKey, { itemId, versions }] of history) {
      const item = finalItems.get(itemKey) ?? this.#state.items.get(itemKey);
      const ranked = [...versions.values()].sort((a, b) => newestFirst(a.header, b.header));
      // A purged item keeps no history once the whole transfer is merged (D137).
      const cut = item && !item.content ? 0 : HISTORY_LIMIT;
      for (const [i, c] of ranked.entries()) {
        if (i < cut) {
          if (c.write) {
            writes.push(c.write);
            versionsWritten += 1;
          }
          continue;
        }
        if (c.held)
          deletes.push({ recordType: RecordType.itemVersion, recordId: c.header.recordId });
        if (c.loser && sameBytes(c.loser.deviceId, this.#identity.deviceId)) {
          droppedLosers.push({ itemId: itemId.slice(), title: c.loser.title });
        }
      }
    }

    // Folders: the loser is dropped (§1.3).
    for (const [key, folder] of incoming.folders) {
      const local = this.#state.folders.get(key);
      if (
        local &&
        (sameVersion(local.header, folder.header) || !incomingWins(local.header, folder.header))
      ) {
        continue;
      }
      take(folder.header, folder.folder?.content ?? null, local !== undefined);
    }

    // Devices: retirement wins (D31), and the notices of D47 and D48.
    const own = idKey(this.#identity.deviceId);
    const seen = new Map<string, Uint8Array>();
    const seenRetired = new Map<string, Uint8Array>();
    for (const id of this.#localState.seenDevices ?? []) seen.set(idKey(id), id);
    for (const id of this.#localState.seenRetiredDevices ?? []) seenRetired.set(idKey(id), id);
    for (const [key, d] of this.#state.devices) {
      seen.set(key, d.header.recordId);
      if (d.device.value.retired) seenRetired.set(key, d.header.recordId);
    }
    const heldNone = this.#state.devices.size === 0;
    const newDevices: DeviceView[] = [];
    const retiredDevices: DeviceView[] = [];
    for (const [key, device] of incoming.devices) {
      const local = this.#state.devices.get(key);
      if (local) {
        const before = { header: local.header, retired: local.device.value.retired };
        const after = { header: device.header, retired: device.device.value.retired };
        // No `sameVersion` shortcut: a retired copy wins under the same header too (D261).
        if (!incomingDeviceWins(before, after)) continue;
      }
      take(device.header, device.device.content, local !== undefined);
      if (key !== own && !heldNone) {
        if (!seen.has(key)) newDevices.push(deviceView(device));
        else if (device.device.value.retired && !seenRetired.has(key)) {
          retiredDevices.push(deviceView(device));
        }
      }
    }
    for (const device of incoming.devices.values()) {
      const id = device.header.recordId;
      seen.set(idKey(id), id);
      if (device.device.value.retired) seenRetired.set(idKey(id), id);
    }

    // The Recovery Envelope: another phraseId merges by last-write-wins (§1.3, D43).
    const envelope = incoming.recovery;
    const heldEnvelope = this.#state.recovery;
    let current = heldEnvelope;
    let phraseSuperseded: PhraseName | undefined;
    if (
      envelope &&
      (!heldEnvelope ||
        (!sameBytes(phraseIdOf(envelope), phraseIdOf(heldEnvelope)) &&
          incomingWins(heldEnvelope.header, envelope.header)))
    ) {
      take(envelope.header, envelope.content, heldEnvelope !== null);
      current = envelope;
      // The envelope replaced was this device's own: its phrase is superseded (D145, D185).
      if (heldEnvelope && sameBytes(heldEnvelope.header.hlc.deviceId, this.#identity.deviceId)) {
        phraseSuperseded = {
          phraseId: phraseIdOf(heldEnvelope).slice(),
          phraseCreatedAt: heldEnvelope.content.get('phraseCreatedAt') as number,
        };
      }
    }
    const lastPhraseId = current ? phraseIdOf(current) : this.#localState.lastPhraseId;
    const previous = this.#localState.lastPhraseId;
    const phraseChanged =
      !phraseSuperseded &&
      previous !== undefined &&
      lastPhraseId !== undefined &&
      !sameBytes(previous, lastPhraseId);

    const next: Seen = {
      ...(seen.size > 0 ? { seenDevices: sortedIds([...seen.values()]) } : {}),
      ...(seenRetired.size > 0 ? { seenRetiredDevices: sortedIds([...seenRetired.values()]) } : {}),
      ...(lastPhraseId ? { lastPhraseId } : {}),
    };
    const state = this.#localState;
    const unchanged =
      sameIds(state.seenDevices, next.seenDevices) &&
      sameIds(state.seenRetiredDevices, next.seenRetiredDevices) &&
      sameIds(state.lastPhraseId && [state.lastPhraseId], next.lastPhraseId && [next.lastPhraseId]);
    return {
      writes,
      deletes,
      result: {
        added,
        replaced,
        versions: versionsWritten,
        phraseChanged,
        ...(phraseSuperseded ? { phraseSuperseded } : {}),
        newDevices,
        retiredDevices,
        droppedLosers,
      },
      ...(unchanged ? {} : { seen: next }),
    };
  }

  /** A conflict loser as an Item Version of its own `hlc` (D6, D56); a purged tombstone adds none. */
  #addLoser(map: Map<string, Candidate>, loser: HeldItem | undefined): void {
    if (!loser?.content) return;
    const itemId = loser.header.recordId;
    const vid = versionId(this.#subkeys.versionId, itemId, loser.header.hlc);
    if (map.has(idKey(vid))) return;
    const content: CborMap = new Map<CborValue, CborValue>([
      ['item', loser.content],
      ['itemId', itemId],
    ]);
    const write = this.#seal(RecordType.itemVersion, vid, loser.header.hlc, false, content);
    const title = loser.content.get('title');
    map.set(idKey(vid), {
      header: write.header,
      held: false,
      write,
      loser: { deviceId: loser.header.hlc.deviceId, title: typeof title === 'string' ? title : '' },
    });
  }

  /** Whether the Keystore KEK is set up on this device (`android.md` §5). */
  get keystoreSetUp(): boolean {
    this.#unlocked();
    return this.#cleartext.keystore !== undefined;
  }

  /** The credential ID of the passkey set up on this device, if any (§5.5). */
  get passkeyCredentialId(): Uint8Array | undefined {
    this.#unlocked();
    return this.#cleartext.prf?.credentialId.slice();
  }

  /** False while the HLC state is beyond the future-clock cap: nothing but purge writes (D73). */
  get writable(): boolean {
    this.#unlocked();
    return this.#clock.writable;
  }

  /** When writing resumes (Unix ms), or `null` when writable now. */
  get writableAt(): number | null {
    this.#unlocked();
    return this.#clock.writableAt;
  }

  /** Every item but purged tombstones, in the trash or not. */
  items(): ItemView[] {
    this.#unlocked();
    const out: ItemView[] = [];
    for (const held of this.#state.items.values()) {
      const view = this.#itemView(held);
      if (view) out.push(view);
    }
    return out;
  }

  item(id: Uint8Array): ItemView | undefined {
    this.#unlocked();
    const held = this.#state.items.get(idKey(id));
    return held ? this.#itemView(held) : undefined;
  }

  /**
   * The item's history, newest first, each version read again from storage and verified (D277).
   * Waits for the versions verified after unlock.
   */
  versions(itemId: Uint8Array): Promise<VersionView[]> {
    return this.#run(async () => {
      const held = [...(this.#state.versions.get(idKey(itemId))?.values() ?? [])].sort((a, b) =>
        newestFirst(a.header, b.header),
      );
      const result: VersionView[] = [];
      for (const v of held) {
        const content = await this.#versionContent(v);
        result.push({
          versionId: v.header.recordId.slice(),
          hlc: copyHlc(v.header.hlc),
          ...readOnlyOf(versionReading(content), this.#clock.beyondBound(v.header.hlc)),
        });
      }
      return { writes: [], deletes: [], result };
    });
  }

  /** A held version's content, read again from storage and verified as unlock verifies (D277). */
  async #versionContent(v: HeldVersion): Promise<CborMap> {
    const stored = await this.#store.record(headerKey(v.header));
    this.#unlocked();
    if (!stored) throw new RecordNotFoundError();
    const { envelope, content } = verifyRecord(this.#keyring, stored.envelope, {
      vaultId: this.#cleartext.vaultId,
      vaultKey: (epoch: number) => this.#state.vaultKeys.get(epoch),
      vaultKeyWrapKey: this.#subkeys.vaultKeyWrap,
      versionIdKey: this.#subkeys.versionId,
    });
    const itemId = content?.get('itemId');
    if (
      !content ||
      envelope.header.recordType !== v.header.recordType ||
      !sameBytes(envelope.header.recordId, v.header.recordId) ||
      !sameVersion(envelope.header, v.header) ||
      !(itemId instanceof Uint8Array) ||
      !sameBytes(itemId, v.itemId)
    ) {
      throw new ContentInvalidError('item version');
    }
    return content;
  }

  devices(): DeviceView[] {
    this.#unlocked();
    return [...this.#state.devices.values()].map(deviceView);
  }

  /**
   * Whether this device holds its own Device record. A fresh restore leaves it unregistered until
   * re-admission or its first pairing (D30, D113, D141).
   */
  get registered(): boolean {
    this.#unlocked();
    return this.#state.devices.has(idKey(this.#identity.deviceId));
  }

  /**
   * Marks another device's Device record retired (§8.4, D31, D41, D186): one commit writes it,
   * keeping its display name, date and unknown keys (D59), and records it as seen-as-retired. Its
   * HLC is above the held record's while writable, of now while that record is beyond the bound
   * (D74), and the D85 one while the vault is read-only; a retired record wins whatever its `hlc`.
   * Throws `RecordNotFoundError` for a record not held as a Device (absent or kept aside as corrupt)
   * and `RetirementRefusedError` for this device's own record or one already retired.
   */
  retireDevice(id: Uint8Array): Promise<void> {
    return this.#run(() => {
      const held = this.#state.devices.get(idKey(id));
      if (!held) throw new RecordNotFoundError();
      if (sameBytes(id, this.#identity.deviceId)) throw new RetirementRefusedError('own-device');
      if (held.device.value.retired) throw new RetirementRefusedError('already-retired');
      const content = deviceToCbor({ ...held.device.value, retired: true }, held.device.content);
      let hlc: Hlc;
      if (!this.#clock.writable) hlc = this.#clock.issueRetirement();
      else if (this.#clock.beyondBound(held.header.hlc)) hlc = this.#clock.issue();
      else hlc = this.#clock.issue(held.header.hlc);
      const write = this.#seal(RecordType.device, held.header.recordId, hlc, false, content);
      const seenRetired = [...(this.#localState.seenRetiredDevices ?? []), held.header.recordId];
      const seen = [...(this.#localState.seenDevices ?? []), held.header.recordId];
      return {
        writes: [write],
        deletes: [],
        result: undefined,
        seen: { seenDevices: sortedIds(seen), seenRetiredDevices: sortedIds(seenRetired) },
      };
    });
  }

  /**
   * Renames any Device record, this device's own and a retired one included, by plain LWW (D118):
   * one commit writes it under an HLC above the held one, keeping its other fields and unknown keys
   * (D59). An unchanged name writes nothing. Throws `RecordNotFoundError` for a record not held as a
   * Device, `RecordBlockedError('future-clock')` while the held record is beyond the bound (D74),
   * `ContentInvalidError` for an invalid name and `HlcReadOnlyError` while the vault is read-only.
   */
  renameDevice(id: Uint8Array, displayName: string): Promise<boolean> {
    return this.#run(() => {
      const held = this.#state.devices.get(idKey(id));
      if (!held) throw new RecordNotFoundError();
      if (this.#clock.beyondBound(held.header.hlc)) throw new RecordBlockedError('future-clock');
      if (held.device.value.displayName === displayName) {
        return { writes: [], deletes: [], result: false };
      }
      const content = deviceToCbor({ ...held.device.value, displayName }, held.device.content);
      const hlc = this.#clock.issue(held.header.hlc);
      const write = this.#seal(RecordType.device, held.header.recordId, hlc, false, content);
      return { writes: [write], deletes: [], result: true };
    });
  }

  /** The date of the last completed sync with each peer, ascending by `deviceId` (D34). */
  get lastSyncByPeer(): [Uint8Array, number][] {
    this.#unlocked();
    return (this.#localState.lastSyncByPeer ?? []).map(([id, at]) => [id.slice(), Number(at)]);
  }

  /** `retired-peer` when the Device record of `peerPublicKey` held here is retired (D45, D49). */
  #checkPeer(peerPublicKey: Uint8Array): void {
    this.#unlocked();
    const peer = this.#state.devices.get(idKey(deviceId(peerPublicKey)));
    if (peer?.device.value.retired) throw new JoinRejectedError('retired-peer');
  }

  /**
   * Starts a pairing on A (pairing-protocol.md §2, §8, D202): `current` must open its Master Key
   * wrap (`UnlockRejectedError` otherwise), since a pairing hands the Master Key out for good as a
   * backup does (D181). The Master Key goes to a keyring of the pairing alone. Refused with
   * `PairingRefusedError` while the vault is read-only (D102), its own Device record is retired
   * (D45) or a record is kept aside as corrupt; a device without its own Device record needs
   * `displayName` (D141), `RangeError` otherwise. `current.kek` is left to the caller.
   */
  openPairing(current: OpenPairingOptions): PairingGrant {
    this.#unlocked();
    const [corrupt] = this.#state.corrupt;
    if (corrupt) throw new PairingRefusedError('corrupt-record', copyKey(corrupt));
    if (!this.#clock.writable) throw new PairingRefusedError('read-only');
    if (this.retired) throw new PairingRefusedError('retired');
    const ownName = current.displayName;
    if (!this.registered && ownName === undefined) {
      throw new RangeError('a device without its own Device record needs its name');
    }
    const keyring = new Keyring();
    let masterKey: SymmetricKey;
    try {
      masterKey = this.#openMasterKey(keyring, current.kek, current.method);
    } catch (error) {
      keyring.wipeAll();
      throw error;
    }
    this.#grants.add(keyring);
    return {
      vaultId: this.#cleartext.vaultId.slice(),
      masterKey,
      identity: this.#identity,
      blobs: this.blobGrant(),
      checkPeer: (peerPublicKey) => {
        this.#checkPeer(peerPublicKey);
      },
      admit: (publicKey, displayName) => this.#admit(publicKey, displayName, ownName),
      records: () =>
        this.#run(async () => {
          const stored = await this.#store.records();
          this.#unlocked();
          const scratch = new Keyring();
          try {
            this.#verifyAll(scratch, stored, (k) => new PairingRefusedError('corrupt-record', k));
          } finally {
            scratch.wipeAll();
          }
          return { writes: [], deletes: [], result: stored.map((r) => r.envelope) };
        }),
      completed: (peerId) =>
        this.#run(() => ({
          writes: [],
          deletes: [],
          result: undefined,
          lastSync: [peerId, Math.floor(this.#now())] as const,
        })),
      wipe: () => {
        keyring.wipeAll();
        this.#grants.delete(keyring);
      },
    };
  }

  /** pairing-protocol.md §8 step 4 (D30, D141): B's Device record, and A's own when it has none. */
  #admit(publicKey: Uint8Array, displayName: string, ownName: string | undefined): Promise<void> {
    return this.#run(() => {
      if (publicKey.length !== PUBLIC_KEY_LENGTH) throw new RangeError('publicKey');
      const id = deviceId(publicKey);
      if (sameBytes(id, this.#identity.deviceId) || this.#state.devices.has(idKey(id))) {
        throw new PairingRefusedError('known-device');
      }
      if (!this.#clock.writable) throw new PairingRefusedError('read-only');
      const registeredAt = Math.floor(this.#now());
      const writes: Write[] = [];
      if (!this.registered) {
        if (ownName === undefined) throw new RangeError('ownName');
        const own = deviceToCbor({
          publicKey: this.#identity.publicKey,
          displayName: ownName,
          retired: false,
          registeredAt,
        });
        writes.push(
          this.#seal(RecordType.device, this.#identity.deviceId, this.#clock.issue(), false, own),
        );
      }
      const device = deviceToCbor({
        publicKey: publicKey.slice(),
        displayName,
        retired: false,
        registeredAt,
      });
      writes.push(this.#seal(RecordType.device, id, this.#clock.issue(), false, device));
      const seen = [
        ...(this.#localState.seenDevices ?? []),
        ...writes.map((w) => w.header.recordId),
      ];
      return {
        writes,
        deletes: [],
        result: undefined,
        // Written here: no new-device notice follows (D48).
        seen: { seenDevices: sortedIds(seen) },
      };
    });
  }

  /** Whether this device's own Device record is retired: the persistent D41 notice. */
  get retired(): boolean {
    this.#unlocked();
    return this.#state.devices.get(idKey(this.#identity.deviceId))?.device.value.retired === true;
  }

  /**
   * The relay topic of this vault (sync-protocol.md §4.4, D349): one per vault, the same on every
   * device and fixed in time, from `K_relayTopic`. A copy.
   */
  relayTopic(): Uint8Array {
    this.#unlocked();
    return deriveRelayTopic(this.#subkeys.relayTopic, this.vaultId);
  }

  /**
   * Starts a sync with the peer the user picked (sync-protocol.md §3, D113, D216): refused with
   * `SyncRefusedError` unless this device holds its own Device record, not retired, and the peer's,
   * not retired. A read-only vault and a record kept aside as corrupt still sync (§1.5, §7). For a
   * `retirement` notice, the peer's must be retired instead: the session then sends it only that
   * record (§6, D45, D219).
   */
  openSync(peerDeviceId: Uint8Array, purpose: SyncPurpose = 'sync'): SyncGrant {
    this.#unlocked();
    if (!this.registered) throw new SyncRefusedError('unregistered');
    if (this.retired) throw new SyncRefusedError('retired');
    const peer = this.#state.devices.get(idKey(peerDeviceId));
    if (!peer || sameBytes(peerDeviceId, this.#identity.deviceId)) {
      throw new SyncRefusedError('unknown-peer');
    }
    const retired = peer.device.value.retired;
    if (purpose === 'sync' && retired) throw new SyncRefusedError('retired-peer');
    if (purpose === 'retirement' && !retired) throw new SyncRefusedError('not-retired');
    const id = peerDeviceId.slice();
    return {
      identity: this.#identity,
      syncPskKey: this.#subkeys.syncPsk,
      vaultId: this.vaultId,
      blobs: this.blobGrant(),
      peerPublicKey: peer.device.value.publicKey.slice(),
      peerDeviceId: id,
      peerName: peer.device.value.displayName,
      peerRetirement: () => this.#run(() => this.#peerRetirement(id)),
      mergeOwnRetirement: (envelope) => this.#run(() => this.#ownRetirement(envelope)),
      summary: () => this.#run(() => ({ writes: [], deletes: [], result: this.#summary() })),
      records: (selected) => this.#run(() => this.#syncRecords(selected)),
      merge: (envelopes) => this.#run(() => this.#syncMerge(envelopes, id, false)),
      mergeLive: (envelopes) => this.#run(() => this.#syncMerge(envelopes, id, true)),
      watch: (watcher) => {
        this.#unlocked();
        const own = (envelopes: readonly Uint8Array[]) => {
          watcher(envelopes);
        };
        this.#watchers.add(own);
        return () => {
          this.#watchers.delete(own);
        };
      },
    };
  }

  /**
   * What automatic sync needs to read payloads from every peer at once (sync-protocol.md §3, §4.4,
   * D349): refused as `openSync` refuses this device, unregistered or retired. Each session still
   * takes its own grant from `openSync`.
   */
  openMesh(): MeshGrant {
    this.#unlocked();
    if (!this.registered) throw new SyncRefusedError('unregistered');
    if (this.retired) throw new SyncRefusedError('retired');
    const own = idKey(this.#identity.deviceId);
    return {
      deviceId: this.#identity.deviceId.slice(),
      identity: this.#identity,
      syncPskKey: this.#subkeys.syncPsk,
      vaultId: this.vaultId,
      topic: this.relayTopic(),
      peers: () => {
        this.#unlocked();
        return [...this.#state.devices.entries()]
          .filter(([key]) => key !== own)
          .map(([, held]) => ({
            deviceId: held.header.recordId.slice(),
            publicKey: held.device.value.publicKey.slice(),
            retired: held.device.value.retired,
          }));
      },
    };
  }

  /** §7: every header held; a record kept aside as corrupt is in none of these maps. */
  #summary(): RecordSummary[] {
    const state = this.#state;
    const headers: RecordHeader[] = [
      ...state.vaultKeyHeaders.values(),
      ...[...state.items.values()].map((h) => h.header),
      ...[...state.versions.values()].flatMap((byId) => [...byId.values()].map((h) => h.header)),
      ...[...state.folders.values()].map((h) => h.header),
      ...[...state.devices.values()].map((h) => h.header),
      ...(state.recovery ? [state.recovery.header] : []),
    ];
    return headers.map((h) => ({
      recordFormatVersion: h.recordFormatVersion,
      recordType: h.recordType,
      recordId: h.recordId.slice(),
      hlc: copyHlc(h.hlc),
      deleted: h.deleted,
      keyEpoch: h.keyEpoch,
    }));
  }

  /** §8 with D181: what is sent is read again from storage and verified, as an export does. */
  async #syncRecords(
    selected: readonly { readonly recordType: number; readonly recordId: Uint8Array }[],
  ): Promise<Plan<Uint8Array[]>> {
    const stored = new Map((await this.#store.records()).map((r) => [recordKeyOf(r), r]));
    this.#unlocked();
    const sent = selected.flatMap((k) => stored.get(recordKeyOf(k)) ?? []);
    const scratch = new Keyring();
    try {
      this.#verifyAll(scratch, sent, (k) => new SyncRejectedError('verification-failed', k));
    } finally {
      scratch.wipeAll();
    }
    return { writes: [], deletes: [], result: sent.map((r) => r.envelope.slice()) };
  }

  /** §9: the merge of a re-admission, with what a sync does differently (D222). */
  #syncMerge(
    envelopes: readonly Uint8Array[],
    peerId: Uint8Array,
    live: boolean,
  ): Plan<SyncResult> {
    const transfer = this.#transferMerge(envelopes, peerId, 'sync');
    // §9 (D68, D115): recorded on a rejection for format or type, removed after a transfer with
    // none, but never by a live one, which holds only pushed writes (D227).
    const unsupported = transfer.result.rejected.some((r) => r.reason === 'unsupported-format');
    const rejectedPeers =
      unsupported || !live ? this.#withRejected(peerId, unsupported) : undefined;
    const plan = rejectedPeers
      ? { ...transfer, seen: { ...transfer.seen, rejectedPeers } }
      : transfer;
    const own = idKey(this.#identity.deviceId);
    const ownRetired = plan.writes.some(
      (w) =>
        w.header.recordType === (RecordType.device as number) &&
        idKey(w.header.recordId) === own &&
        this.#state.devices.get(own)?.device.value.retired !== true,
    );
    const written = plan.writes.map((w) => w.envelope.slice());
    return { ...plan, result: { ...plan.result, ownRetired, written } };
  }

  /** §6: the peer's retired Device record as stored, verified again (D181), or nothing to send. */
  async #peerRetirement(peerId: Uint8Array): Promise<Plan<Uint8Array | undefined>> {
    const held = this.#state.devices.get(idKey(peerId));
    if (!held?.device.value.retired) return { writes: [], deletes: [], result: undefined };
    const stored = (await this.#store.records()).find(
      (r) => r.recordType === RecordType.device && sameBytes(r.recordId, peerId),
    );
    this.#unlocked();
    const refuse = () => new SyncRejectedError('verification-failed');
    if (!stored) throw refuse();
    const scratch = new Keyring();
    try {
      this.#verifyAll(scratch, [stored], refuse);
    } finally {
      scratch.wipeAll();
    }
    // The record held is the one stored: every commit writes both, and an HLC names one write.
    if (compareHlc(decodeEnvelope(stored.envelope).header.hlc, held.header.hlc) !== 0) {
      throw refuse();
    }
    return { writes: [], deletes: [], result: stored.envelope.slice() };
  }

  /** §6: a received `retired`, merged only when it is this device's own record, retired. */
  #ownRetirement(envelope: Uint8Array): Plan<MergeResult> {
    const refuse = () => new SyncRejectedError('protocol-error');
    let decoded: Envelope;
    try {
      decoded = decodeEnvelope(envelope);
    } catch (error) {
      if (error instanceof NewerRecordError || error instanceof RecordRejectedError) throw refuse();
      /* v8 ignore next */
      throw error;
    }
    const { header } = decoded;
    if (
      header.recordType !== (RecordType.device as number) ||
      !sameBytes(header.recordId, this.#identity.deviceId) ||
      this.#clock.beyondBound(header.hlc)
    ) {
      throw refuse();
    }
    // One Device record: no Vault Key is loaded, so none to release, unlike a whole transfer.
    const records = [{ ...headerKey(header), envelope: encodeEnvelope(decoded) }];
    const incoming = load(
      this.#keyring,
      records,
      this.#cleartext.vaultId,
      this.#subkeys,
      this.#state.vaultKeys,
    );
    if (incoming.state.corrupt.length > 0) throw refuse();
    const own = incoming.state.devices.get(idKey(this.#identity.deviceId));
    if (!own?.device.value.retired) throw refuse();
    const plan = this.#mergePlan(incoming.state, records);
    for (const hlc of incoming.held) this.#clock.receive(hlc);
    return plan;
  }

  /**
   * Starts a re-admission (pairing-protocol.md §2, §9, D206): refused with `PairingRefusedError`
   * while the vault is read-only (D102), its own Device record is retired (D45) or a record is kept
   * aside as corrupt, since every record is sent. Asks for no password: no key leaves the session.
   */
  openReadmission(): ReadmissionGrant {
    this.#unlocked();
    const [corrupt] = this.#state.corrupt;
    if (corrupt) throw new PairingRefusedError('corrupt-record', copyKey(corrupt));
    if (!this.#clock.writable) throw new PairingRefusedError('read-only');
    if (this.retired) throw new PairingRefusedError('retired');
    return {
      identity: this.#identity,
      blobs: this.blobGrant(),
      mac: (role, handshakeHash) => {
        this.#unlocked();
        return readmissionMac(this.#subkeys.readmission, role, handshakeHash);
      },
      checkMac: (role, handshakeHash, mac) => {
        this.#unlocked();
        return checkReadmissionMac(this.#subkeys.readmission, role, handshakeHash, mac);
      },
      held: (peerPublicKey) => {
        this.#unlocked();
        return {
          own: this.registered,
          peer: this.#state.devices.has(idKey(deviceId(peerPublicKey))),
        };
      },
      checkPeer: (peerPublicKey) => {
        this.#checkPeer(peerPublicKey);
      },
      admit: (writes, peerPublicKey, peerName, ownName) =>
        this.#readmissionAdmit(writes, peerPublicKey, peerName, ownName),
      records: () =>
        this.#run(async () => {
          const stored = await this.#store.records();
          this.#unlocked();
          const scratch = new Keyring();
          try {
            this.#verifyAll(scratch, stored, (k) => new PairingRefusedError('corrupt-record', k));
          } finally {
            scratch.wipeAll();
          }
          return { writes: [], deletes: [], result: stored.map((r) => r.envelope) };
        }),
      merge: async (envelopes, peerPublicKey) => {
        const peerId = deviceId(peerPublicKey);
        try {
          return await this.#run(() => this.#transferMerge(envelopes, peerId, 'readmission'));
        } catch (error) {
          // The abort writes no record, only the peer for the export warning (D68, D206, D227).
          if (error instanceof JoinRejectedError && error.reason === 'unsupported-format') {
            await this.#recordRejected(peerId);
          }
          throw error;
        }
      },
    };
  }

  /** pairing-protocol.md §9 step 4 (D35, D49). */
  #readmissionAdmit(
    writes: { readonly own: boolean; readonly peer: boolean },
    peerPublicKey: Uint8Array,
    peerName: string,
    ownName: string,
  ): Promise<void> {
    return this.#run(() => {
      if (peerPublicKey.length !== PUBLIC_KEY_LENGTH) throw new RangeError('peerPublicKey');
      const id = deviceId(peerPublicKey);
      if (sameBytes(id, this.#identity.deviceId)) throw new JoinRejectedError('protocol-error');
      if (writes.peer && this.#state.devices.has(idKey(id))) {
        throw new JoinRejectedError('protocol-error');
      }
      if (writes.own && this.registered) throw new JoinRejectedError('protocol-error');
      if (!writes.own && !writes.peer) return { writes: [], deletes: [], result: undefined };
      if (!this.#clock.writable) throw new PairingRefusedError('read-only');
      const registeredAt = Math.floor(this.#now());
      const out: Write[] = [];
      const record = (publicKey: Uint8Array, recordId: Uint8Array, displayName: string) => {
        const content = deviceToCbor({ publicKey, displayName, retired: false, registeredAt });
        out.push(this.#seal(RecordType.device, recordId, this.#clock.issue(), false, content));
      };
      if (writes.own) record(this.#identity.publicKey, this.#identity.deviceId, ownName);
      if (writes.peer) record(peerPublicKey.slice(), id, peerName);
      const seen = [...(this.#localState.seenDevices ?? []), ...out.map((w) => w.header.recordId)];
      return {
        writes: out,
        deletes: [],
        result: undefined,
        // Written here: no new-device notice follows (D48).
        seen: { seenDevices: sortedIds(seen) },
      };
    });
  }

  /**
   * sync-protocol.md §2.3 with D206, and §9 with D222: reject and report, merge the rest, record the
   * sync. A re-admission refuses the whole transfer for a newer record or the peer's own record
   * retired; a sync rejects the one and merges the other, which the check of §6 then finds.
   */
  #transferMerge(
    envelopes: readonly Uint8Array[],
    peerId: Uint8Array,
    kind: 'readmission' | 'sync',
  ): Plan<ReadmissionResult> {
    const { vaultId } = this.#cleartext;
    const rejected: RejectedRecord[] = [];
    const decoded = envelopes.map((envelope): Envelope | 'newer' | undefined => {
      try {
        return decodeEnvelope(envelope);
      } catch (error) {
        if (error instanceof NewerRecordError) {
          // A re-admission refuses the whole transfer before anything else (D206).
          if (kind === 'readmission') throw new JoinRejectedError('unsupported-format');
          return 'newer';
        }
        if (error instanceof RecordRejectedError) return undefined;
        throw error;
      }
    });
    const identities = new Set<string>();
    let candidates: StoredRecord[] = [];
    for (const e of decoded) {
      if (e === 'newer') {
        rejected.push({ reason: 'unsupported-format' });
        continue;
      }
      if (!e) {
        rejected.push({ reason: 'verification-failed' });
        continue;
      }
      const key = recordKeyOf(e.header);
      if (identities.has(key)) {
        throw kind === 'sync'
          ? new SyncRejectedError('protocol-error')
          : new JoinRejectedError('protocol-error');
      }
      identities.add(key);
      const recordKey = headerKey(e.header);
      // Empty `ct`: a purged tombstone, judged by its purge date (D262). One that is not fails
      // verification anyway.
      const purged = e.header.deleted && e.ct.c.length === TAG_LENGTH;
      if (this.#clock.beyondBound(purged ? purgeHlc(e.header) : e.header.hlc)) {
        rejected.push({ reason: 'future-clock', record: recordKey });
        continue;
      }
      candidates.push({ ...recordKey, envelope: encodeEnvelope(e) });
    }
    // Verification and immutability, until what is left passes both: a rejected Vault Key takes the
    // records of its epoch with it.
    for (;;) {
      const incoming = load(
        this.#keyring,
        candidates,
        vaultId,
        this.#subkeys,
        this.#state.vaultKeys,
        true,
      );
      let planned = false;
      try {
        const bad = new Map<string, RejectedRecord>();
        for (const k of incoming.state.corrupt) {
          bad.set(recordKeyOf(k), { reason: 'verification-failed', record: copyKey(k) });
        }
        for (const k of this.#immutableChanged(incoming.state)) {
          bad.set(recordKeyOf(k), { reason: 'immutable-record', record: k });
        }
        if (bad.size > 0) {
          rejected.push(...bad.values());
          candidates = candidates.filter((c) => !bad.has(recordKeyOf(c)));
          continue;
        }
        if (
          kind === 'readmission' &&
          incoming.state.devices.get(idKey(peerId))?.device.value.retired
        ) {
          throw new JoinRejectedError('retired-peer');
        }
        const plan = this.#mergePlan(incoming.state, candidates);
        for (const hlc of incoming.held) this.#clock.receive(hlc);
        planned = true;
        return {
          ...plan,
          result: { ...plan.result, rejected },
          lastSync: [peerId, Math.floor(this.#now())] as const,
        };
      } finally {
        for (const [epoch, key] of incoming.state.vaultKeys) {
          if (!planned || this.#state.vaultKeys.has(epoch)) this.#keyring.release(key);
        }
      }
    }
  }

  /** Every folder but purged tombstones, in the trash or not. */
  folders(): FolderView[] {
    this.#unlocked();
    const out: FolderView[] = [];
    for (const held of this.#state.folders.values()) {
      if (held.folder) out.push(this.#folderView(held as LiveFolder));
    }
    return out;
  }

  folder(id: Uint8Array): FolderView | undefined {
    this.#unlocked();
    const held = this.#state.folders.get(idKey(id));
    return held?.folder ? this.#folderView(held as LiveFolder) : undefined;
  }

  /**
   * The tree of folders and items not in the trash, derived at read time (D14). Siblings sort by
   * `compare` on the name, the UI's collation, then by ID.
   */
  tree(compare: (a: string, b: string) => number = new Intl.Collator().compare): FolderTree {
    this.#unlocked();
    const folders = this.folders().filter((f) => !f.inTrash);
    const items: TreeItem[] = [];
    for (const held of this.#state.items.values()) {
      const view = this.#itemView(held);
      if (!view || view.inTrash || !held.content) continue;
      const title = held.content.get('title');
      const folderId = held.content.get('folderId');
      items.push({
        ...view,
        name: typeof title === 'string' ? title : '',
        ...(isId(folderId) ? { folderId: folderId.slice() } : {}),
      });
    }
    return buildTree(folders, items, compare);
  }

  #folderView(held: LiveFolder): FolderView {
    const { header } = held;
    const { value, unknownKeys } = held.folder;
    return {
      id: header.recordId.slice(),
      hlc: copyHlc(header.hlc),
      name: value.name,
      ...(value.parentId ? { parentId: value.parentId.slice() } : {}),
      inTrash: header.deleted,
      ...(value.trashOperationId ? { trashOperationId: value.trashOperationId.slice() } : {}),
      ...(header.deleted ? { purgeAt: header.hlc.physicalMs + PURGE_DELAY_MS } : {}),
      unknownKeys,
      ...(this.#clock.beyondBound(header.hlc) ? { readOnly: 'future-clock' as const } : {}),
    };
  }

  /** Records that failed verification at unlock: shown as corrupt, never written. */
  corrupt(): RecordKey[] {
    this.#unlocked();
    return this.#state.corrupt.map((k) => ({ recordType: k.recordType, recordId: k.recordId }));
  }

  #itemView(held: HeldItem): ItemView | undefined {
    if (!held.reading) return undefined;
    const { header } = held;
    return {
      id: header.recordId.slice(),
      hlc: copyHlc(header.hlc),
      inTrash: header.deleted,
      ...(header.deleted ? { purgeAt: header.hlc.physicalMs + PURGE_DELAY_MS } : {}),
      ...readOnlyOf(held.reading, this.#clock.beyondBound(header.hlc)),
    };
  }

  // --- item operations -------------------------------------------------------------------------

  /**
   * A new item at the given folder or the vault root; returns its ID. No history. `blobs` are the
   * blobs of its new attachments, written in the same commit (attachments.md §4).
   */
  createItem(input: ItemInput, blobs: readonly StoredBlob[] = []): Promise<Uint8Array> {
    return this.#run(() => {
      if (input.folderId) this.#target(input.folderId);
      const content = itemToCbor(liveItem(input, input.folderId), false);
      checkCap(content);
      checkBlobs(content, blobs);
      const id = randomId();
      const write = this.#seal(RecordType.item, id, this.#clock.issue(), false, content);
      return { writes: [write], deletes: [], result: id.slice(), blobs };
    });
  }

  /**
   * A new item with item `id`'s current content, a new ID and no history (D135), its title
   * followed by `suffix`, the localized " (copy)" (D169). It goes in the folder where the original
   * is displayed: the vault root when the orphan rule applies (D156). Blocked for content from a
   * newer app version and for an item in the trash; allowed beyond the future-clock bound, since
   * the copy takes a fresh HLC (D140). Refused when the suffix takes the title or the item past
   * its cap.
   */
  duplicateItem(id: Uint8Array, suffix: string): Promise<Uint8Array> {
    return this.#run(() => {
      const held = this.#state.items.get(idKey(id));
      if (!held) throw new RecordNotFoundError();
      if (!held.content || !held.reading) throw new RecordBlockedError('purged');
      if (held.reading.readOnly) throw new RecordBlockedError('newer-content');
      if (held.header.deleted) throw new RecordBlockedError('in-trash');
      const { item } = (held as LiveItem).reading;
      const title = `${item.title}${suffix}`;
      if (codePointLength(title) > TITLE_MAX) throw new ContentInvalidError('title');
      // As the tree places it (overview §9.3): in its folder only while that folder is live here.
      const parent = item.folderId ? this.#state.folders.get(idKey(item.folderId)) : undefined;
      const folderId = parent?.folder && !parent.header.deleted ? item.folderId : undefined;
      const content = itemToCbor(liveItem({ ...item, title }, folderId), false);
      checkCap(content);
      const copy = randomId();
      const write = this.#seal(RecordType.item, copy, this.#clock.issue(), false, content);
      return { writes: [write], deletes: [], result: copy.slice() };
    });
  }

  /**
   * Edits or moves an item: its previous state becomes an Item Version (D6). Unchanged content
   * writes nothing and returns false (D165). `blobs` are the blobs of its new attachments, written
   * in the same commit (attachments.md §4).
   */
  updateItem(
    id: Uint8Array,
    input: ItemInput,
    blobs: readonly StoredBlob[] = [],
  ): Promise<boolean> {
    return this.#run(() => {
      const held = this.#editable(id, false);
      const current = held.reading.item.folderId;
      if (input.folderId && !(current && sameBytes(current, input.folderId))) {
        this.#target(input.folderId);
      }
      const content = itemToCbor(liveItem(input, input.folderId), false);
      checkBlobs(content, blobs);
      if (sameContent(content, held.content)) return { writes: [], deletes: [], result: false };
      return { ...this.#replace(held, content, false), result: true, blobs };
    });
  }

  /** Moves an item to the trash under a new `trashOperationId` (D14, D27). */
  trashItem(id: Uint8Array): Promise<void> {
    return this.#run(() => {
      const held = this.#editable(id, false);
      const trashed: Item = { ...held.reading.item, trashOperationId: randomId() };
      return { ...this.#replace(held, itemToCbor(trashed, true), true), result: undefined };
    });
  }

  /**
   * Restores an item from the trash, dropping `trashOperationId`. Under a parent folder in the
   * trash it moves to the vault root (D112).
   */
  restoreItem(id: Uint8Array): Promise<void> {
    return this.#run(() => {
      const held = this.#editable(id, true);
      const { item } = held.reading;
      const parent = item.folderId ? this.#state.folders.get(idKey(item.folderId)) : undefined;
      const folderId = parent?.header.deleted ? undefined : item.folderId;
      const content = itemToCbor(liveItem(item, folderId), false);
      return { ...this.#replace(held, content, false), result: undefined };
    });
  }

  /**
   * Writes a version's content as the item's new state (D111), without its `trashOperationId`
   * (D143). Blocked while the item is in the trash or either is read-only. Returns false when the
   * content equals the current one.
   */
  restoreVersion(itemId: Uint8Array, versionIdOf: Uint8Array): Promise<boolean> {
    return this.#run(async () => {
      this.#editable(itemId, false);
      const version = this.#state.versions.get(idKey(itemId))?.get(idKey(versionIdOf));
      if (!version) throw new RecordNotFoundError();
      const reading = versionReading(await this.#versionContent(version));
      // Read again: the item may have changed while its version was read.
      const held = this.#editable(itemId, false);
      if (reading.readOnly) throw new RecordBlockedError('newer-content');
      if (this.#clock.beyondBound(version.header.hlc)) {
        throw new RecordBlockedError('future-clock');
      }
      const content = itemToCbor(liveItem(reading.item, reading.item.folderId), false);
      if (sameContent(content, held.content)) return { writes: [], deletes: [], result: false };
      return { ...this.#replace(held, content, false), result: true };
    });
  }

  /** The held item, if it may be written: not purged, not read-only, in the trash or not. */
  #editable(id: Uint8Array, inTrash: boolean): LiveItem {
    const held = this.#state.items.get(idKey(id));
    if (!held) throw new RecordNotFoundError();
    if (!held.content || !held.reading) throw new RecordBlockedError('purged');
    if (held.reading.readOnly) throw new RecordBlockedError('newer-content');
    if (this.#clock.beyondBound(held.header.hlc)) throw new RecordBlockedError('future-clock');
    if (held.header.deleted !== inTrash) {
      throw new RecordBlockedError(inTrash ? 'not-in-trash' : 'in-trash');
    }
    return held as LiveItem;
  }

  /** The writes replacing `held` with `content`: its Item Version, the cut, the new state. */
  #replace(held: LiveItem, content: CborMap, deleted: boolean): Omit<Plan<never>, 'result'> {
    checkCap(content);
    const hlc = this.#clock.issue(held.header.hlc);
    const history = this.#snapshot(held);
    const write = this.#seal(RecordType.item, held.header.recordId, hlc, deleted, content);
    return { writes: [...history.writes, write], deletes: history.deletes };
  }

  /** `held` as an Item Version with its own `hlc` (D6), and the versions the cut drops. */
  #snapshot(held: LiveItem): Omit<Plan<never>, 'result'> {
    const itemId = held.header.recordId;
    const vid = versionId(this.#subkeys.versionId, itemId, held.header.hlc);
    const existing = [...(this.#state.versions.get(idKey(itemId))?.values() ?? [])];
    if (existing.some((v) => sameBytes(v.header.recordId, vid))) {
      return { writes: [], deletes: [] };
    }
    const content: CborMap = new Map<CborValue, CborValue>([
      ['item', held.content],
      ['itemId', itemId],
    ]);
    const write = this.#seal(RecordType.itemVersion, vid, held.header.hlc, false, content);
    const ranked = [...existing.map((v) => v.header), write.header].sort(newestFirst);
    const dropped = ranked.slice(HISTORY_LIMIT);
    return {
      writes: dropped.includes(write.header) ? [] : [write],
      deletes: dropped
        .filter((h) => h !== write.header)
        .map((h) => ({ recordType: RecordType.itemVersion, recordId: h.recordId })),
    };
  }

  // --- bulk actions (D347) ---------------------------------------------------------------------

  /** Sends the marked items to the trash in one commit, under one new `trashOperationId`. */
  trashItems(ids: readonly Uint8Array[]): Promise<void> {
    return this.#run(() => {
      const op = randomId();
      return this.#bulkPlan(this.#marked(ids, false), (item) =>
        itemToCbor({ ...item, trashOperationId: op }, true),
      );
    }).then(() => undefined);
  }

  /** Restores the marked items from the trash in one commit, each as `restoreItem` does (D112). */
  restoreItems(ids: readonly Uint8Array[]): Promise<void> {
    return this.#run(() =>
      this.#bulkPlan(this.#marked(ids, true), (item) => {
        const parent = item.folderId ? this.#state.folders.get(idKey(item.folderId)) : undefined;
        return itemToCbor(
          liveItem(item, parent?.header.deleted ? undefined : item.folderId),
          false,
        );
      }),
    ).then(() => undefined);
  }

  /** Moves the marked items to `folderId` (absent: the vault root); returns how many moved. */
  moveItems(ids: readonly Uint8Array[], folderId?: Uint8Array): Promise<number> {
    return this.#run(() => {
      const marked = this.#marked(ids, false);
      if (folderId) this.#target(folderId);
      return this.#bulkPlan(marked, (item) => itemToCbor(liveItem(item, folderId), false));
    });
  }

  /** Adds one tag to the marked items lacking it, in any case; returns how many changed. */
  addTag(ids: readonly Uint8Array[], tag: string): Promise<number> {
    return this.#run(() => {
      const added = bulkTag(tag);
      const marked = this.#marked(ids, false);
      const key = added.toLowerCase();
      const full = marked.filter(({ reading: { item } }) => {
        return item.tags.length >= TAGS_MAX && !item.tags.some((t) => t.toLowerCase() === key);
      });
      if (full.length > 0) {
        throw new BulkBlockedError(
          full.map((h) => ({ recordId: h.header.recordId.slice(), reason: 'tag-limit' as const })),
        );
      }
      return this.#bulkPlan(marked, (item) =>
        itemToCbor(
          liveItem({ ...item, tags: normalizeTags([...item.tags, added]) }, item.folderId),
          false,
        ),
      );
    });
  }

  /** Removes one tag, in any case, from the marked items; returns how many changed. */
  removeTag(ids: readonly Uint8Array[], tag: string): Promise<number> {
    return this.#run(() => {
      const key = bulkTag(tag).toLowerCase();
      return this.#bulkPlan(this.#marked(ids, false), (item) => {
        const tags = item.tags.filter((t) => t.toLowerCase() !== key);
        return itemToCbor(liveItem({ ...item, tags }, item.folderId), false);
      });
    });
  }

  /**
   * The marked items, each held once and every one writable in the trash state asked, or a
   * refusal of the whole action listing those that are not.
   */
  #marked(ids: readonly Uint8Array[], inTrash: boolean): LiveItem[] {
    if (ids.length === 0) throw new RangeError('no marked items');
    const seen = new Set<string>();
    const marked: LiveItem[] = [];
    const blocked: BulkBlockedItem[] = [];
    for (const id of ids) {
      const key = idKey(id);
      if (seen.has(key)) throw new RangeError('an item is marked twice');
      seen.add(key);
      const held = this.#state.items.get(key);
      if (!held) throw new RecordNotFoundError();
      let reason: BulkBlockedItem['reason'] | undefined;
      if (!held.content || !held.reading) reason = 'purged';
      else if (held.reading.readOnly) reason = 'newer-content';
      else if (this.#clock.beyondBound(held.header.hlc)) reason = 'future-clock';
      else if (held.header.deleted !== inTrash) reason = inTrash ? 'not-in-trash' : 'in-trash';
      if (reason) blocked.push({ recordId: held.header.recordId.slice(), reason });
      else marked.push(held as LiveItem);
    }
    if (blocked.length > 0) throw new BulkBlockedError(blocked);
    return marked;
  }

  /** One commit replacing each marked item whose content `change` alters; counts them. */
  #bulkPlan(marked: readonly LiveItem[], change: (item: Item) => CborMap): Plan<number> {
    const writes: Write[] = [];
    const deletes: RecordKey[] = [];
    let changed = 0;
    for (const held of marked) {
      const content = change(held.reading.item);
      if (sameContent(content, held.content)) continue;
      // Only a trashed item holds a `trashOperationId` (record-content.md §6).
      const plan = this.#replace(held, content, content.has('trashOperationId'));
      writes.push(...plan.writes);
      deletes.push(...plan.deletes);
      changed++;
    }
    return { writes, deletes, result: changed };
  }

  // --- import ----------------------------------------------------------------------------------

  /**
   * An import (overview §15, D125): a new folder `name` at the vault root, each source folder path
   * as its subfolders, and every item with the blobs of its attachments, in one commit with new
   * IDs, new HLCs and no history (attachments.md §8). Returns the landing folder's ID.
   */
  importItems(name: string, items: readonly MappedItem[]): Promise<Uint8Array> {
    return this.#run(() => {
      const writes: Write[] = [];
      const blobs: StoredBlob[] = [];
      const folder = (folderName: string, parentId?: Uint8Array): Uint8Array => {
        const content = folderToCbor(
          { name: folderName, ...(parentId ? { parentId } : {}) },
          false,
        );
        const id = randomId();
        writes.push(this.#seal(RecordType.folder, id, this.#clock.issue(), false, content));
        return id;
      };
      const landing = folder(name);
      const paths = new Map<string, Uint8Array>();
      for (const { item, folder: path, blobs: held = [] } of items) {
        let parentId = landing;
        for (let depth = 1; depth <= path.length; depth++) {
          const key = JSON.stringify(path.slice(0, depth));
          const known = paths.get(key) ?? folder(path[depth - 1] ?? '', parentId);
          paths.set(key, known);
          parentId = known;
        }
        const content = itemToCbor(liveItem(item, parentId), false);
        checkCap(content);
        checkBlobs(content, held);
        blobs.push(...held);
        writes.push(this.#seal(RecordType.item, randomId(), this.#clock.issue(), false, content));
      }
      return { writes, deletes: [], result: landing.slice(), blobs };
    });
  }

  // --- folder operations -----------------------------------------------------------------------

  /** A new folder under `parentId`, a folder not in the trash, or at the vault root. */
  createFolder(name: string, parentId?: Uint8Array): Promise<Uint8Array> {
    return this.#run(() => {
      if (parentId) this.#target(parentId);
      const content = folderToCbor({ name, ...(parentId ? { parentId } : {}) }, false);
      const id = randomId();
      const write = this.#seal(RecordType.folder, id, this.#clock.issue(), false, content);
      return { writes: [write], deletes: [], result: id.slice() };
    });
  }

  /** Renames a folder, keeping its unknown keys (D59). An unchanged name writes nothing. */
  renameFolder(id: Uint8Array, name: string): Promise<boolean> {
    return this.#run(() => {
      const held = this.#editableFolder(id, false);
      if (held.folder.value.name === name) return { writes: [], deletes: [], result: false };
      const write = this.#folderWrite(held, { ...held.folder.value, name }, false);
      return { writes: [write], deletes: [], result: true };
    });
  }

  /**
   * Moves a folder under `parentId` or to the vault root. Refused into a folder in the trash or
   * into its own subtree as shown (D171). An unchanged parent writes nothing.
   */
  moveFolder(id: Uint8Array, parentId?: Uint8Array): Promise<boolean> {
    return this.#run(() => {
      const held = this.#editableFolder(id, false);
      const { parentId: current, ...rest } = held.folder.value;
      if (parentId && current ? sameBytes(parentId, current) : parentId === current) {
        return { writes: [], deletes: [], result: false };
      }
      if (parentId) {
        this.#target(parentId);
        if (isWithin(this.#parents(), idKey(parentId), idKey(id))) {
          throw new RecordBlockedError('cycle');
        }
      }
      const write = this.#folderWrite(held, { ...rest, ...(parentId ? { parentId } : {}) }, false);
      return { writes: [write], deletes: [], result: true };
    });
  }

  /**
   * Sends a folder, its subfolders and their items, as the tree shows them, to the trash under one
   * new `trashOperationId`, each with its own tombstone (D14). Records already in the trash keep
   * their own. Refused as a whole if any of them is read-only (D52, D74).
   */
  trashFolder(id: Uint8Array): Promise<void> {
    return this.#run(() => {
      const top = this.#editableFolder(id, false);
      const parents = this.#parents();
      const topKey = idKey(top.header.recordId);
      const folders = [...this.#state.folders.entries()].filter(
        ([key, f]) => !f.header.deleted && f.folder && isWithin(parents, key, topKey),
      );
      const inside = new Set(folders.map(([key]) => key));
      const items = [...this.#state.items.values()].filter((held) => {
        if (held.header.deleted || !held.content) return false;
        const folderId = held.content.get('folderId');
        return isId(folderId) && inside.has(idKey(folderId));
      });
      this.#refuseBlocked(
        folders.map(([, f]) => f),
        items,
      );
      const op = randomId();
      const writes: Write[] = [];
      const deletes: RecordKey[] = [];
      for (const [, f] of folders) {
        const live = f as LiveFolder;
        writes.push(this.#folderWrite(live, { ...live.folder.value, trashOperationId: op }, true));
      }
      for (const held of items) {
        const live = held as LiveItem;
        const trashed = itemToCbor({ ...live.reading.item, trashOperationId: op }, true);
        const plan = this.#replace(live, trashed, true);
        writes.push(...plan.writes);
        deletes.push(...plan.deletes);
      }
      return { writes, deletes, result: undefined };
    });
  }

  /**
   * Restores a folder from the trash with the records of its trash operation inside it: for the
   * folder that operation trashed first, exactly that operation (D14, D171). A restored record
   * whose parent stays in the trash moves to the vault root (D112). Refused as a whole if any of
   * them is read-only.
   */
  restoreFolder(id: Uint8Array): Promise<void> {
    return this.#run(() => {
      const top = this.#editableFolder(id, true);
      // A folder in the trash always holds its trashOperationId (record-content.md §6).
      const op = top.folder.value.trashOperationId ?? new Uint8Array(0);
      const ofOp = (tid: CborValue | undefined) => isId(tid) && sameBytes(tid, op);
      const inside = new Set([idKey(top.header.recordId)]);
      const folders: HeldFolder[] = [top];
      for (let grew = true; grew;) {
        grew = false;
        for (const [key, f] of this.#state.folders) {
          const value = f.folder?.value;
          if (inside.has(key) || !f.header.deleted || !value?.parentId) continue;
          if (ofOp(value.trashOperationId) && inside.has(idKey(value.parentId))) {
            inside.add(key);
            folders.push(f);
            grew = true;
          }
        }
      }
      const items = [...this.#state.items.values()].filter((held) => {
        if (!held.header.deleted || !held.content) return false;
        const folderId = held.content.get('folderId');
        return (
          ofOp(held.content.get('trashOperationId')) &&
          isId(folderId) &&
          inside.has(idKey(folderId))
        );
      });
      this.#refuseBlocked(folders, items);
      // A parent outside what this restores, still in the trash, sends the record to the root.
      const keep = (parentId: Uint8Array | undefined) => {
        if (!parentId || inside.has(idKey(parentId))) return parentId;
        return this.#state.folders.get(idKey(parentId))?.header.deleted ? undefined : parentId;
      };
      const writes: Write[] = [];
      const deletes: RecordKey[] = [];
      for (const f of folders) {
        const live = f as LiveFolder;
        const { name } = live.folder.value;
        const parentId = keep(live.folder.value.parentId);
        writes.push(this.#folderWrite(live, { name, ...(parentId ? { parentId } : {}) }, false));
      }
      for (const held of items) {
        const live = held as LiveItem;
        const { item } = live.reading;
        const content = itemToCbor(liveItem(item, keep(item.folderId)), false);
        const plan = this.#replace(live, content, false);
        writes.push(...plan.writes);
        deletes.push(...plan.deletes);
      }
      return { writes, deletes, result: undefined };
    });
  }

  /** The displayed parent of every folder not in the trash (D14). */
  #parents(): Map<string, string | null> {
    const live: { id: Uint8Array; parentId?: Uint8Array; hlc: Hlc }[] = [];
    for (const f of this.#state.folders.values()) {
      if (f.header.deleted || !f.folder) continue;
      const { parentId } = f.folder.value;
      live.push({ id: f.header.recordId, ...(parentId ? { parentId } : {}), hlc: f.header.hlc });
    }
    return displayedParents(live);
  }

  /** A folder something may be placed in: held, and not in the trash. */
  #target(folderId: Uint8Array): void {
    const held = this.#state.folders.get(idKey(folderId));
    if (!held?.folder) throw new RecordNotFoundError();
    if (held.header.deleted) throw new RecordBlockedError('in-trash');
  }

  /** The held folder, if it may be written: not purged, within the bound, in the trash or not. */
  #editableFolder(id: Uint8Array, inTrash: boolean): LiveFolder {
    const held = this.#state.folders.get(idKey(id));
    if (!held) throw new RecordNotFoundError();
    if (!held.folder) throw new RecordBlockedError('purged');
    if (this.#clock.beyondBound(held.header.hlc)) throw new RecordBlockedError('future-clock');
    if (held.header.deleted !== inTrash) {
      throw new RecordBlockedError(inTrash ? 'not-in-trash' : 'in-trash');
    }
    return held as LiveFolder;
  }

  /** Throws `SubtreeBlockedError` listing every read-only record of a folder action. */
  #refuseBlocked(folders: readonly HeldFolder[], items: readonly HeldItem[]): void {
    const blocked: BlockedRecord[] = [];
    const add = (recordType: number, h: RecordHeader, reason: BlockedRecord['reason']) => {
      blocked.push({ recordType, recordId: h.recordId.slice(), reason });
    };
    for (const f of folders) {
      if (this.#clock.beyondBound(f.header.hlc)) add(RecordType.folder, f.header, 'future-clock');
    }
    for (const held of items) {
      if (held.reading?.readOnly) add(RecordType.item, held.header, 'newer-content');
      else if (this.#clock.beyondBound(held.header.hlc)) {
        add(RecordType.item, held.header, 'future-clock');
      }
    }
    if (blocked.length > 0) throw new SubtreeBlockedError(blocked);
  }

  /** A Folder write over `held`, keeping its unknown keys (D59), with a new HLC above it. */
  #folderWrite(held: LiveFolder, folder: Folder, deleted: boolean): Write {
    const content = folderToCbor(folder, deleted, held.folder.content);
    const hlc = this.#clock.issue(held.header.hlc);
    return this.#seal(RecordType.folder, held.header.recordId, hlc, deleted, content);
  }

  // --- creation --------------------------------------------------------------------------------

  /** The writes of what re-founding carries, under new IDs and fresh HLCs (D60, D86, D99). */
  #carry(carried: Carried): Write[] {
    const newIds = new Map<string, Uint8Array>();
    for (const f of carried.folders) newIds.set(idKey(f.id), randomId());
    const mapped = (id: Uint8Array | undefined) => (id ? newIds.get(idKey(id)) : undefined);
    const writes: Write[] = [];
    for (const f of carried.folders) {
      const parentId = mapped(f.folder.value.parentId);
      const content = folderToCbor(
        { name: f.folder.value.name, ...(parentId ? { parentId } : {}) },
        false,
        f.folder.content,
      );
      const id = present(newIds.get(idKey(f.id)));
      writes.push(this.#seal(RecordType.folder, id, this.#clock.issue(), false, content));
    }
    for (const i of carried.items) {
      let content = i.content;
      if (!i.reading.readOnly) {
        // A live item has no `trashOperationId`: only its folder reference changes.
        const { folderId, ...item } = i.reading.item;
        const parent = mapped(folderId);
        content = itemToCbor({ ...item, ...(parent ? { folderId: parent } : {}) }, false);
      }
      writes.push(this.#seal(RecordType.item, randomId(), this.#clock.issue(), false, content));
    }
    return writes;
  }

  #founding(
    displayName: string,
    recovery: {
      readonly masterKey: SymmetricKey;
      readonly envelopeKey: SymmetricKey;
      readonly metadata: CborMap;
    },
  ): Plan<undefined> {
    const vaultKey = this.#vaultKey(FIRST_EPOCH);
    const vaultKeyHeader = header(
      RecordType.vaultKey,
      vaultKeyRecordId(FIRST_EPOCH),
      this.#clock.issue(),
      false,
    );
    const vaultKeyWrite: Write = {
      header: vaultKeyHeader,
      content: null,
      envelope: sealVaultKeyRecord(
        vaultKeyHeader,
        this.#cleartext.vaultId,
        this.#subkeys.vaultKeyWrap,
        vaultKey,
      ),
    };
    const envelopeHeader = header(
      RecordType.recoveryEnvelope,
      recoveryEnvelopeRecordId(this.#cleartext.vaultId),
      this.#clock.issue(),
      false,
    );
    const envelopeWrite: Write = {
      header: envelopeHeader,
      content: recovery.metadata,
      envelope: sealRecoveryEnvelope(
        envelopeHeader,
        this.#cleartext.vaultId,
        vaultKey,
        recovery.envelopeKey,
        recovery.masterKey,
        recovery.metadata,
      ),
    };
    const device = deviceToCbor({
      publicKey: this.#identity.publicKey,
      displayName,
      retired: false,
      registeredAt: Math.floor(this.#now()),
    });
    const deviceWrite = this.#seal(
      RecordType.device,
      this.#identity.deviceId,
      this.#clock.issue(),
      false,
      device,
    );
    return {
      writes: [vaultKeyWrite, envelopeWrite, deviceWrite],
      deletes: [],
      result: undefined,
    };
  }

  // --- versions after unlock -------------------------------------------------------------------

  /**
   * Verifies the Item Versions after unlock (D277), in batches that yield to the UI, with `load`'s
   * checks: each is held as a summary or kept aside as corrupt, as at unlock. A lock stops it.
   */
  async #verifyVersions(stored: readonly StoredRecord[]): Promise<void> {
    for (let i = 0; i < stored.length; i += VERSION_BATCH) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (this.#locked) return;
      // Only Item Versions: each is held, or kept aside as corrupt, in the session's own state.
      const { held } = load(
        this.#keyring,
        stored.slice(i, i + VERSION_BATCH),
        this.#cleartext.vaultId,
        this.#subkeys,
        this.#state.vaultKeys,
        false,
        this.#state,
      );
      for (const hlc of held) this.#clock.receive(hlc);
    }
    this.#versionsVerified = true;
  }

  // --- purge and the history cut ---------------------------------------------------------------

  #startMaintenance(): void {
    this.#timer = setInterval(() => {
      // A failed pass leaves everything as it was; the next one retries.
      this.#run(() => this.#maintenance()).catch(() => undefined);
    }, MAINTENANCE_INTERVAL_MS);
  }

  /**
   * The automatic purge (D7, D27, D94): every tombstone whose purge date has passed is re-sealed
   * with empty content under its unchanged header, and its item's history is dropped. Also drops
   * versions beyond the history cut. Issues no HLC, so it runs while the vault is read-only.
   */
  #maintenance(): Plan<number> {
    const now = this.#now();
    const writes: Write[] = [];
    const purgedItems = new Set<string>();
    const due = (h: RecordHeader) => h.deleted && now >= h.hlc.physicalMs + PURGE_DELAY_MS;
    for (const [key, held] of this.#state.items) {
      if (!held.content) purgedItems.add(key);
      else if (due(held.header)) {
        writes.push(this.#purged(held.header));
        purgedItems.add(key);
      }
    }
    for (const held of this.#state.folders.values()) {
      if (held.folder && due(held.header)) writes.push(this.#purged(held.header));
    }
    const deletes: RecordKey[] = [];
    for (const [itemKey, versions] of this.#state.versions) {
      const ranked = [...versions.values()].map((v) => v.header).sort(newestFirst);
      const dropped = purgedItems.has(itemKey) ? ranked : ranked.slice(HISTORY_LIMIT);
      for (const h of dropped) {
        deletes.push({ recordType: RecordType.itemVersion, recordId: h.recordId });
      }
    }
    return { writes, deletes, result: writes.length };
  }

  #purged(h: RecordHeader): Write {
    return {
      header: h,
      content: null,
      envelope: sealPurgedTombstone(h, this.#cleartext.vaultId, this.#vaultKey(h.keyEpoch)),
    };
  }

  // --- writing ---------------------------------------------------------------------------------

  #vaultKey(epoch: number): SymmetricKey {
    const key = this.#state.vaultKeys.get(epoch);
    if (!key) throw new VaultLockedError();
    return key;
  }

  /** The epoch new records are sealed under: the greatest held (only 1 in v1, D11). */
  #epoch(): number {
    return Math.max(...this.#state.vaultKeys.keys());
  }

  #seal(
    type: RecordType,
    recordId: Uint8Array,
    hlc: Hlc,
    deleted: boolean,
    content: CborMap,
  ): Write {
    const h = header(type, recordId, hlc, deleted, this.#epoch());
    const envelope = sealRecord(
      h,
      { vaultId: this.#cleartext.vaultId, versionIdKey: this.#subkeys.versionId },
      this.#vaultKey(h.keyEpoch),
      content,
    );
    return { header: h, content, envelope };
  }

  /** The whole Local Config with the encrypted part re-sealed around the current HLC state. */
  #localConfig(
    cleartext: Cleartext = this.#cleartext,
    preferences: Preferences = this.#localState.preferences,
    lastBackupAt: number | bigint | undefined = this.#localState.lastBackupAt,
    seen: Seen = {},
    lastSync?: readonly [Uint8Array, number],
    relay?: RelaySettings | null,
    saveRefused: readonly string[] | undefined = this.#localState.saveRefused,
  ): { bytes: Uint8Array; localState: LocalConfigState } {
    const { relay: heldRelay, ...held } = this.#localState;
    const nextRelay = relay === undefined ? heldRelay : (relay ?? undefined);
    const localState: LocalConfigState = {
      ...held,
      ...(nextRelay ? { relay: nextRelay } : {}),
      ...(saveRefused ? { saveRefused } : {}),
      ...seen,
      ...(lastSync ? { lastSyncByPeer: withSync(this.#localState.lastSyncByPeer, lastSync) } : {}),
      preferences,
      hlc: this.#clock.state,
      ...(lastBackupAt !== undefined ? { lastBackupAt } : {}),
    };
    const { vaultId, localConfigId } = cleartext;
    const encrypted = sealLocalConfigPart(
      this.#subkeys.localConfig,
      localAad(LocalPurpose.localConfig, vaultId, localConfigId),
      localConfigStateToCbor(localState),
      this.#identity,
    );
    const bytes = encodeCbor(localConfigToCbor({ ...cleartext, encrypted }));
    return { bytes, localState };
  }

  /**
   * Runs one operation after the previous ones: builds its writes from the current state, commits
   * them with the Local Config in one transaction (D62), and applies them to memory only once the
   * commit succeeds. An operation that writes nothing commits nothing.
   */
  #run<T>(build: () => Plan<T> | Promise<Plan<T>>, afterVersions = true): Promise<T> {
    const task = this.#queue.then(async () => {
      if (afterVersions) await this.#verified;
      this.#unlocked();
      const issued = this.#clock.issued;
      let plan: Plan<T>;
      try {
        plan = await build();
      } catch (error) {
        // A lock during an asynchronous build wiped the keys it was using (D105).
        if (this.#locked) throw new VaultLockedError();
        throw error;
      }
      this.#unlocked();
      const local =
        plan.cleartext !== undefined ||
        plan.preferences !== undefined ||
        plan.lastBackupAt !== undefined ||
        plan.seen !== undefined ||
        plan.lastSync !== undefined ||
        plan.relay !== undefined ||
        plan.saveRefused !== undefined;
      if (plan.writes.length === 0 && plan.deletes.length === 0 && !local) return plan.result;
      const localConfig = this.#localConfig(
        plan.cleartext,
        plan.preferences,
        plan.lastBackupAt,
        plan.seen,
        plan.lastSync,
        plan.relay,
        plan.saveRefused,
      );
      await this.#store.commit({
        put: plan.writes.map((w) => ({
          recordType: w.header.recordType as RecordType,
          recordId: w.header.recordId,
          envelope: w.envelope,
        })),
        delete: plan.deletes,
        localConfig: localConfig.bytes,
        ...(plan.blobs && plan.blobs.length > 0 ? { putBlobs: plan.blobs } : {}),
      });
      this.#unlocked();
      this.#localState = localConfig.localState;
      if (plan.cleartext) this.#cleartext = plan.cleartext;
      for (const d of plan.deletes) this.#forget(d);
      for (const w of plan.writes) this.#apply(w);
      // A write that issued an HLC is a local one; a merge or the maintenance pass issues none (D73).
      if (this.#clock.issued !== issued && plan.writes.length > 0) {
        for (const watcher of this.#watchers) watcher(plan.writes.map((w) => w.envelope.slice()));
      }
      // Any commit of records can drop a last citation: the purge, the history cut, a merge, an
      // edit. A failed collection leaves the blobs for the next one.
      if (plan.writes.length > 0 || plan.deletes.length > 0) {
        await this.#collect().catch(() => undefined);
      }
      return plan.result;
    });
    this.#queue = task.catch(() => undefined);
    return task;
  }

  /** Blob collection on its own, after the operations queued before it. */
  #runCollection(): Promise<void> {
    const task = this.#queue.then(async () => {
      await this.#verified;
      await this.#collect();
    });
    this.#queue = task.catch(() => undefined);
    return task;
  }

  /**
   * Blob collection (attachments.md §5): deletes every held blob that no held record cites, an
   * Item (live, trashed, or a tombstone that still holds content) or an Item Version. Runs inside
   * the queue, so no commit lands between reading the citations and the deletion. Waits for the
   * Item Versions to be verified, and does nothing while an Item or an Item Version is kept aside
   * as corrupt, whose citations are unknown.
   */
  async #collect(): Promise<void> {
    if (this.#locked || !this.#versionsVerified) return;
    const unknown = this.#state.corrupt.some(
      (k) => k.recordType === RecordType.item || k.recordType === RecordType.itemVersion,
    );
    if (unknown) return;
    // Read before the store: a lock empties the state, which would then cite nothing.
    const cited = this.#cited();
    const held = await this.#store.blobIds();
    // A lock while reading: nothing is written after it.
    this.#unlocked();
    const uncited = held.filter((id) => !cited.has(idKey(id)));
    if (uncited.length > 0) await this.#store.deleteBlobs(uncited);
  }

  /** Every `blobId` a held Item or Item Version cites, by its key (attachments.md §5). */
  #cited(): Map<string, Uint8Array> {
    const cited = new Map<string, Uint8Array>();
    for (const item of this.#state.items.values()) {
      for (const id of citedBlobIds(item.content)) cited.set(idKey(id), id);
    }
    for (const versions of this.#state.versions.values()) {
      for (const v of versions.values()) for (const id of v.blobIds) cited.set(idKey(id), id);
    }
    return cited;
  }

  /**
   * The blobs of this vault for the blob phase of a sync or an admission (attachments.md §6).
   * Reads and writes go straight to storage, each in its own transaction, outside the queue: a
   * collection meanwhile deletes only a blob it read as held and no record cites.
   */
  blobGrant(): BlobGrant {
    this.#unlocked();
    return {
      lacking: () => {
        const task = this.#queue.then(async () => {
          await this.#verified;
          this.#unlocked();
          const cited = this.#cited();
          const held = new Set((await this.#store.blobIds()).map(idKey));
          this.#unlocked();
          return [...cited].filter(([key]) => !held.has(key)).map(([, id]) => id.slice());
        });
        this.#queue = task.catch(() => undefined);
        return task;
      },
      read: async (blobId) => {
        this.#unlocked();
        return this.#store.blob(blobId);
      },
      discard: async (blobId) => {
        this.#unlocked();
        await this.#store.deleteBlobs([blobId]);
      },
      write: async (blobId, blob) => {
        this.#unlocked();
        await this.#store.putBlob({ blobId: blobId.slice(), blob });
        // Its last citation may have left with a merge committed before it arrived, whose
        // collection did not see it: collected now, not at the next commit or unlock (A-02).
        if (!this.#cited().has(idKey(blobId))) void this.#runCollection().catch(() => undefined);
      },
      citing: (blobId) => {
        this.#unlocked();
        return this.#citing([idKey(blobId)]);
      },
    };
  }

  /**
   * Whether storage holds the blob of `blobId`: an attachment whose blob is not held waits for a
   * sync and cannot be downloaded (attachments.md §4, §7).
   */
  async holdsBlob(blobId: Uint8Array): Promise<boolean> {
    this.#unlocked();
    const held = await this.#store.blobIds();
    this.#unlocked();
    return held.some((id) => sameBytes(id, blobId));
  }

  /**
   * The plaintext of an attachment, read from storage and decrypted with its field for a download
   * (attachments.md §2, §7); `undefined` when its blob is not held. A blob that does not open with
   * the field throws `AttachmentCorruptError`. The caller wipes the plaintext.
   */
  async openAttachment(value: AttachmentValue): Promise<Uint8Array | undefined> {
    this.#unlocked();
    const blob = await this.#store.blob(value.blobId);
    this.#unlocked();
    if (!blob) return undefined;
    if (!blobMatches(blob, value.blobId)) {
      // Bytes that are not the blob of its `blobId`: dropped, so the next sync asks for a good
      // copy (A-01). A blob that matches but does not open is the field's fault, and stays.
      await this.#store.deleteBlobs([value.blobId]);
      throw new AttachmentCorruptError();
    }
    try {
      return openBlob(value.key, value.size, blob);
    } catch {
      throw new AttachmentCorruptError();
    }
  }

  /** The Items that cite a blob of `keys`, themselves or through an Item Version, each once. */
  #citing(keys: readonly string[]): RecordKey[] {
    if (keys.length === 0) return [];
    const wanted = new Set(keys);
    const cites = (ids: readonly Uint8Array[]) => ids.some((id) => wanted.has(idKey(id)));
    const items = new Map<string, Uint8Array>();
    for (const [itemKey, item] of this.#state.items) {
      if (cites(citedBlobIds(item.content))) items.set(itemKey, item.header.recordId);
    }
    for (const versions of this.#state.versions.values()) {
      for (const v of versions.values()) {
        if (cites(v.blobIds)) items.set(idKey(v.itemId), v.itemId);
      }
    }
    return [...items.values()].map((id) => ({ recordType: RecordType.item, recordId: id.slice() }));
  }

  #apply(w: Write): void {
    const { header: h, content } = w;
    const key = idKey(h.recordId);
    // A record kept aside as corrupt is repaired by a merged copy (D182).
    const corrupt = this.#state.corrupt.findIndex(
      (k) => k.recordType === h.recordType && sameBytes(k.recordId, h.recordId),
    );
    if (corrupt >= 0) this.#state.corrupt.splice(corrupt, 1);
    switch (h.recordType) {
      case RecordType.item:
        this.#state.items.set(key, {
          header: h,
          content,
          reading: content ? readItem(content, h.deleted) : null,
        });
        break;
      case RecordType.itemVersion:
        addVersion(this.#state, h, itemIdOf(content), versionBlobIds(content));
        break;
      case RecordType.folder:
        this.#state.folders.set(key, {
          header: h,
          folder: content ? readFolder(content, h.deleted) : null,
        });
        break;
      case RecordType.device:
        this.#state.devices.set(key, { header: h, device: readDevice(content) });
        break;
      case RecordType.recoveryEnvelope:
        if (content) this.#state.recovery = { header: h, content, envelope: w.envelope };
        break;
      case RecordType.vaultKey:
        // A created vault's Vault Key is already held: it was generated before its record.
        this.#state.vaultKeyHeaders.set(h.keyEpoch, h);
        if (w.vaultKey) this.#state.vaultKeys.set(h.keyEpoch, w.vaultKey);
        break;
      default:
        break;
    }
  }

  #forget(k: RecordKey): void {
    // Only Item Versions are deleted: pruned and purged versions leave no tombstone (D6).
    for (const [itemKey, versions] of this.#state.versions) {
      if (versions.delete(idKey(k.recordId)) && versions.size === 0) {
        this.#state.versions.delete(itemKey);
      }
    }
  }
}

/**
 * The records of a full transfer as stored records, keyed by their decoded header
 * (sync-protocol.md §2.2, D202): a newer record refuses the whole transfer first
 * (`unsupported-format`), then two records of one identity (`protocol-error`, D158), then one that
 * does not decode (`verification-failed`). Verification proper is `load`'s.
 */
function receivedRecords(envelopes: readonly Uint8Array[]): StoredRecord[] {
  const decoded = envelopes.map((envelope): Envelope | undefined => {
    try {
      return decodeEnvelope(envelope);
    } catch (error) {
      if (error instanceof NewerRecordError) throw new JoinRejectedError('unsupported-format');
      if (error instanceof RecordRejectedError) return undefined;
      throw error;
    }
  });
  const seen = new Set<string>();
  for (const e of decoded) {
    if (!e) continue;
    const key = recordKeyOf(e.header);
    if (seen.has(key)) throw new JoinRejectedError('protocol-error');
    seen.add(key);
  }
  return decoded.map((e) => {
    if (!e) throw new JoinRejectedError('verification-failed');
    // The strict decoder's re-encode check makes these the bytes received.
    const { recordType, recordId } = e.header;
    return { recordType: recordType as RecordType, recordId, envelope: encodeEnvelope(e) };
  });
}

function header(
  recordType: RecordType,
  recordId: Uint8Array,
  hlc: Hlc,
  deleted: boolean,
  keyEpoch: number = FIRST_EPOCH,
): RecordHeader {
  return {
    recordFormatVersion: RECORD_FORMAT_VERSION,
    recordType,
    recordId: recordId.slice(),
    keyEpoch,
    hlc,
    deleted,
  };
}

/** The identity of a verified header, whose `recordType` is a known one. */
function headerKey(h: RecordHeader): RecordKey {
  return { recordType: h.recordType as RecordType, recordId: h.recordId.slice() };
}

function copyKey(k: RecordKey): RecordKey {
  return { recordType: k.recordType, recordId: k.recordId.slice() };
}

/** Every blob saved with an item is one its content cites: no blob is written to be collected. */
function checkBlobs(content: CborMap, blobs: readonly StoredBlob[]): void {
  const cited = new Set(citedBlobIds(content).map(idKey));
  if (blobs.some((b) => !cited.has(idKey(b.blobId)))) {
    throw new ContentInvalidError('attachment blob');
  }
}

/** The item cap (D139): refused before any HLC is issued. */
function checkCap(content: CborMap): void {
  if (itemContentLength(content) > ITEM_CAP) throw new ContentInvalidError('item cap');
}

function deviceView(d: HeldDevice): DeviceView {
  return {
    deviceId: d.header.recordId.slice(),
    hlc: copyHlc(d.header.hlc),
    device: d.device.value,
    unknownKeys: d.device.unknownKeys,
  };
}

function deviceIdOf(d: HeldDevice): Uint8Array {
  return d.header.recordId;
}

function phraseIdOf(held: HeldRecovery): Uint8Array {
  // Verification checked the metadata's three fields (crypto-spec.md §9.5 step 8).
  return held.content.get('phraseId') as Uint8Array;
}

/** `lastSyncByPeer` with the sync `[id, at]` in place of any earlier one, ascending by `deviceId` (D34). */
function withSync(
  pairs: LocalConfigState['lastSyncByPeer'],
  [id, at]: readonly [Uint8Array, number],
): NonNullable<LocalConfigState['lastSyncByPeer']> {
  const others = (pairs ?? []).filter(([peer]) => !sameBytes(peer, id));
  return [...others, [id.slice(), at] as const].sort(([a], [b]) => compareBytes(a, b));
}

/** Distinct IDs in ascending byte order, as Local Config stores them (record-content.md §9). */
function sortedIds(ids: readonly Uint8Array[]): Uint8Array[] {
  const unique = new Map(ids.map((id) => [idKey(id), id.slice()]));
  return [...unique.values()].sort(compareBytes);
}

function sameIds(
  a: readonly Uint8Array[] | undefined,
  b: readonly Uint8Array[] | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.length === b.length &&
    a.every((id, i) => {
      const other = b[i];
      return other !== undefined && sameBytes(id, other);
    })
  );
}

/** A record's identity as a map key (D158). */
function recordKeyOf(k: { readonly recordType: number; readonly recordId: Uint8Array }): string {
  return `${String(k.recordType)}:${idKey(k.recordId)}`;
}

/** A value the merge put there itself: every record and key it looks up comes from the backup. */
function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('merge: missing record');
  return value;
}
