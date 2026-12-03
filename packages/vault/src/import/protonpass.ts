// Proton Pass's unencrypted JSON export, the `Proton Pass/data.json` of its zip (overview §15,
// D123). Copied from BlindPass's parser and adapted to `SourceItem` (architecture.md, BlindPass
// inventory): each vault is a folder, and content keys no reader takes are kept as fields. A
// PGP-encrypted export is refused (D146): as an armored message, and as the zip's `data.pgp`. A
// login's passkeys are read from their MessagePack `content` (D321, D324). A file an item lists in
// `files` is the zip's `files/<name>` beside `data.json`, as Proton's export code writes it (D327).

import { ImportRejectedError } from '../errors';
import { type MessagePack, readMessagePack, wipeMessagePack } from './msgpack';
import {
  type Json,
  type PasskeyLoss,
  type SourceField,
  type SourceFile,
  type SourceItem,
  type SourceParse,
  type SourcePasskey,
  type SourcePasskeyKey,
  base64,
  field,
  isObject,
  object,
  optional,
  readJson,
  rest,
  text,
  expiry,
} from './source';
import { EntryCopies, baseName, readText, readZip } from './zip';

const TEMPLATES = new Map([
  ['login', 'login'],
  ['note', 'secure-note'],
  ['creditCard', 'card'],
  ['identity', 'identity'],
  ['sshKey', 'developer-credential'],
]);

/** How deep sections may nest: a file nesting deeper is not an export Proton writes (D332). */
export const MAX_SECTION_DEPTH = 32;

/** Extra fields, and the fields of the sections that hold them. */
function extras(list: unknown[], depth = 1): SourceField[] {
  if (depth > MAX_SECTION_DEPTH) throw new ImportRejectedError('not-this-format');
  return list.flatMap((f: unknown) => {
    if (!isObject(f)) return [];
    if (Array.isArray(f.sectionFields)) return extras(f.sectionFields, depth + 1);
    const data = object(f.data);
    const value = text(data.content) || text(data.totpUri);
    return text(f.fieldName) ? field(text(f.fieldName), value, undefined, f.type === 'hidden') : [];
  });
}

/** `YYYY-MM` or `MM/YY(YY)`; any other text is kept as it is. */
function cardExpiry(date: string): SourceField[] {
  const iso = /^(\d{4})-(\d{1,2})$/.exec(date);
  if (iso) return expiry(iso[2] ?? '', iso[1] ?? '');
  const slash = /^(\d{1,2})\s*\/\s*(\d{2,4})$/.exec(date);
  if (slash) return expiry(slash[1] ?? '', slash[2] ?? '');
  return field('Expiry', date);
}

function content(type: string, c: Json): SourceField[] {
  switch (type) {
    case 'login': {
      const urls = Array.isArray(c.urls) ? c.urls : [];
      const [url, ...more] = urls.map(text).filter(Boolean);
      const username = text(c.itemUsername);
      return [
        ...field('Username', username || text(c.itemEmail), 'username'),
        ...(username ? field('Email', text(c.itemEmail)) : []),
        ...field('Password', text(c.password), 'password'),
        ...field('URL', url, 'url'),
        ...more.flatMap((u) => field('URL', u)),
        ...field('TOTP', text(c.totpUri)),
        ...rest(c, ['itemUsername', 'itemEmail', 'password', 'urls', 'totpUri']),
      ];
    }
    case 'creditCard':
      return [
        ...field('Cardholder', text(c.cardholderName), 'cardholder'),
        ...field('Number', text(c.number), 'number'),
        ...cardExpiry(text(c.expirationDate)),
        ...field('CVV', text(c.verificationNumber), 'cvv'),
        ...field('PIN', text(c.pin), 'pin'),
        ...rest(c, ['cardholderName', 'number', 'expirationDate', 'verificationNumber', 'pin']),
      ];
    case 'identity':
      return [
        ...field('First name', text(c.firstName), 'firstName'),
        ...field('Last name', text(c.lastName), 'lastName'),
        ...field('Email', text(c.email), 'email'),
        ...field('Phone', text(c.phoneNumber), 'phone'),
        ...field('Address', text(c.streetAddress), 'address'),
        ...rest(c, ['firstName', 'lastName', 'email', 'phoneNumber', 'streetAddress']),
      ];
    case 'sshKey':
      return [
        ...field('Private key', text(c.privateKey), 'secret'),
        ...field('Public key', text(c.publicKey)),
        ...rest(c, ['privateKey', 'publicKey']),
      ];
    default:
      return rest(c, []);
  }
}

/** The `c` of a `{t, c}` tagged value whose `t` is `tag` (D324). */
function tagged(value: MessagePack | undefined, tag: string): MessagePack | undefined {
  if (!(value instanceof Map) || value.size !== 2 || value.get('t') !== tag) return undefined;
  return value.get('c');
}

