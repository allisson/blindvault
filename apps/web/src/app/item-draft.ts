// The item editor's draft and its conversion to the session's `ItemInput`, with the rules of
// `record-content.md` §3–§4 reported per field. The session checks the content again on write.

import {
  TotpRejectedError,
  type TotpValue,
  parseOtpauthUri,
  parseTotpSecret,
} from '@blindvault/crypto';
import {
  type AttachmentValue,
  FAVORITE_TAG,
  type FieldType,
  type Item,
  type ItemInput,
  LABEL_MAX,
  type PasskeyValue,
  type StoredBlob,
  TAGS_MAX,
  TAG_MAX,
  TITLE_MAX,
  type Template,
  codePointLength,
  isFavorite,
  isValidDate,
  isValidSeedPhrase,
  normalizeSeedPhrase,
  normalizeTags,
  roleOf,
  sealAttachment,
  shownTags,
  template,
} from '@blindvault/vault';

type Field = Item['fields'][number];

export interface DraftField {
  /** Stable within the editor, for React and for the errors. */
  readonly key: number;
  readonly type: FieldType;
  readonly role?: string;
  /** The user's label; empty means none. */
  readonly label: string;
  /**
   * Text as typed. For a TOTP field, an `otpauth://` URI or a bare secret that replaces the stored
   * value in `totp`; empty keeps it.
   */
  readonly value: string;
  readonly totp?: TotpValue;
  /** An attachment field's value, kept as it is: the editor never rewrites it (D278). */
  readonly attachment?: AttachmentValue;
  /** A passkey field's value, kept as it is: only a site creates one (extension.md §7.6, D288). */
  readonly passkey?: PasskeyValue;
  /** A file picked for a new attachment, read and sealed only when the item is saved (§7). */
  readonly file?: File;
  /** A `url` field's "Match the whole domain" (`match: "domain"`, extension.md §5.4). */
  readonly matchDomain?: boolean;
}

export interface Draft {
  readonly templateId: string;
  readonly templateVersion: number;
  readonly title: string;
  readonly fields: readonly DraftField[];
  /** Comma-separated, as typed; without the favorite mark. */
  readonly tags: string;
  /** Whether the item is a favorite, kept as it is: the detail's star changes it (D361). */
  readonly favorite: boolean;
  readonly notes: string;
  /** Absent, or `undefined` once cleared: the vault root. */
  readonly folderId?: Uint8Array | undefined;
}

export type FieldError =
  | 'single-line'
  | 'date'
  | 'month'
  | 'number'
  | 'seed-phrase'
  | 'totp'
  | 'label-required'
  | 'label-too-long';

export interface DraftErrors {
  readonly title?: 'required' | 'too-long';
  readonly tags?: 'too-many' | 'too-many-favorite' | 'too-long';
  readonly fields: ReadonlyMap<number, FieldError>;
}

export type DraftResult =
  | { readonly ok: true; readonly input: ItemInput }
  | { readonly ok: false; readonly errors: DraftErrors };

let nextKey = 1;

function key(): number {
  return nextKey++;
}

const EDGES = /^\p{White_Space}+|\p{White_Space}+$/gu;

function trim(text: string): string {
  return text.replace(EDGES, '');
}

/** A new item of template `t`: its roles in order, empty. */
export function newDraft(t: Template): Draft {
  return {
    templateId: t.id,
    templateVersion: t.version,
    title: '',
    fields: t.roles.map((r) => ({ key: key(), type: r.type, role: r.role, label: '', value: '' })),
    tags: '',
    favorite: false,
    notes: '',
  };
}

/**
 * A new Login item started from the extension's popup: the page's origin as its URL, its host name
 * as its title (D345). Any other template is left as the picker made it.
 */
