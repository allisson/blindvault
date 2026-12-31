# BlindVault — Record Content v1

> Normative for the content of every record and of Local Config; `overview.md` prevails on design.
> Implements overview §6 and D165, and completes `crypto-spec.md` §9.3 and §12, which fix the
> envelope, padding, caps and encryption around this content. Record format version 1: changing
> anything here is a record format change (D32), except a new field type, which an older app reads
> as content from a newer version (section 2) under the same version, as `attachment` (D278) and
> `passkey` (D288) do.

## 1. Conventions

- Content is a deterministic CBOR map with text keys, encoded and strictly decoded as in
  `crypto-spec.md` §14. Every map below lists its keys; "optional" means the key is absent when it
  has no value, never present with an empty value.
- **Text** is a CBOR text string. Its length is counted in Unicode code points. **Single-line**
  text holds no U+000A or U+000D. **Trimmed** text has no character with the Unicode `White_Space`
  property at either end. Text is stored as typed unless a rule here normalizes it.
- **ID** is a 16-byte byte string. **Timestamp** is a uint holding Unix time in milliseconds.
- A required key that is absent fails the validation of that key.
- **Ascending**, for an array of IDs or of pairs keyed by an ID, means strictly ascending bytewise,
  so the array holds no duplicates.
- Validation runs on every write, which is refused when it fails, and on every decode.

## 2. Unknown and invalid content (D52, D59, D98, D165)

What a decoder does with content it does not fully recognize depends on the record type:

| Record | Unknown key, type or role | Known key with an invalid value |
| --- | --- | --- |
| Item, Item Version | read-only (D52) | read-only (D52) |
| Folder, Device | kept unchanged on every write, never blocks (D59) | verification failure |
| Recovery Envelope metadata | read-only for regeneration (D98) | verification failure (`crypto-spec.md` §9.5 step 8) |
| Local Config, encrypted part | unlock refused as corrupt | unlock refused as corrupt |

An Item or Item Version holds **content from a newer app version** when any of these is true:

1. its item map has a key not listed in section 3;
2. a field has a `type` not listed in section 4;
3. a field map, or a TOTP, attachment or passkey value map, has a key not listed for it;
4. a field has a `role` that the item's `templateId` and `templateVersion` do not define;
5. `templateId` is unknown, or `templateVersion` is greater than the one the app knows;
6. a value fails the validation of its known key or type.

Rule 6 makes a malformed item read-only rather than corrected: an app version that relaxes a rule
on a known value MUST use a new key or a new field type instead, so older apps see it as unknown.

A verification failure is handled like those of `crypto-spec.md` §9.5: the record is rejected on
receipt. A held record that fails it is shown as corrupt and is not written.

## 3. Item

| Key | Type | Rule |
| --- | --- | --- |
| `templateId` | text | a factory template ID (section 5) |
| `templateVersion` | uint | ≥ 1 |
| `title` | text | single-line, trimmed, 1 to 512 code points |
| `fields` | array of field maps | in display order; may be empty |
| `tags` | array of text | rules below; may be empty |
| `notes` | text, optional | long text, at least 1 code point |
| `folderId` | ID, optional | absent = vault root (D14) |
| `trashOperationId` | ID, optional | present exactly while the Item record is trashed (D14, D143) |

- `trashOperationId` is present in an Item record if and only if its header has `deleted = true`.
  In an Item Version it marks a version of a trashed state (`crypto-spec.md` §9.4), and restoring
  such a version drops it (D143).
- **Tags.** Each tag is single-line, trimmed, NFC-normalized and 1 to 64 code points. An item holds
  at most 32. Two tags are duplicates when their `String.prototype.toLowerCase()` forms, without a
  locale, are equal; an item holds no duplicates. Tags are stored in ascending order of their UTF-8
  bytes, so reordering tags changes nothing. Display order is the UI's choice.
- **Favorite (D361).** The tag `★` (U+2605) is reserved: an item that holds it is a favorite. It is an
  ordinary tag to the format: it counts among the 32, syncs, goes into backups and versions, and an
  app that predates it shows it as a tag. The UI shows a star instead, leaves it out of the tags it
  lists, edits, removes in bulk and searches, and keeps it when the other tags are edited. Restoring
  a version restores its mark, and a duplicate keeps it.
- **Saving without a change.** A write whose content encodes to the same bytes as the current
  content is not made: no HLC is issued and no Item Version is stored (D6, D165).
- **Duplicate (D135, D165).** The copy's title is the original's with the localized suffix
  " (copy)" ("(cópia)" in pt-BR); `trashOperationId` is never copied. If the suffix takes the
  title past 512 code points or the content past the item cap, Duplicate is refused with a message.

## 4. Fields (D100, D165)

