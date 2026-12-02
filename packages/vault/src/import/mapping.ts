// The import mapping of overview §15 (D124, D131, D133, D242): a parser's source items into items
// that always write, each under its source folder path, with the counts the preview shows (D125).

import {
  ITEM_CAP,
  ID_LENGTH,
  MAX_ATTACHMENT_SIZE,
  itemContentLength,
  parseOtpauthUri,
  parseTotpSecret,
} from '@blindvault/crypto';

import {
  type AttachmentValue,
  type Field,
  type Item,
  LABEL_MAX,
  TAGS_MAX,
  TAG_MAX,
  TITLE_MAX,
  isValidDate,
  isValidSeedPhrase,
  itemToCbor,
  normalizeSeedPhrase,
  normalizeTags,
} from '../item';
import { sealAttachment } from '../attachment';
import { FOLDER_NAME_MAX } from '../folder';
import type { StoredBlob } from '../store';
import { type FieldType, type RoleDefinition, type Template, roleOf, template } from '../templates';
import { codePointLength } from '../text';
import {
  type AttachmentLoss,
  type PasskeyLoss,
  type SourceField,
  type SourceFile,
  type SourceItem,
  type SourceParse,
  type SourcePasskey,
  wipePasskeyKey,
} from './source';

export interface MappedItem {
  /** With no `folderId`: the import places it under its landing folder (D125). */
  readonly item: Item;
  /** The source folder path, outermost first, blank names left out; empty for the landing folder. */
  readonly folder: readonly string[];
  /** The blobs of its attachments, written with it (attachments.md §8). */
  readonly blobs?: readonly StoredBlob[];
}

export interface MappedImport {
  readonly items: readonly MappedItem[];
  /** Source entries the parser left out, and items above the item cap (D129, D139). */
  readonly skipped: number;
  /** Source attachments imported as `attachment` fields (D321). */
  readonly attachments: number;
  /**
   * Source attachments not imported, by reason: `missing` and `size` named in their item's notes,
   * `ambiguous` in `unlinked` (attachments.md §8, D322).
   */
  readonly lostAttachments: Readonly<Record<AttachmentLoss, number>>;
  /** The export's paths of the files linked to no one item, which the preview names (D322). */
  readonly unlinked: readonly string[];
  /** Items whose category matched no template, turned into Secure Notes. */
  readonly notes: number;
  /** Source passkeys imported as `passkey` fields (D321). */
  readonly passkeys: number;
  /** Source passkeys not imported, by reason, each named in its item's notes (D321). */
  readonly lostPasskeys: Readonly<Record<PasskeyLoss, number>>;
}

// Copied from BlindPass's `isSecretKey` (apps/web/src/lib/import/customFields.ts), run against the
// key lowercased with every other character run as `_`; short tokens need `_` boundaries.
const SECRET_SUBSTRINGS = /password|secret|mnemonic|recovery_?phrase|private_?key|^totp/;
const SECRET_TOKENS = /(^|_)(pin|cvv|cvc)(_|$)/;
const TOTP_TOKENS = /(^|_)(totp|otp|2fa|mfa|one_time_password)(_|$)|authenticator/;

const SECRET_TYPES = new Set<FieldType>(['secret', 'seed-phrase', 'totp']);
// The Secure Note template (templates.ts): no roles, so every field keeps its label.
const NOTE: Template = { id: 'secure-note', version: 1, roles: [] };

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

function isSecretKey(key: string): boolean {
  const k = normalizedKey(key);
  return SECRET_SUBSTRINGS.test(k) || SECRET_TOKENS.test(k);
}

function isTotpKey(key: string): boolean {
  return TOTP_TOKENS.test(normalizedKey(key));
}

/** Every `White_Space` at either end, as `isTrimmed` reads it; `trim()` keeps U+0085 (D332). */
const trim = (text: string) => text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');

/** Single-line, trimmed, at most `max` code points; '' when nothing is left. */
function bounded(text: string, max: number): string {
  const line = trim(text.replace(/[\r\n]+/g, ' '));
  return trim(Array.from(line).slice(0, max).join(''));
}