export function prefillLogin(
  draft: Draft,
  page: { readonly url: string; readonly title: string },
): Draft {
  if (draft.templateId !== 'login') return draft;
  return {
    ...draft,
    title: page.title,
    fields: draft.fields.map((f) => (f.role === 'url' ? { ...f, value: page.url } : f)),
  };
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Whether the user changed `draft` since `initial`, so leaving the editor asks first (D234). A
 * field's stored TOTP value is compared by identity: the editor never rewrites it.
 */
export function draftChanged(initial: Draft, draft: Draft): boolean {
  return (
    initial.templateId !== draft.templateId ||
    initial.title !== draft.title ||
    initial.tags !== draft.tags ||
    initial.notes !== draft.notes ||
    !sameBytes(initial.folderId, draft.folderId) ||
    initial.fields.length !== draft.fields.length ||
    initial.fields.some((f, i) => {
      const g = draft.fields[i];
      return (
        g?.key !== f.key ||
        f.type !== g.type ||
        f.label !== g.label ||
        f.value !== g.value ||
        f.totp !== g.totp ||
        f.attachment !== g.attachment ||
        f.passkey !== g.passkey ||
        f.file !== g.file ||
        (f.matchDomain ?? false) !== (g.matchDomain ?? false)
      );
    })
  );
}

/** `item` as a draft; the template roles it does not hold follow its own fields, empty. */
export function draftOf(item: Item): Draft {
  const fields: DraftField[] = item.fields.map((f) => ({
    key: key(),
    type: f.type,
    ...(f.role !== undefined ? { role: f.role } : {}),
    label: f.label ?? '',
    ...(typeof f.value === 'string'
      ? { value: f.value }
      : 'blobId' in f.value
        ? { value: '', attachment: f.value }
        : 'privateKey' in f.value
          ? { value: '', passkey: f.value }
          : { value: '', totp: f.value }),
    ...(f.match === 'domain' ? { matchDomain: true } : {}),
  }));
  // A role the item does not hold goes, empty, before the first field of a later role, or after
  // the last field of an earlier one: the editor shows the template's order (D312).
  const roles = template(item.templateId)?.roles ?? [];
  const rank = (f: DraftField) => roles.findIndex((r) => r.role === f.role);
  const held = new Set(item.fields.map((f) => f.role));
  for (const [i, r] of roles.entries()) {
    if (held.has(r.role)) continue;
    const later = fields.findIndex((f) => rank(f) > i);
    let at = later;
    if (at < 0) {
      at = 0;
      for (const [n, f] of fields.entries()) if (rank(f) >= 0) at = n + 1;
    }
    fields.splice(at, 0, { key: key(), type: r.type, role: r.role, label: '', value: '' });
  }
  return {
    templateId: item.templateId,
    templateVersion: item.templateVersion,
    title: item.title,
    fields,
    tags: shownTags(item).join(', '),
    favorite: isFavorite(item),
    notes: item.notes ?? '',
    ...(item.folderId ? { folderId: item.folderId } : {}),
  };
}

/** `errors` without those of the inputs that changed from `prev` to `next` (D312). */
export function clearEdited(errors: DraftErrors, prev: Draft, next: Draft): DraftErrors {
  const before = new Map(prev.fields.map((f) => [f.key, f]));
  const fields = new Map(
    [...errors.fields].filter(([k]) => {
      const was = before.get(k);
      const now = next.fields.find((f) => f.key === k);
      return was !== undefined && now?.value === was.value && now.label === was.label;
    }),
  );
  return {
    ...(errors.title !== undefined && prev.title === next.title ? { title: errors.title } : {}),
    ...(errors.tags !== undefined && prev.tags === next.tags ? { tags: errors.tags } : {}),
    fields,
  };
}

/** A field the user adds, of a v1 field type, with no role. */
export function addField(draft: Draft, type: FieldType): Draft {
  return { ...draft, fields: [...draft.fields, { key: key(), type, label: '', value: '' }] };
}

/** A picked file as a new attachment field, with no role and no label (attachments.md §7). */
export function addAttachment(draft: Draft, file: File): Draft {
  return {
    ...draft,
    fields: [...draft.fields, { key: key(), type: 'attachment', label: '', value: '', file }],
  };
}

export interface SealedDraft {
  /** `draft` with each picked file's field holding its sealed value. */
  readonly draft: Draft;
  /** The blobs the session writes with the item. */
  readonly blobs: readonly StoredBlob[];
  /** The content keys in `draft`, which the caller wipes once the write settles. */
  readonly keys: readonly Uint8Array[];
}

/**
 * Reads and seals each picked file of `draft`, when the item is saved (attachments.md §7, D278). The
 * file's bytes are wiped once sealed. A file that can no longer be read, or is now empty or above
 * 10 MiB, is refused, and the keys sealed before it are wiped.
 */
export async function sealFiles(draft: Draft): Promise<SealedDraft> {
  if (!draft.fields.some((f) => f.file)) return { draft, blobs: [], keys: [] };
  const blobs: StoredBlob[] = [];
  const keys: Uint8Array[] = [];
  const fields: DraftField[] = [];
  try {
    for (const f of draft.fields) {
      if (!f.file) {
        fields.push(f);
        continue;
      }
      const bytes = new Uint8Array(await f.file.arrayBuffer());
      const sealed = sealAttachment({ name: f.file.name, type: f.file.type, bytes });
      blobs.push(sealed.blob);
      keys.push(sealed.value.key);
      fields.push({ ...f, attachment: sealed.value });
    }
  } catch (error) {
    for (const k of keys) k.fill(0);
    throw error;
  }
  return { draft: { ...draft, fields }, blobs, keys };
}

const TRIMMED: ReadonlySet<FieldType> = new Set([
  'text',
  'url',
  'email',
  'phone',
  'date',
  'number',
]);

type Checked = { readonly value: Field['value'] } | { readonly error: FieldError } | null;

/** An `otpauth://` URI or a bare secret, parsed into the stored map (record-content.md §4). */
function parseTotp(typed: string): Checked {
  try {
    return { value: /^otpauth:/i.test(typed) ? parseOtpauthUri(typed) : parseTotpSecret(typed) };
  } catch (e) {
    if (e instanceof TotpRejectedError) return { error: 'totp' };
    throw e;
  }
}

/** The stored value of `f`, `null` when empty (never written), or why it is refused. */
function check(f: DraftField, monthOnly: boolean): Checked {
  if (f.type === 'attachment') return f.attachment ? { value: f.attachment } : null;
  if (f.type === 'passkey') return f.passkey ? { value: f.passkey } : null;
  if (f.type === 'totp') {
    const typed = trim(f.value);
    if (typed !== '') return parseTotp(typed);
    return f.totp ? { value: f.totp } : null;
  }
  if (f.type === 'seed-phrase') {
    const v = normalizeSeedPhrase(f.value);
    if (v === '') return null;
    return isValidSeedPhrase(v) ? { value: v } : { error: 'seed-phrase' };
  }
  const v = TRIMMED.has(f.type) ? trim(f.value) : f.value;
  if (v === '') return null;
  switch (f.type) {
    case 'long-text':
    case 'secret':
      return { value: v };
    case 'date':
      if (monthOnly) {
        return /^[0-9]{4}-[0-9]{2}$/.test(v) && isValidDate(v, true)
          ? { value: v }
          : { error: 'month' };
      }
      return isValidDate(v, false) ? { value: v } : { error: 'date' };
    case 'number':
      return /^-?[0-9]+(\.[0-9]+)?$/.test(v) ? { value: v } : { error: 'number' };
    default:
      return /[\n\r]/.test(v) ? { error: 'single-line' } : { value: v };
  }
}

/** The content the session writes, or the rules the draft breaks. */
export function inputOf(draft: Draft): DraftResult {
  const t = template(draft.templateId);
  const fieldErrors = new Map<number, FieldError>();
  const fields: Field[] = [];
  for (const f of draft.fields) {
    const label = trim(f.label);
    const monthOnly = (f.role && t ? roleOf(t, f.role)?.monthPrecision : undefined) === true;
    const checked = check(f, monthOnly);
    if (checked === null) continue;
    if ('error' in checked) {
      fieldErrors.set(f.key, checked.error);
      continue;
    }
    // An attachment without a label is shown by its name (D278).
    if (f.role === undefined && label === '' && f.type !== 'attachment') {
      fieldErrors.set(f.key, 'label-required');
      continue;
    }
    if (codePointLength(label) > LABEL_MAX) {
      fieldErrors.set(f.key, 'label-too-long');
      continue;
    }
    fields.push({
      type: f.type,
      value: checked.value,
      ...named(f.role, label),
      ...(f.type === 'url' && f.matchDomain === true ? { match: 'domain' as const } : {}),
    });
  }

  const title = trim(draft.title);
  const titleError =
    title === '' ? 'required' : codePointLength(title) > TITLE_MAX ? 'too-long' : undefined;
  const tags = normalizeTags([...draft.tags.split(','), ...(draft.favorite ? [FAVORITE_TAG] : [])]);
  const tagsError =
    tags.length > TAGS_MAX
      ? draft.favorite
        ? 'too-many-favorite'
        : 'too-many'
      : tags.some((tag) => codePointLength(tag) > TAG_MAX)
        ? 'too-long'
        : undefined;

  if (titleError || tagsError || fieldErrors.size > 0) {
    return {
      ok: false,
      errors: {
        ...(titleError ? { title: titleError } : {}),
        ...(tagsError ? { tags: tagsError } : {}),
        fields: fieldErrors,
      },
    };
  }
  const notes = trim(draft.notes) === '' ? undefined : draft.notes;
  return {
    ok: true,
    input: {
      templateId: draft.templateId,
      templateVersion: draft.templateVersion,
      title,
      fields,
      tags,
      ...(notes !== undefined ? { notes } : {}),
      ...(draft.folderId ? { folderId: draft.folderId } : {}),
    },
  };
}

function named(role: string | undefined, label: string) {
  return { ...(role !== undefined ? { role } : {}), ...(label !== '' ? { label } : {}) };
}