| Key | Type | Rule |
| --- | --- | --- |
| `type` | text | a field type below |
| `value` | per type | below |
| `role` | text, optional | a field role of the item's template (section 5) |
| `label` | text, optional | single-line, trimmed, 1 to 128 code points |
| `match` | text, optional | only on a `url` field: `domain`, the field matching the page's whole registrable domain when filling (D283); absent, it matches the exact origin |

- A field with a `role` has that role's field type, and an item holds each role at most once.
- A field without a `role`, one the user added, MUST have a `label`, except an `attachment` field,
  whose `label` is optional: the viewer shows its `name` without one (D278), and a `passkey` field,
  whose `label` is optional: the viewer shows its `rpId` and user name (D288).
- A field with a `role` and no `label` is shown with the role's localized name, so a template
  field reads in the viewer's language. A `label` is always the user's own text.
- An empty value is never stored: a field the user leaves empty, or clears, is not written.

| Field type | `value` | Validation |
| --- | --- | --- |
| `text` | text | single-line |
| `long-text` | text | — |
| `secret` | text | may be multi-line (private keys) |
| `url` | text | single-line; any scheme is stored, only `http` and `https` are opened (D83) |
| `email` | text | single-line |
| `phone` | text | single-line |
| `date` | text | `YYYY-MM-DD`, a valid proleptic Gregorian date, or `YYYY-MM` (month precision); year 0001 to 9999 |
| `number` | text | a decimal numeral: `-?[0-9]+(\.[0-9]+)?`, leading zeros kept |
| `totp` | map | below |
| `seed-phrase` | text | below |
| `attachment` | map | below; never has a `role` (D278) |
| `passkey` | map | below; never has a `role` (D288) |

Every text value is at least 1 code point. `email` and `phone` are not checked further, since
real values vary too much to reject any.

**TOTP value (D127).**

| Key | Type | Rule |
| --- | --- | --- |
| `secret` | text | base32 alphabet `A–Z2–7`, uppercase, no padding, at least 1 character |
| `algorithm` | text | `SHA1`, `SHA256` or `SHA512` |
| `digits` | uint | 6 to 8 |
| `period` | uint | 15 to 300 (seconds) |
| `issuer` | text, optional | single-line |
| `accountName` | text, optional | single-line |

An `otpauth://` URI or a bare secret is parsed into this map at input, with the defaults SHA1, 6
digits and 30 seconds written explicitly; the URI itself is not stored. Input spaces and lowercase
in the secret are normalized away before validation.

**Seed phrase value.** Words of the BIP39 English list, lowercase, NFKD-normalized, separated by
exactly one U+0020, with 12, 15, 18, 21 or 24 words. A word outside the list is refused at input.
An invalid BIP39 checksum is **not** a validation failure: the value is stored and the UI shows
that the checksum does not match, since the user's own copy, typo included, is the best one there
is. A seed phrase is unrelated to the Recovery Phrase.

**Attachment value (D273, D278).** The file's metadata and its blob's identity and key; the blob
is in `attachments.md`.

| Key | Type | Rule |
| --- | --- | --- |
| `name` | text | single-line, 1 to 255 code points; not trimmed, the file's own name |
| `size` | uint | 1 to 10,485,760: the file's length in bytes |
| `mediaType` | text | 1 to 255 characters, each U+0021 to U+007E |
| `blobId` | bytes, 32 | BLAKE2b-256 of the blob as stored |
| `key` | bytes, 32 | the blob's `secretstream` key |

The map holds exactly these keys. `name` and `mediaType` are set when the file is added
(`attachments.md` §3) and never edited; replacing the file adds a new attachment.

**Passkey value (D268, D288).** A WebAuthn credential for a site (`extension.md` §7).

| Key | Type | Rule |
| --- | --- | --- |
| `privateKey` | bytes | PKCS#8 in one of the two layouts below |
| `credentialId` | bytes | 1 to 1,023 bytes |
| `rpId` | text | single-line, 1 to 253 code points |
| `userHandle` | bytes | 1 to 64 bytes |
| `userName` | text, optional | single-line, 1 to 255 code points |
| `createdAt` | timestamp | |

The map holds exactly these keys. The layout of `privateKey` gives the algorithm:

- **ES256** (P-256), 138 bytes:
  `308187020100301306072a8648ce3d020106082a8648ce3d030107046d306b0201010420`, the private scalar `d` (32 bytes, big-endian, 1 to n − 1 where n is the order of P-256),
  `a144034200` `04`, then the public point's `x` and `y` (32 bytes each). The point is not checked
  here: a key that does not sign fails when used.
- **EdDSA** (Ed25519, RFC 8410), 48 bytes: `302e020100300506032b657004220420`, then the 32-byte seed.

A new passkey takes 16 random bytes as `credentialId`; the range admits the credentials of a later
import (D268). The app writes `userName` from the site's `user.name` with each line break replaced
by a space and cut to 255 code points, and leaves it out when that is empty.

