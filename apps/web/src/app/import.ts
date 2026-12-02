// Reading an import file (overview §15, D123, D125, D130, D146): the source the user names picks
// the parser. The file stays in memory and is only mapped here; nothing derived from it is stored.

import {
  type AttachmentValue,
  ImportRejectedError,
  type ImportRejection,
  type MappedImport,
  type PasskeyValue,
  type SourceParse,
  mapImport,
  parseApplePasswordsCsv,
  parseBitwardenJson,
  parseBitwardenZip,
  parseChromeCsv,
  parseDashlaneExport,
  parseKeePassXcCsv,
  parseLastPassCsv,
  parseOnePasswordExport,
  parseProtonPassJson,
  parseProtonPassZip,
  rewritePasskeys,
} from '@blindvault/vault';

/** Product names, untranslated: the picker and the landing folder's name show them. */
export const IMPORT_SOURCES = {
  bitwarden: { name: 'Bitwarden', accept: '.json,.zip' },
  protonpass: { name: 'Proton Pass', accept: '.json,.zip' },
  onepassword: { name: '1Password', accept: '.1pux' },
  dashlane: { name: 'Dashlane', accept: '.zip' },
  chrome: { name: 'Chrome', accept: '.csv' },
  lastpass: { name: 'LastPass', accept: '.csv' },
  apple: { name: 'Apple Passwords', accept: '.csv' },
  keepassxc: { name: 'KeePassXC', accept: '.csv' },
} as const;

export type ImportSource = keyof typeof IMPORT_SOURCES;

/** Any import file above it is rejected before parsing (D130). */
export const MAX_IMPORT_SIZE = 100 * 1024 * 1024;

export type ImportRead =
  | { readonly kind: 'ok'; readonly mapped: MappedImport }
  | { readonly kind: 'rejected'; readonly reason: ImportRejection };

function text(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ImportRejectedError('not-this-format');
  }
}

/** A zip starts with `PK`. */
function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function parse(source: ImportSource, bytes: Uint8Array): SourceParse {
  switch (source) {
    case 'bitwarden':
      return isZip(bytes) ? parseBitwardenZip(bytes) : parseBitwardenJson(text(bytes));
    case 'protonpass':
      return isZip(bytes) ? parseProtonPassZip(bytes) : parseProtonPassJson(text(bytes));
    case 'onepassword':
      return parseOnePasswordExport(bytes);
    case 'dashlane':
      return parseDashlaneExport(bytes);
    case 'chrome':
      return parseChromeCsv(text(bytes));
    case 'lastpass':
      return parseLastPassCsv(text(bytes));
    case 'apple':
      return parseApplePasswordsCsv(text(bytes));
    case 'keepassxc':
      return parseKeePassXcCsv(text(bytes));
  }
}

/**
 * Parses and maps a source file, then wipes its bytes; the JSON text a parser decoded from them
 * cannot be wiped (D306). Any failure of a parser or of the mapping is the file not being an
 * export of that source: the file is hostile input, and the wizard must always get an answer
 * (D332).
 */
export async function readImport(source: ImportSource, bytes: Uint8Array): Promise<ImportRead> {
  if (bytes.length > MAX_IMPORT_SIZE) return { kind: 'rejected', reason: 'too-large' };
  try {
    // A source passkey's key is rewritten in a fixed layout before the mapping (D321).
    return { kind: 'ok', mapped: mapImport(await rewritePasskeys(parse(source, bytes))) };
  } catch (error) {
    if (error instanceof ImportRejectedError) return { kind: 'rejected', reason: error.reason };
    return { kind: 'rejected', reason: 'not-this-format' };
  } finally {
    bytes.fill(0);
  }
}

/** The bytes the blobs of an import take, for the room it needs before its commit (D321). */
export function importBlobLength(mapped: MappedImport): number {
  return mapped.items.reduce(
    (sum, { blobs = [] }) => sum + blobs.reduce((n, b) => n + b.blob.length, 0),
    0,
  );
}

/**
 * Wipes the keys a mapped import holds, its attachments' and its passkeys', once it is written or
 * dropped.
 */
export function wipeImport(mapped: MappedImport): void {
  for (const { item } of mapped.items) {
    for (const f of item.fields) {
      if (f.type === 'attachment') (f.value as AttachmentValue).key.fill(0);
      if (f.type === 'passkey') (f.value as PasskeyValue).privateKey.fill(0);
    }
  }
}