function totpOf(f: SourceField): Field['value'] | undefined {
  try {
    return parseOtpauthUri(f.value);
  } catch {
    // Not a URI: a bare base32 secret counts only under a TOTP-looking key (D133).
  }
  if (!isTotpKey(f.key)) return undefined;
  try {
    return parseTotpSecret(f.value);
  } catch {
    return undefined;
  }
}

/** The value as the role's type stores it, or nothing when it fails that type (D242). */
function roleValue(def: RoleDefinition, value: string): string | undefined {
  switch (def.type) {
    case 'long-text':
    case 'secret':
      return value;
    case 'date':
      return isValidDate(value, def.monthPrecision === true) ? value : undefined;
    case 'seed-phrase': {
      const phrase = normalizeSeedPhrase(value);
      return isValidSeedPhrase(phrase) ? phrase : undefined;
    }
    default:
      return /[\r\n]/.test(value) ? undefined : value;
  }
}

function mapField(f: SourceField, t: Template, taken: Set<string>): Field {
  const label = bounded(f.key, LABEL_MAX) || 'Field';
  const totp = totpOf(f);
  if (totp !== undefined) return { type: 'totp', value: totp, label };
  const def = f.role === undefined || taken.has(f.role) ? undefined : roleOf(t, f.role);
  // A hidden value fills only a masked role: the source hid it (D242).
  if (def && (f.hidden !== true || SECRET_TYPES.has(def.type))) {
    const value = roleValue(def, f.value);
    if (value !== undefined) {
      taken.add(def.role);
      return { type: def.type, value, role: def.role };
    }
  }
  // A TOTP-looking key is secret-looking too: a value that is no TOTP stays masked (D131).
  const secret =
    f.hidden === true ||
    isSecretKey(f.key) ||
    isTotpKey(f.key) ||
    (def !== undefined && SECRET_TYPES.has(def.type));
  if (secret) return { type: 'secret', value: f.value, label };
  return { type: /[\r\n]/.test(f.value) ? 'long-text' : 'text', value: f.value, label };
}

/** `rpId (user name)`, as a passkey not imported is named in its item's notes (D321). */
function passkeyName(p: SourcePasskey): string {
  return p.userName === undefined ? p.rpId : `${p.rpId} (${p.userName})`;
}

function passkeyField(p: SourcePasskey): Field[] {
  if (p.kind === 'read') throw new Error('a passkey reached the mapping with its source key');
  return p.kind === 'rewritten' ? [{ type: 'passkey', value: p.value }] : [];
}

interface SealedFiles {
  readonly fields: readonly Field[];
  readonly blobs: readonly StoredBlob[];
  /** Names of the files empty or above 10 MiB, wiped. */
  readonly lost: readonly string[];
}

/** Each file sealed as an attachment (attachments.md §8), its bytes wiped; `type` is unknown. */
function sealFiles(files: readonly SourceFile[]): SealedFiles {
  const fields: Field[] = [];
  const blobs: StoredBlob[] = [];
  const lost: string[] = [];
  for (const file of files) {
    if (file.bytes.length < 1 || file.bytes.length > MAX_ATTACHMENT_SIZE) {
      file.bytes.fill(0);
      lost.push(file.name);
      continue;
    }
    const sealed = sealAttachment({ name: file.name, type: '', bytes: file.bytes });
    fields.push({ type: 'attachment', value: sealed.value });
    blobs.push(sealed.blob);
  }
  return { fields, blobs, lost };
}