/** An array of uint8 as bytes, copied; `undefined` for anything else. */
function bytesOf(value: MessagePack | undefined): Uint8Array | undefined {
  if (!Array.isArray(value)) return undefined;
  if (!value.every((b) => typeof b === 'number' && Number.isInteger(b) && b >= 0 && b <= 0xff)) {
    return undefined;
  }
  return Uint8Array.from(value as number[]);
}

/** A 32-byte coordinate, `{t: "bytes", c: <32 uint8>}`. */
function coordinate(value: MessagePack | undefined): Uint8Array | undefined {
  const bytes = bytesOf(tagged(value, 'bytes'));
  if (bytes?.length === 32) return bytes;
  bytes?.fill(0);
  return undefined;
}

/** The curve, `{t: "int", c: {inner: <16 uint8, little-endian>}}`, when it fits in a byte. */
function curve(value: MessagePack | undefined): number | undefined {
  const inner = tagged(value, 'int');
  if (!(inner instanceof Map) || inner.size !== 1) return undefined;
  const bytes = bytesOf(inner.get('inner'));
  if (bytes?.length !== 16 || bytes.subarray(1).some((b) => b !== 0)) return undefined;
  return bytes[0];
}

const COSE_KEYS = {
  OKP: { alg: 'EdDSA', crv: 6, labels: [-1, -2, -4] },
  EC2: { alg: 'ES256', crv: 1, labels: [-1, -2, -3, -4] },
} as const;

/** The COSE key of a passkey's `content` (D324), or `undefined` when its shape is not read. */
function coseKey(value: MessagePack | undefined): SourcePasskeyKey | undefined {
  if (!(value instanceof Map)) return undefined;
  const kty = tagged(value.get('kty'), 'assign');
  const spec = kty === 'OKP' || kty === 'EC2' ? COSE_KEYS[kty] : undefined;
  const par = value.get('par');
  if (!spec || tagged(value.get('alg'), 'assign') !== spec.alg || !Array.isArray(par)) {
    return undefined;
  }
  const params = new Map<number, MessagePack>();
  for (const pair of par) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined;
    const label = tagged(pair[0], 'int');
    if (typeof label !== 'number' || params.has(label)) return undefined;
    params.set(label, pair[1] ?? null);
  }
  const labels: readonly number[] = spec.labels;
  if (params.size !== labels.length || ![...params.keys()].every((l) => labels.includes(l))) {
    return undefined;
  }
  if (curve(params.get(-1)) !== spec.crv) return undefined;
  const x = coordinate(params.get(-2));
  const secret = coordinate(params.get(-4));
  const y = kty === 'EC2' ? coordinate(params.get(-3)) : undefined;
  if (x && secret && kty === 'OKP') return { format: 'cose', algorithm: 'EdDSA', seed: secret, x };
  if (x && secret && y) return { format: 'cose', algorithm: 'ES256', d: secret, x, y };
  for (const part of [x, secret, y]) part?.fill(0);
  return undefined;
}

function sameBytes(a: Uint8Array, value: MessagePack | undefined): boolean {
  const b = bytesOf(value);
  return b?.length === a.length && b.every((x, i) => x === a[i]);
}

/** The second-level map of a passkey's `content`: `{c: <uint8 of MessagePack>, v: 1}`. */
function inner(content: string): MessagePack | undefined {
  const raw = base64(content);
  if (raw === undefined) return undefined;
  const outer = readMessagePack(raw);
  raw.fill(0);
  const bytes = outer instanceof Map && outer.get('v') === 1 ? bytesOf(outer.get('c')) : undefined;
  wipeMessagePack(outer);
  if (bytes === undefined) return undefined;
  const read = readMessagePack(bytes);
  bytes.fill(0);
  return read;
}

function passkey(entry: unknown): SourcePasskey {
  if (!isObject(entry)) return { rpId: '', kind: 'lost', reason: 'format' };
  const userName = text(entry.userName);
  const named = { rpId: text(entry.rpId), ...(userName ? { userName } : {}) };
  const lost = (reason: PasskeyLoss): SourcePasskey => ({ ...named, kind: 'lost', reason });
  const c = inner(text(entry.content));
  try {
    if (!(c instanceof Map)) return lost('format');
    const cnt = c.get('cnt');
    // No counter, or 0, is what the app signs with; a site holding more may take it for a clone.
    if (typeof cnt === 'number' && cnt > 0) return lost('counter');
    if (cnt !== null && cnt !== 0) return lost('format');
    if (text(entry.userHandle) === '') return lost('user-handle');
    const credentialId = base64(text(entry.credentialId));
    const userHandle = base64(text(entry.userHandle));
    const createdAt = typeof entry.createTime === 'number' ? entry.createTime * 1000 : NaN;
    if (
      credentialId === undefined ||
      userHandle === undefined ||
      !sameBytes(credentialId, c.get('cid')) ||
      !sameBytes(userHandle, c.get('uhd')) ||
      c.get('rid') !== named.rpId ||
      !Number.isSafeInteger(createdAt) ||
      createdAt < 0
    ) {
      return lost('format');
    }
    const key = coseKey(c.get('key'));
    if (key === undefined) return lost('format');
    return { ...named, kind: 'read', key, credentialId, userHandle, createdAt };
  } finally {
    wipeMessagePack(c);
  }
}

