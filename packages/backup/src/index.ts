// @blindvault/backup: .bvault format, keyslots, export and restore.

export { type BackupRejection, BackupRejectedError, type RejectedRecord } from './errors';
export {
  BACKUP_FORMAT_VERSION,
  BACKUP_MAGIC,
  type BackupHeader,
  EXPORT_KDF,
  type Keyslots,
  MAX_HEADER_LENGTH,
  type OpenedBackup,
  type ParsedBackup,
  type PasswordKeyslot,
  type RecoveryKeyslot,
  type X25519RecoveryKeyslot,
  type XWingRecoveryKeyslot,
  bytesSource,
  encodeHeader,
  openBackup,
  parseBackup,
  sealBackup,
} from './format';
export {
  createPasswordKeyslot,
  createRecoveryKeyslot,
  openPasswordKeyslot,
  openRecoveryKeyslot,
} from './keyslots';
export { type ValidatedBackup, restoreWithPassword, restoreWithPhrase } from './restore';
