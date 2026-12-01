// Bitwarden's unencrypted JSON export (overview §15, D123). Copied from BlindPass's parser and
// adapted to `SourceItem` (architecture.md, BlindPass inventory). An encrypted export, protected by
// a password or by the account key, carries `"encrypted": true` and is refused (D146). A login's
// `fido2Credentials` are its passkeys, and the `.zip` with attachments links each file to its item
// by the folder it is in, both read as the real export of D322 shows them (D321).

import { ImportRejectedError } from '../errors';
import {
  type Json,
  type SourceField,
  type SourceFile,
  type SourceItem,
  type SourceParse,
  type SourcePasskey,
  base64url,
  expiry,
  field,
  isObject,
  object,
  optional,
  readJson,
  rest,
  text,
} from './source';
import { readText, readZip } from './zip';

const TEMPLATES = new Map([
  [1, 'login'],
  [2, 'secure-note'],
  [3, 'card'],
  [4, 'identity'],
  [5, 'developer-credential'],
]);

/** Text (0), hidden (1) and boolean (2) fields; a linked field (3) points at another, no value. */
function custom(list: unknown): SourceField[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((f: unknown) => {
    if (!isObject(f) || !text(f.name) || ![0, 1, 2].includes(f.type as number)) return [];
    return field(text(f.name), text(f.value), undefined, f.type === 1);
  });
}

