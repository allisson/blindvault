// What an import parser reads from a source file, before the mapping of overview §15 (D124) turns
// it into items: the source's own keys and values, with no BlindVault rule applied yet.

import { ImportRejectedError } from '../errors';
import type { CosePasskeyKey } from '@blindvault/crypto';

import type { PasskeyValue } from '../item';

export interface SourceField {
  /** The source's name for the value, kept as the field's label when no role takes it. */
  readonly key: string;
  readonly value: string;
  /** A role of the item's template the parser knows the value fills (`username`, `password`…). */
  readonly role?: string;
  /** The source marks the value hidden (a Bitwarden or Proton Pass hidden field). */
  readonly hidden?: true;
}

export interface SourceItem {
  readonly title: string;
  /** The factory template the source category matches; absent, the item has none (D124). */
  readonly template?: string;
  /** The source's category name, for an item with no matching template (D124). */
  readonly category?: string;
  /** Values with empty strings left out. */
  readonly fields: readonly SourceField[];
  readonly notes?: string;
  /** The source folder or group path, outermost first (D125). */
  readonly folder?: readonly string[];
  readonly tags?: readonly string[];
  /** Names of the source attachments whose files the export does not carry, dropped (D124). */
  readonly attachments?: readonly string[];
  /** The files the export carries for the item, each sealed as an attachment or named (D321). */
  readonly files?: readonly SourceFile[];
  /** The source's passkeys, each imported or named in the notes (D321). */
  readonly passkeys?: readonly SourcePasskey[];
}

/** A file of a source item, as the export carries it. */
export interface SourceFile {
  /** Its name in the export. */
  readonly name: string;
  /** Wiped once sealed, or once dropped. */
  readonly bytes: Uint8Array;
}

/**
 * Why a source attachment is not imported, as the preview counts it (attachments.md §8): its file
 * not in the export, empty or above 10 MiB, or linked to no one item (D322).
 */
export type AttachmentLoss = 'missing' | 'size' | 'ambiguous';

/** Why a source passkey is not imported, as the preview counts it (D321). */
export type PasskeyLoss = 'counter' | 'user-handle' | 'format';

interface NamedPasskey {
  /** As the source gives them, for the note naming a passkey not imported. */
  readonly rpId: string;
  readonly userName?: string;
}

/**
 * A source passkey: `read` from the file, its key not yet rewritten; `rewritten` by
 * `rewritePasskeys`, the field's value; or `lost`, with the reason.
 */
export type SourcePasskey = NamedPasskey &
  (
    | {
        readonly kind: 'read';
        /** The source's key, wiped once rewritten. */
        readonly key: SourcePasskeyKey;
        readonly credentialId: Uint8Array;
        readonly userHandle: Uint8Array;
        readonly createdAt: number;
      }
    | { readonly kind: 'rewritten'; readonly value: PasskeyValue }
    | { readonly kind: 'lost'; readonly reason: PasskeyLoss }
  );

/** A source passkey's key: PKCS#8 (Bitwarden, D322) or a COSE key's values (Proton Pass, D324). */
export type SourcePasskeyKey =
  | { readonly format: 'pkcs8'; readonly bytes: Uint8Array }
  | ({ readonly format: 'cose' } & CosePasskeyKey);

/** Zero-fills every byte array of a source passkey's key. */
export function wipePasskeyKey(key: SourcePasskeyKey): void {
  const parts =
    key.format === 'pkcs8'
      ? [key.bytes]
      : key.algorithm === 'ES256'
        ? [key.d, key.x, key.y]
        : [key.seed, key.x];
  for (const part of parts) part.fill(0);
}

export interface SourceParse {
  readonly items: readonly SourceItem[];
  /** Source entries left out, each counted once (overview §15, the preview). */
  readonly skipped: number;
  /** Files the export carries that no one item is known to hold, by their path in it (D322). */
  readonly unlinked?: readonly string[];
}

/** The field, or nothing for an empty value. */
export function field(
  key: string,
  value: string | undefined,
  role?: string,
  hidden = false,
): SourceField[] {
  if (value === undefined || value === '') return [];
  return [{ key, value, ...(role === undefined ? {} : { role }), ...(hidden ? { hidden } : {}) }];
}

/** The optional keys of a source item, left out when empty. */
export function optional(
  notes: string | undefined,
  folder?: readonly string[],
): Pick<SourceItem, 'notes' | 'folder'> {
  return {
    ...(notes ? { notes } : {}),
    ...(folder && folder.length > 0 ? { folder } : {}),
  };
}

export type Json = Record<string, unknown>;

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value when it is an object, else an empty one. */
export function object(value: unknown): Json {
  return isObject(value) ? value : {};
}

/** The value when it is a string, else ''. */
export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A JSON export, or a refusal when the file is not JSON. */
export function readJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    throw new ImportRejectedError('not-this-format');
  }
}

/** A card's expiry as `YYYY-MM`, or the month and year apart when either is not a number. */
export function expiry(month: string, year: string): SourceField[] {
  if (!/^\d{1,2}$/.test(month) || !/^(\d{2}|\d{4})$/.test(year)) {
    return [...field('Expiry month', month), ...field('Expiry year', year)];
  }
  const full = year.length === 2 ? `20${year}` : year;
  return field('Expiry', `${full}-${month.padStart(2, '0')}`, 'expiry');
}

/** A source key as a label: `phoneNumber` and `phone_number` read `Phone Number`. */
export function humanize(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

/** Each non-empty string of `o` but the `taken` keys, labelled from its key. */
export function rest(o: Json, taken: readonly string[]): SourceField[] {
  return Object.entries(o).flatMap(([key, value]) =>
    taken.includes(key) ? [] : field(humanize(key), text(value)),
  );
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Padded standard base64, strictly: `undefined` for any other character, padding or length. */
export function base64(value: string): Uint8Array | undefined {
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return undefined;
  return base64url(value.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'));
}

/** Unpadded base64url, strictly: `undefined` for any other character, length or trailing bits. */
export function base64url(value: string): Uint8Array | undefined {
  if (value.length % 4 === 1) return undefined;
  const out = new Uint8Array(Math.floor((value.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let at = 0;
  for (const char of value) {
    const digit = BASE64URL.indexOf(char);
    if (digit < 0) return undefined;
    acc = (acc << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (acc >> bits) & 0xff;
    }
  }
  return (acc & ((1 << bits) - 1)) === 0 ? out : undefined;
}
