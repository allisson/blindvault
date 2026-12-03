// 1Password's `.1pux` export (overview §15, D123): a zip whose `export.data` is JSON, accounts →
// vaults → items. Copied from BlindPass's parser and adapted to `SourceItem` (architecture.md,
// BlindPass inventory): each vault is a folder, a login field's value is read as the plain string
// the export writes, and every field is kept, its source id giving the template role. A file an
// item cites is `files/<documentId>__<fileName>` in the zip, as the real export of D325 shows it.

import { ImportRejectedError } from '../errors';
import {
  type Json,
  type SourceField,
  type SourceFile,
  type SourceItem,
  type SourceParse,
  field,
  humanize,
  isObject,
  object,
  optional,
  readJson,
  text,
} from './source';
import { EntryCopies, readText, readZip } from './zip';

const TEMPLATES = new Map([
  ['001', 'login'],
  ['002', 'card'],
  ['003', 'secure-note'],
  ['004', 'identity'],
  ['005', 'login'],
  ['103', 'document'],
  ['106', 'document'],
  ['108', 'document'],
  ['112', 'developer-credential'],
  ['114', 'developer-credential'],
]);

const CATEGORIES = new Map([
  // A file, as the real export of D325 shows it.
  ['006', 'Document'],
  ['100', 'Software License'],
  ['101', 'Bank Account'],
  ['102', 'Database'],
  ['103', "Driver's License"],
  ['104', 'Outdoor License'],
  ['105', 'Membership'],
  ['106', 'Passport'],
  ['107', 'Rewards Program'],
  ['108', 'Social Security Number'],
  ['109', 'Wireless Router'],
  ['110', 'Server'],
  ['111', 'Email Account'],
  ['113', 'Medical Record'],
  ['115', 'Document'],
]);

/** The template role each source field id fills. */
const ROLES = new Map([
  [
    'login',
    new Map([
      ['username', 'username'],
      ['password', 'password'],
    ]),
  ],
  [
    'card',
    new Map([
      ['cardholder', 'cardholder'],
      ['ccnum', 'number'],
      ['expiry', 'expiry'],
      ['cvv', 'cvv'],
      ['pin', 'pin'],
    ]),
  ],
  [
    'identity',
    new Map([
      ['firstname', 'firstName'],
      ['lastname', 'lastName'],
      ['birthdate', 'birthDate'],
      ['email', 'email'],
      ['defphone', 'phone'],
      ['address', 'address'],
    ]),
  ],
  [
    'document',
    new Map([
      ['number', 'number'],
      ['fullname', 'fullName'],
      ['name', 'fullName'],
      ['issuing_authority', 'issuer'],
      ['issue_date', 'issueDate'],
      ['expiry_date', 'expiryDate'],
    ]),
  ],
  [
    'developer-credential',
    new Map([
      ['private_key', 'secret'],
      ['credential', 'secret'],
    ]),
  ],
]);

/** A section field's value, whose one key names its kind: `string`, `concealed`, `monthYear`… */
function read(value: unknown): { kind: string; text: string } {
  const [kind, v] = Object.entries(object(value)).find(([, x]) => x !== null) ?? ['', ''];
  if (typeof v === 'string' || typeof v === 'number') {
    const s = String(v);
    if (kind === 'monthYear' && /^\d{6}$/.test(s))
      return { kind, text: `${s.slice(0, 4)}-${s.slice(4)}` };
    if (kind === 'date' && typeof v === 'number') {
      const date = new Date(v * 1000);
      return { kind, text: Number.isNaN(date.getTime()) ? s : date.toISOString().slice(0, 10) };
    }
    return { kind, text: s };
  }
  const o = object(v);
  if (kind === 'address') {
    const parts = [o.street, o.city, o.state, o.zip, o.country].map(text).filter(Boolean);
    return { kind, text: parts.join(', ') };
  }
  return { kind, text: text(o.email_address) || text(o.privateKey) };
}

function fields(details: Json, overview: Json, template: string | undefined): SourceField[] {
  const roles = ROLES.get(template ?? '');
  const login = (Array.isArray(details.loginFields) ? details.loginFields : []).filter(isObject);
  const sections = (Array.isArray(details.sections) ? details.sections : []).filter(isObject);
  const urls = Array.isArray(overview.urls) ? overview.urls : [];
  const [url, ...more] = [
    ...new Set([text(overview.url), ...urls.map((u: unknown) => text(object(u).url))]),
  ].filter(Boolean);
  return [
    ...login.flatMap((f) => {
      const key = text(f.designation) || text(f.name) || text(f.id);
      const value = typeof f.value === 'string' ? f.value : read(f.value).text;
      return key
        ? field(humanize(key), value, roles?.get(text(f.designation)), f.fieldType === 'P')
        : [];
    }),
    ...field('Password', text(details.password), 'password'),
    ...field('URL', url, template === 'login' ? 'url' : undefined),
    ...more.flatMap((u) => field('URL', u)),
    ...sections.flatMap((s) =>
      (Array.isArray(s.fields) ? s.fields : []).filter(isObject).flatMap((f) => {
        const key = text(f.id) || text(f.name);
        const label = text(f.title) || humanize(key);
        const { kind, text: value } = read(f.value);
        return label ? field(label, value, roles?.get(key), kind === 'concealed') : [];
      }),
    ),
  ];
}