**Imported passkey (D321).** A passkey from another manager's export takes the same map:

- `privateKey`: `packages/crypto` writes the layout from the source's key, never its bytes as
  they came. A PKCS#8 P-256 key (Bitwarden's `keyValue`, base64url) is imported through WebCrypto
  as extractable for this step only and exported as JWK; its `d`, `x` and `y` go in the ES256
  layout. The source must be that 138-byte layout, its point included, and the layout written
  from `d`, `x` and `y` must sign a random challenge that the SPKI of `(x, y)` verifies (D323).
  A COSE key (Proton Pass's `content`, D324): EC2 P-256's `d`, `x` and `y` are written in the
  ES256 layout and rewritten as above; OKP Ed25519's seed goes in the EdDSA layout only once the
  public key derived from it equals the source's `x`. Every intermediate is wiped
  (CRYPTO-INV-030).
- `credentialId`: Bitwarden's GUID as its 16 bytes, or the bytes after its `b64.` prefix; Proton
  Pass's `credentialId` in standard base64, equal to its `content`'s `cid` (D324).
- `rpId`, `userHandle` and `userName` from the source, under the rules above; `createdAt` from its
  creation date (Proton Pass's `createTime`, in seconds).
- `rpName`, the display name, `discoverable` and the counter are not kept.

A passkey is not imported, and is named in its item's notes (`[Passkeys not imported: <rpId>
(<user name>)]`), when its counter is not 0, its user handle is missing, or its key or any value
fails the rules above.

## 5. Factory templates (D20, D165)

Templates are definitions in code. A template sets the fields a new item starts with; the item can
then hold fields beyond them, each of a v1 field type (D124), attachments and passkeys included: no
template defines an `attachment` (D278) or `passkey` (D288) role. Every template is at
`templateVersion` 1.

| `templateId` | Field roles (field type) |
| --- | --- |
| `login` | `username` (text), `password` (secret), `url` (url) |
| `secure-note` | none: the content is `notes` |
| `card` | `cardholder` (text), `number` (secret), `expiry` (date, month precision), `cvv` (secret), `pin` (secret) |
| `identity` | `firstName` (text), `lastName` (text), `birthDate` (date), `email` (email), `phone` (phone), `address` (long-text) |
| `developer-credential` | `provider` (text), `baseUrl` (url), `keyId` (text), `secret` (secret, multi-line) |
| `crypto-wallet` | `walletName` (text), `network` (text), `seedPhrase` (seed-phrase), `passphrase` (secret), `derivationPath` (text), `address` (text) |
| `document` | `documentType` (text), `number` (text), `fullName` (text), `issuer` (text), `issueDate` (date), `expiryDate` (date) |

A role marked "month precision" accepts only `YYYY-MM`.

**Template versioning.**

- `templateVersion` increases when a template adds or removes a role or changes a role's field
  type. Existing items are never migrated; only new items take the new version.
- A role never changes meaning within a `templateId`: a different meaning takes a new role.
- An item's template cannot be changed in v1.

## 6. Folder (D14, D59)

| Key | Type | Rule |
| --- | --- | --- |
| `name` | text | single-line, trimmed, 1 to 256 code points |
| `parentId` | ID, optional | absent = vault root |
| `trashOperationId` | ID, optional | present exactly while the Folder record is trashed |

Siblings may share a name. They sort by name in the UI's collation, then by `folderId` bytewise, so
every device shows the same order.

## 7. Device (D26, D30, D59)

| Key | Type | Rule |
| --- | --- | --- |
| `publicKey` | bytes, 32 | X25519 static public key, immutable; `recordId` = `deviceId` of it |
| `displayName` | text | single-line, trimmed, 1 to 64 code points |
| `retired` | bool | once true, never false (D31) |
| `registeredAt` | timestamp | |

The default `displayName` is built from the user agent ("Chrome on macOS") and can be edited.

## 8. Item Version and Recovery Envelope

Their content is fixed in `crypto-spec.md`: an Item Version is `{"item": <item map of section 3>,
"itemId": ID}` (§9.4), and the Recovery Envelope metadata is in §11.

## 9. Local Config (D58, D121, D164)

Local Config is one value in its own object store, a deterministic CBOR map. Its cleartext part is
exactly the keys below, which CRYPTO-INV-019 allows:

| Key | Type | Rule |
| --- | --- | --- |
| `localConfigFormatVersion` | uint | 1, 2 or 3; written as 2 from the release with automatic sync, which allows `relay` (`sync-protocol.md` §4.6, D351), and as 3 from the release that saves logins, which allows `saveRefused` too (D372); an unknown value refuses unlock and tells the user to update the app (D164) |
| `vaultId` | ID | |
| `localConfigId` | ID | new with each Local Config |
| `kek` | map | `salt` (bytes 16), `opslimit` (uint), `memlimit` (uint), `mkWrap` (`{n, c}`, `crypto-spec.md` §12) |
| `prf` | map, optional | `credentialId` (bytes, at least 1), `prfInput` (bytes 32), `mkWrap` (`{n, c}`) |
| `keystore` | map, optional | `iv` (bytes 12), `sealed` (bytes 48), `mkWrap` (`{n, c}`): the Keystore KEK state, written only by the Android app (`android.md` §5, D290) |
| `replacesVaultId` | ID, optional | the vault this database replaces, until its database is deleted (D96) |
| `encrypted` | map | `{n, c}`: the encrypted part, sealed as in `crypto-spec.md` §12 |

Every `{n, c}` map is exactly those two keys: `n` 24 bytes, and `c` 48 bytes in an `mkWrap` (a
sealed 32-byte key) or at least 16 bytes in `encrypted`. The `kek`, `prf` and `keystore` maps hold
exactly the keys listed; `opslimit` and `memlimit` are checked against the accepted range at unlock
(`crypto-spec.md` §6), not here.

The **encrypted part** holds the v1 keys below. Keys a later phase uses are defined now and stay
absent until written, so no phase up to v1 changed `localConfigFormatVersion`; the `relay` key of
Phase 12 came after v1 and takes version 2 (D351), and `saveRefused`, of Phase 15, version 3 (D372).

| Key | Type | Phase | Content |
| --- | --- | --- | --- |
| `deviceIdentity` | map | 1 | `publicKey` (bytes 32), `privateKey` (bytes 32): this device's X25519 identity (D67) |
| `preferences` | map | 1 | `autoLockMinutes` (1–60, default 5), `hiddenLockSeconds` (0–900, default 60), `clipboardClearSeconds` (10–120, default 30) (D151) |
| `hlc` | array | 1 | HLC state `[physicalMs, counter, deviceId]` (D62, D109) |
| `lastBackupAt` | timestamp, optional | 2 | last backup made on this device |
| `lastPhraseId` | ID, optional | 2 | `phraseId` of the last Recovery Envelope seen (D43) |
| `lastSyncByPeer` | array, optional | 5 | `[deviceId, timestamp]` pairs, ascending by `deviceId` (D34) |
| `seenDevices` | array of ID, optional | 4 | Device records seen, ascending (D47, D48) |
| `seenRetiredDevices` | array of ID, optional | 4 | Device records seen as retired, ascending |
| `rejectedPeers` | array of ID, optional | 5 | peers whose records were rejected for format or type, ascending (D68, D81, D115) |
| `relay` | map, optional | 12 | `on` and `relays`, this device's relay settings (`sync-protocol.md` §4.6, D349, D351); only from format version 2 |
| `saveRefused` | array of text, optional | 15 | origins where the extension does not offer to save a login, `https:` or `http://localhost`, as the URL parser serializes them, ascending, each once, at most 1,000; one more is refused when written (`extension.md` §6.5, D372); only in format version 3 |

`preferences` always holds its three keys, written with their defaults at creation. A preference
outside its range is refused when written and makes unlock report the Local Config as corrupt when
read (D151).

## 10. Test vectors (D170)

`tests/vectors/generate.py` also writes `packages/vault/test-vectors/content-v1.json` from a
reference validator of this document, and refuses to write a case it classifies differently.
Every case is the CBOR of one content map with its expected result:

| Section | Cases | Expected |
| --- | --- | --- |
| `items` | each template, every field type, length limits counted in code points (astral characters), and one case per violation, tagged with its section 2 rule; `attachment` with and without `label`, at `size` 1 and 10,485,760, and refused at `size` 0 and 10,485,761, with a 31-byte `blobId`, an extra key, a `role`, a line break in `name` and a `mediaType` outside U+0021 to U+007E; `url` with `match: "domain"`, and `match` refused on another type or with another value; `passkey` in both layouts, with and without `label` and `userName`, at every length limit and `d` = 1 and n − 1, and refused with a layout cut or extended by a byte, `d` = 0 or n, a compressed point marker, an Ed448 or raw key, an extra or missing key, and a `role` | `valid`, or `read-only` with `rule` |
| `itemVersions` | `{item, itemId}` of a live and a trashed state, and of a newer template | `valid` or `read-only` |
| `folders`, `devices` | valid records, unknown keys to keep (`unknownKeys`), invalid known values | `valid` or `invalid` |
| `localConfig` | cleartext part, with and without PRF state, Keystore KEK state and `replacesVaultId` | `valid`, `corrupt` or `unsupported-version` |
| `localConfigEncrypted` | encrypted part, with every later-phase key, preferences at their limits | `valid` or `corrupt` |

Item cases carry the header's `deleted` flag, which `trashOperationId` must match.