/** The item of a source item; `note` when its category matched no template. */
function mapItem(source: SourceItem, files: SealedFiles): { item: Item; note: boolean } {
  const known = source.template === undefined ? undefined : template(source.template);
  const t = known ?? NOTE;
  const note = known === undefined;
  const title = bounded(source.title, TITLE_MAX) || 'Untitled';
  const category = note ? bounded(source.category ?? '', TITLE_MAX) : '';
  const taken = new Set<string>();
  const fields = [
    ...source.fields.filter((f) => f.value !== '').map((f) => mapField(f, t, taken)),
    ...files.fields,
    ...(source.passkeys ?? []).flatMap(passkeyField),
  ];

  const valid = (tag: string) => !/[\r\n]/.test(tag) && codePointLength(tag.trim()) <= TAG_MAX;
  const tags = normalizeTags((source.tags ?? []).filter(valid));
  const extraTags = [...(source.tags ?? []).filter((tag) => !valid(tag)), ...tags.slice(TAGS_MAX)];
  const lost = [...(source.attachments ?? []), ...files.lost];
  const lostPasskeys = (source.passkeys ?? []).filter((p) => p.kind === 'lost').map(passkeyName);
  const notes = [
    source.notes ?? '',
    lost.length > 0 ? `[Lost attachments: ${lost.join(', ')}]` : '',
    lostPasskeys.length > 0 ? `[Passkeys not imported: ${lostPasskeys.join(', ')}]` : '',
    extraTags.length > 0 ? `[More tags: ${extraTags.join(', ')}]` : '',
  ]
    .filter((part) => part !== '')
    .join('\n\n');

  return {
    item: {
      templateId: t.id,
      templateVersion: t.version,
      title: category ? bounded(`[${category}] ${title}`, TITLE_MAX) : title,
      fields,
      tags: tags.slice(0, TAGS_MAX),
      ...(notes ? { notes } : {}),
    },
    note,
  };
}

/** Wipes the files and passkey keys a source item still holds. */
function wipeSource(source: SourceItem): void {
  for (const file of source.files ?? []) file.bytes.fill(0);
  for (const p of source.passkeys ?? []) {
    if (p.kind === 'read') wipePasskeyKey(p.key);
    if (p.kind === 'rewritten') p.value.privateKey.fill(0);
  }
}

/**
 * Maps every source item; one above the item cap, with its landing folder ID, is skipped. Each
 * source file is sealed and its bytes wiped; a skipped item's attachment and passkey keys are
 * wiped too, and a mapping that throws wipes every key and file of the parse first (D332).
 */
export function mapImport(parse: SourceParse): MappedImport {
  const sealed: Uint8Array[] = [];
  try {
    return mapAll(parse, sealed);
  } catch (e) {
    for (const key of sealed) key.fill(0);
    for (const source of parse.items) wipeSource(source);
    throw e;
  }
}

function mapAll(parse: SourceParse, sealed: Uint8Array[]): MappedImport {
  const items: MappedItem[] = [];
  let skipped = parse.skipped;
  let attachments = 0;
  const unlinked = parse.unlinked ?? [];
  const lostAttachments: Record<AttachmentLoss, number> = {
    missing: 0,
    size: 0,
    ambiguous: unlinked.length,
  };
  let notes = 0;
  let passkeys = 0;
  const lostPasskeys: Record<PasskeyLoss, number> = { counter: 0, 'user-handle': 0, format: 0 };
  for (const source of parse.items) {
    const files = sealFiles(source.files ?? []);
    for (const f of files.fields) sealed.push((f.value as AttachmentValue).key);
    const { item, note } = mapItem(source, files);
    const placed = itemToCbor({ ...item, folderId: new Uint8Array(ID_LENGTH) }, false);
    if (itemContentLength(placed) > ITEM_CAP) {
      for (const f of files.fields) (f.value as AttachmentValue).key.fill(0);
      wipeSource(source);
      skipped++;
      continue;
    }
    const folder = (source.folder ?? []).map((name) => bounded(name, FOLDER_NAME_MAX));
    items.push({
      item,
      folder: folder.filter((name) => name !== ''),
      ...(files.blobs.length > 0 ? { blobs: files.blobs } : {}),
    });
    attachments += files.blobs.length;
    lostAttachments.missing += source.attachments?.length ?? 0;
    lostAttachments.size += files.lost.length;
    if (note) notes++;
    for (const p of source.passkeys ?? []) {
      if (p.kind === 'lost') lostPasskeys[p.reason]++;
      else passkeys++;
    }
  }
  return { items, skipped, attachments, lostAttachments, unlinked, notes, passkeys, lostPasskeys };
}