function fields(o: Json): SourceField[] {
  switch (o.type) {
    case 1: {
      const login = object(o.login);
      const uris = Array.isArray(login.uris) ? login.uris : [];
      const [url, ...more] = uris.map((u: unknown) => text(object(u).uri)).filter(Boolean);
      return [
        ...field('Username', text(login.username), 'username'),
        ...field('Password', text(login.password), 'password'),
        ...field('URL', url, 'url'),
        ...more.flatMap((u) => field('URL', u)),
        ...field('TOTP', text(login.totp)),
      ];
    }
    case 3: {
      const card = object(o.card);
      return [
        ...field('Cardholder', text(card.cardholderName), 'cardholder'),
        ...field('Number', text(card.number), 'number'),
        ...expiry(text(card.expMonth), text(card.expYear)),
        ...field('CVV', text(card.code), 'cvv'),
        ...field('Brand', text(card.brand)),
      ];
    }
    case 4: {
      const id = object(o.identity);
      return [
        ...field('First name', text(id.firstName), 'firstName'),
        ...field('Last name', text(id.lastName), 'lastName'),
        ...field('Email', text(id.email), 'email'),
        ...field('Phone', text(id.phone), 'phone'),
        ...field('Address', text(id.address1), 'address'),
        ...rest(id, ['firstName', 'lastName', 'email', 'phone', 'address1']),
      ];
    }
    case 5: {
      const key = object(o.sshKey);
      return [
        ...field('Private key', text(key.privateKey), 'secret'),
        ...field('Public key', text(key.publicKey)),
        ...field('Fingerprint', text(key.keyFingerprint)),
      ];
    }
    default:
      return [];
  }
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A GUID as its 16 bytes, or the bytes after `b64.` (record-content.md §4). */
function credentialId(value: string): Uint8Array | undefined {
  if (GUID.test(value)) {
    return Uint8Array.from(value.replace(/-/g, '').match(/../g) ?? [], (b) => parseInt(b, 16));
  }
  return value.startsWith('b64.') ? base64url(value.slice(4)) : undefined;
}

/** The counter, a decimal string in the real export (D322) or a number. */
function counter(value: unknown): number | undefined {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined;
}

function passkey(entry: unknown): SourcePasskey {
  if (!isObject(entry)) return { rpId: '', kind: 'lost', reason: 'format' };
  const c = entry;
  const userName = text(c.userName);
  const named = { rpId: text(c.rpId), ...(userName ? { userName } : {}) };
  const count = counter(c.counter);
  // The app signs with 0: a site holding a higher counter may take it for a clone (D321).
  if (count !== undefined && count !== 0) return { ...named, kind: 'lost', reason: 'counter' };
  if (text(c.userHandle) === '') return { ...named, kind: 'lost', reason: 'user-handle' };
  const id = credentialId(text(c.credentialId));
  const userHandle = base64url(text(c.userHandle));
  const pkcs8 = base64url(text(c.keyValue));
  const createdAt = Date.parse(text(c.creationDate));
  if (
    count === undefined ||
    c.keyType !== 'public-key' ||
    c.keyAlgorithm !== 'ECDSA' ||
    c.keyCurve !== 'P-256' ||
    id === undefined ||
    userHandle === undefined ||
    pkcs8 === undefined ||
    !Number.isSafeInteger(createdAt) ||
    createdAt < 0
  ) {
    pkcs8?.fill(0);
    return { ...named, kind: 'lost', reason: 'format' };
  }
  const key = { format: 'pkcs8', bytes: pkcs8 } as const;
  return { ...named, kind: 'read', key, credentialId: id, userHandle, createdAt };
}

function passkeys(o: Json): SourcePasskey[] {
  const list = o.type === 1 ? object(o.login).fido2Credentials : undefined;
  return Array.isArray(list) ? list.map(passkey) : [];
}

function item(o: Json, folders: Map<string, string[]>): SourceItem {
  const template = typeof o.type === 'number' ? TEMPLATES.get(o.type) : undefined;
  const category =
    typeof o.type === 'number' ? `Bitwarden type ${String(o.type)}` : 'Bitwarden item';
  const found = passkeys(o);
  return {
    title: text(o.name),
    ...(template ? { template } : { category }),
    fields: [...fields(o), ...custom(o.fields)],
    ...optional(text(o.notes), folders.get(text(o.folderId))),
    ...(found.length > 0 ? { passkeys: found } : {}),
  };
}

/** Parses a Bitwarden JSON export; an entry that is not an object is skipped and counted. */
export function parseBitwardenJson(json: string): SourceParse {
  const data = readJson(json);
  if (!isObject(data)) throw new ImportRejectedError('not-this-format');
  if (data.encrypted === true) throw new ImportRejectedError('encrypted-export');
  if (!Array.isArray(data.items)) throw new ImportRejectedError('not-this-format');
  // A folder named `a/b` is Bitwarden's nesting.
  const folders = new Map(
    (Array.isArray(data.folders) ? data.folders : [])
      .filter(isObject)
      .map((f) => [text(f.id), text(f.name).split('/').filter(Boolean)]),
  );
  const items = data.items.filter(isObject).map((o) => item(o, folders));
  return { items, skipped: data.items.length - items.length };
}

/** A name as Bitwarden writes its item's folder in the zip (D322). */
function folderName(name: string): string {
  return name.replace(/[/\\><:"|?*]/g, '_').replace(/__+/g, '_');
}

/**
 * The index of the one item a folder of the zip holds the files of, or nothing: a folder imports
 * only when exactly one item's name gives it and it is not a repeated name's `_<n>` folder (D322).
 */
function folderOwners(items: readonly SourceItem[]): (folder: string) => number | undefined {
  const owners = new Map<string, number[]>();
  const names = new Map<string, number>();
  items.forEach((item, i) => {
    const folder = folderName(item.title);
    owners.set(folder, [...(owners.get(folder) ?? []), i]);
    names.set(item.title, (names.get(item.title) ?? 0) + 1);
  });
  const repeated = new Set(
    [...names].filter(([, count]) => count > 1).map(([name]) => folderName(name)),
  );
  return (folder) => {
    const base = /^(.*)_[1-9]\d*$/.exec(folder)?.[1];
    if (base !== undefined && repeated.has(base)) return undefined;
    const found = owners.get(folder);
    return found?.length === 1 ? found[0] : undefined;
  };
}

/**
 * Parses Bitwarden's `.zip` with attachments (D322): `data.json` is the `.json` export, and each
 * file of `attachments/<folder>/` goes to the one item the folder points to. Every other file is
 * named in `unlinked` and wiped, and so is `data.json` once read.
 */
export function parseBitwardenZip(bytes: Uint8Array): SourceParse {
  const entries = readZip(bytes);
  const wipe = () => {
    for (const content of entries.values()) content.fill(0);
  };
  const data = entries.get('data.json');
  if (data === undefined) {
    wipe();
    throw new ImportRejectedError('not-this-format');
  }
  let parse: SourceParse;
  try {
    parse = parseBitwardenJson(readText(data));
  } catch (e) {
    wipe();
    throw e;
  } finally {
    data.fill(0);
  }
  const owner = folderOwners(parse.items);
  const files = new Map<number, SourceFile[]>();
  const unlinked: string[] = [];
  for (const [path, content] of entries) {
    if (path === 'data.json' || path.endsWith('/')) continue;
    const match = /^attachments\/([^/]+)\/([^/]+)$/.exec(path);
    const at = match?.[1] === undefined ? undefined : owner(match[1]);
    if (match?.[2] === undefined || at === undefined) {
      unlinked.push(path);
      content.fill(0);
      continue;
    }
    files.set(at, [...(files.get(at) ?? []), { name: match[2], bytes: content }]);
  }
  return {
    items: parse.items.map((item, i) => {
      const held = files.get(i);
      return held ? { ...item, files: held } : item;
    }),
    skipped: parse.skipped,
    ...(unlinked.length > 0 ? { unlinked } : {}),
  };
}
