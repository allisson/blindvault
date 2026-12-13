import { BulkBlockedError, ContentInvalidError, VaultLockedError } from '@blindvault/vault';

import { type Messages, format } from '../i18n/messages';

/** The message for a write the session refused; a lock is not an error the user needs to read. */
export function writeError(error: unknown, m: Messages): string | undefined {
  if (error instanceof VaultLockedError) return undefined;
  if (error instanceof ContentInvalidError) {
    return error.what === 'item cap' ? m.items.tooLarge : m.items.invalid;
  }
  return m.items.blocked;
}

/** The message for a bulk action the session refused (D347): how many marked items blocked it. */
export function bulkError(error: unknown, m: Messages): string | undefined {
  if (error instanceof BulkBlockedError) {
    const tagLimit = error.records.every((r) => r.reason === 'tag-limit');
    return format(tagLimit ? m.bulk.tagLimit : m.bulk.blocked, {
      count: String(error.records.length),
    });
  }
  return writeError(error, m);
}
