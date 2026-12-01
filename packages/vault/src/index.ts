// @blindvault/vault: Domain model: items, fields, templates, folders, versions, tombstones, and the
// unlocked vault session (D163).

export {
  AttachmentCorruptError,
  type BlockedReason,
  ContentInvalidError,
  ExportRejectedError,
  HlcReadOnlyError,
  ImportRejectedError,
  type ImportRejection,
  JoinRejectedError,
  type JoinRejection,
  MergeRejectedError,
  type PairingRefusal,
  PairingRefusedError,
  PasswordResetRejectedError,
  type PasswordResetRejection,
  type MergeRejection,
  RecordBlockedError,
  RecordNotFoundError,
  type RegenerationBlock,
  RegenerationBlockedError,
  RetirementRefusedError,
  SubtreeBlockedError,
  type SyncRefusal,
  SyncRefusedError,
  type SyncRejection,
  SyncRejectedError,
  type BlockedRecord,
  RestoreRejectedError,
  UnlockRejectedError,
  VaultError,
  VaultLockedError,
} from './errors';
export { FUTURE_CLOCK_BOUND_MS, HlcClock, checkHlc, compareHlc } from './hlc';
export { incomingDeviceWins, incomingWins, sameVersion } from './merge';
export {
  FIELD_TYPES,
  type FieldType,
  type RoleDefinition,
  TEMPLATES,
  type Template,
  roleOf,
  template,
} from './templates';
export { type PickedFile, type SealedAttachment, sealAttachment } from './attachment';
export {
  ATTACHMENT_NAME_MAX,
  type AttachmentValue,
  type Field,
  type Item,
  type ItemReading,
  LABEL_MAX,
  PASSKEY_USER_NAME_MAX,
  type PasskeyValue,
  type ReadOnlyRule,
  TAGS_MAX,
  TAG_MAX,
  TITLE_MAX,
  attachmentMediaType,
  attachmentName,
  isValidDate,
  isValidSeedPhrase,
  itemToCbor,
  normalizeSeedPhrase,
  normalizeTags,
  passkeyUserName,
  readItem,
  seedPhraseChecksumValid,
} from './item';
export { fieldUrl, fillablePage, itemMatches, matchingUrl } from './match';
export { isPublicSuffix, registrableDomain } from './psl/psl';
export {
  DISPLAY_NAME_MAX,
  type Device,
  FOLDER_NAME_MAX,
  type Folder,
  type Kept,
  deviceToCbor,
  folderToCbor,
  readDevice,
  readFolder,
} from './folder';
export {
  DEFAULT_PREFERENCES,
  KEYSTORE_IV_LENGTH,
  KEYSTORE_SEALED_LENGTH,
  type KeystoreState,
  LOCAL_CONFIG_FORMAT_VERSION,
  type LocalConfigCleartext,
  type LocalConfigEncrypted,
  type LocalConfigState,
  PREFERENCE_RANGES,
  type Preferences,
  UnsupportedLocalConfigError,
  localConfigStateToCbor,
  localConfigToCbor,
  localConfigWithoutReplaces,
  parseLocalConfig,
  preferencesValid,
  readLocalConfig,
  readLocalConfigEncrypted,
  readLocalConfigState,
} from './local-config';
export {
  type Commit,
  type RecordKey,
  type RecordStore,
  type StoredBlob,
  type StoredRecord,
} from './store';
export {
  type BackupBlobs,
  type BackupFile,
  type BackupOptions,
  type BackupRecords,
  type BlobGrant,
  type BlobRestore,
  type CreateOptions,
  type RestoreOptions,
  type DeviceView,
  type FolderTree,
  type FolderView,
  HISTORY_LIMIT,
  type ItemInput,
  type ItemView,
  type JoinOptions,
  MAINTENANCE_INTERVAL_MS,
  type MergeResult,
  type OpenPairingOptions,
  PURGE_DELAY_MS,
  type PairingGrant,
  type PhraseName,
  type ReadOnlyReason,
  type ReadmissionGrant,
  type ReadmissionResult,
  type RejectedRecord,
  type RecoveryCheck,
  type RecoveryView,
  type RegenerateOptions,
  type RecordSummary,
  type SyncGrant,
  type SyncResult,
  type SyncPurpose,
  type TreeItem,
  type UnlockMethod,
  type UnlockOptions,
  VaultSession,
  type VersionView,
} from './session';
export {
  type TreeEntry,
  type TreeFolder,
  type TreeNode,
  buildTree,
  displayedParents,
  isWithin,
} from './tree';
export { codePointLength } from './text';
export { parseBitwardenJson, parseBitwardenZip } from './import/bitwarden';
export { parseBlindPassExport } from './import/blindpass';
export {
  parseApplePasswordsCsv,
  parseChromeCsv,
  parseKeePassXcCsv,
  parseLastPassCsv,
} from './import/csv-formats';
export { parseDashlaneExport } from './import/dashlane';
export { type MappedImport, type MappedItem, mapImport } from './import/mapping';
export { parseOnePasswordExport } from './import/onepassword';
export { rewritePasskeys } from './import/passkeys';
export { parseProtonPassJson, parseProtonPassZip } from './import/protonpass';
export {
  type AttachmentLoss,
  type PasskeyLoss,
  type SourceField,
  type SourceFile,
  type SourceItem,
  type SourceParse,
  type SourcePasskey,
  type SourcePasskeyKey,
} from './import/source';