/** The files an item cites: a Document's `documentAttributes` and each file field's (D325). */
function cited(details: Json): { name: string; path: string }[] {
  const sections = (Array.isArray(details.sections) ? details.sections : []).filter(isObject);
  return [
    object(details.documentAttributes),
    ...sections.flatMap((s) =>
      (Array.isArray(s.fields) ? s.fields : [])
        .filter(isObject)
        .map((f) => object(object(f.value).file)),
    ),
  ].flatMap((f) => {
    const name = text(f.fileName);
    const id = text(f.documentId);
    // No documentId, no path: the file is named as not in the export.
    return name ? [{ name, path: id ? `files/${id}__${name}` : '' }] : [];
  });
}

/**
 * The item; each file it cites that the zip holds goes in `files` as a copy, its path in `used`,
 * and one the zip does not hold is named in `attachments`.
 */
function item(
  o: Json,
  folder: string[],
  entries: Map<string, Uint8Array>,
  used: Set<string>,
  copies: EntryCopies,
) {
  const uuid = text(o.categoryUuid);
  const template = TEMPLATES.get(uuid);
  const overview = object(o.overview);
  const details = object(o.details);
  const tags = (Array.isArray(overview.tags) ? overview.tags : []).map(text).filter(Boolean);
  const attachments = (Array.isArray(o.files) ? o.files : [])
    .map((f: unknown) => text(object(f).fileName))
    .filter(Boolean);
  const files: SourceFile[] = [];
  for (const { name, path } of cited(details)) {
    const content = entries.get(path);
    if (content === undefined) {
      attachments.push(name);
      continue;
    }
    // A copy each: the sealing wipes it, and two items may cite one file (D332 bounds them).
    files.push({ name, bytes: copies.take(content) });
    used.add(path);
  }
  const category = CATEGORIES.get(uuid) ?? (uuid ? `1Password category ${uuid}` : '1Password item');
  return {
    title: text(overview.title),
    ...(template ? { template } : { category }),
    fields: [
      // A passport, driver's license or SSN is a Document of that kind (D242).
      ...(template === 'document' ? field('Document type', category, 'documentType') : []),
      ...fields(details, overview, template),
    ],
    ...optional(text(details.notesPlain), folder),
    ...(tags.length > 0 ? { tags } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(files.length > 0 ? { files } : {}),
  } satisfies SourceItem;
}

/**
 * Parses a 1Password `.1pux` export; an item that is not an object is skipped and counted. Each
 * file of `files/` that no item cites is named in `unlinked` (D325); every entry is wiped once
 * read, the items holding copies of the files they cite, wiped too when the parse fails.
 */
export function parseOnePasswordExport(bytes: Uint8Array): SourceParse {
  const entries = readZip(bytes);
  const copies = new EntryCopies();
  const wipe = () => {
    for (const content of entries.values()) content.fill(0);
  };
  try {
    const data = entries.get('export.data');
    if (data === undefined) throw new ImportRejectedError('not-this-format');
    const json = readJson(readText(data));
    if (!isObject(json) || !Array.isArray(json.accounts)) {
      throw new ImportRejectedError('not-this-format');
    }
    const items: SourceItem[] = [];
    const used = new Set<string>();
    let count = 0;
    for (const account of json.accounts.filter(isObject)) {
      for (const vault of (Array.isArray(account.vaults) ? account.vaults : []).filter(isObject)) {
        const folder = [text(object(vault.attrs).name)].filter(Boolean);
        for (const entry of Array.isArray(vault.items) ? vault.items : []) {
          count++;
          if (isObject(entry)) items.push(item(entry, folder, entries, used, copies));
        }
      }
    }
    const unlinked = [...entries.keys()].filter(
      (path) => path.startsWith('files/') && !path.endsWith('/') && !used.has(path),
    );
    return {
      items,
      skipped: count - items.length,
      ...(unlinked.length > 0 ? { unlinked } : {}),
    };
  } catch (e) {
    copies.wipe();
    throw e;
  } finally {
    wipe();
  }
}