function passkeys(type: string, c: Json): SourcePasskey[] {
  return type === 'login' && Array.isArray(c.passkeys) ? c.passkeys.map(passkey) : [];
}

/** The zip's entries and where its files are, for an item's `files` (D327). */
interface Archive {
  readonly entries: Map<string, Uint8Array>;
  /** `files/` beside `data.json`. */
  readonly dir: string;
  /** The paths an item took. */
  readonly used: Set<string>;
  /** The copies the items took, bounded together (D332). */
  readonly copies: EntryCopies;
}

/** Proton's `sanitizeFileName`: `/` and `\` become `_`, the ends trimmed. */
const sanitize = (name: string) => name.replace(/[/\\]/g, '_').trim();

/**
 * The files an item lists: each one the zip holds goes in `files` as a copy, its path in `used`;
 * one it does not, and every one of a JSON export, is named in `attachments` (D327).
 */
function attached(entry: Json, archive: Archive | undefined) {
  const names = (Array.isArray(entry.files) ? entry.files : []).map(text).filter(Boolean);
  const files: SourceFile[] = [];
  const attachments: string[] = [];
  for (const name of names) {
    const path = `${archive?.dir ?? ''}${sanitize(name)}`;
    const content = archive?.entries.get(path);
    if (archive === undefined || content === undefined) {
      attachments.push(name);
      continue;
    }
    // A copy each: the sealing wipes it, and two items may list one file.
    files.push({ name, bytes: archive.copies.take(content) });
    archive.used.add(path);
  }
  return {
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(files.length > 0 ? { files } : {}),
  };
}

function item(entry: Json, data: Json, folder: string[], archive?: Archive): SourceItem {
  const type = text(data.type);
  const template = TEMPLATES.get(type);
  const meta = object(data.metadata);
  const c = object(data.content);
  const found = passkeys(type, c);
  return {
    title: text(meta.name),
    ...(template ? { template } : { category: `Proton ${type || 'item'}` }),
    fields: [
      ...content(type, c),
      ...Object.values(c).flatMap((v) => (Array.isArray(v) ? extras(v) : [])),
      ...field('Alias', text(entry.aliasEmail)),
      ...extras(Array.isArray(data.extraFields) ? data.extraFields : []),
    ],
    ...optional(text(meta.note), folder),
    ...attached(entry, archive),
    ...(found.length > 0 ? { passkeys: found } : {}),
  };
}

/** Parses a Proton Pass JSON export; an entry with no `data` object is skipped and counted. */
export function parseProtonPassJson(json: string): SourceParse {
  return parse(json);
}

function parse(json: string, archive?: Archive): SourceParse {
  if (json.trimStart().startsWith('-----BEGIN PGP MESSAGE-----')) {
    throw new ImportRejectedError('encrypted-export');
  }
  const data = readJson(json);
  if (!isObject(data)) throw new ImportRejectedError('not-this-format');
  if (data.encrypted === true) throw new ImportRejectedError('encrypted-export');
  if (!isObject(data.vaults)) throw new ImportRejectedError('not-this-format');
  const items: SourceItem[] = [];
  let entries = 0;
  for (const vault of Object.values(data.vaults)) {
    if (!isObject(vault) || !Array.isArray(vault.items)) continue;
    const folder = [text(vault.name)].filter(Boolean);
    for (const entry of vault.items) {
      entries++;
      if (isObject(entry) && isObject(entry.data)) {
        items.push(item(entry, entry.data, folder, archive));
      }
    }
  }
  return { items, skipped: entries - items.length };
}

/**
 * Proton Pass's zip export: its `data.json` and the files its items list, or a refusal for the
 * encrypted `data.pgp` (D146). Each entry of `files/` that no item lists is named in `unlinked`;
 * every entry is wiped once read, the items holding copies of their files (D327), wiped too when
 * the parse fails.
 */
export function parseProtonPassZip(bytes: Uint8Array): SourceParse {
  const entries = readZip(bytes);
  const copies = new EntryCopies();
  try {
    const named = (name: string) => [...entries.keys()].find((n) => baseName(n) === name);
    if (named('data.pgp') !== undefined) throw new ImportRejectedError('encrypted-export');
    const path = named('data.json');
    const data = path === undefined ? undefined : entries.get(path);
    if (path === undefined || data === undefined) throw new ImportRejectedError('not-this-format');
    const dir = `${path.slice(0, path.length - 'data.json'.length)}files/`;
    const archive = { entries, dir, used: new Set<string>(), copies };
    const parsed = parse(readText(data), archive);
    const unlinked = [...entries.keys()].filter(
      (p) => p.startsWith(dir) && !p.endsWith('/') && !archive.used.has(p),
    );
    return { ...parsed, ...(unlinked.length > 0 ? { unlinked } : {}) };
  } catch (e) {
    copies.wipe();
    throw e;
  } finally {
    for (const content of entries.values()) content.fill(0);
  }
}
