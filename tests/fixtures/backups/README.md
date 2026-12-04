# Frozen backups

Each `<build>.bvault` here was exported by the app of that published build, never by the current
code, and is never regenerated (`backup-format.md` §9, D310). Beside it, `<build>.json` holds its
Recovery Phrase, its export password and the summary of the vault it restores to: each item's
template, fields, history, and the values of its fields and of each version, with an attachment
opened and given by its SHA-256 and a passkey by its public parts and the SHA-256 of its private
key (D335). `tests/frozen-backups.test.ts` pins the list of files and the SHA-256 of each
`.bvault`, restores every file with the phrase and with the password, and compares the result with
the summary.

To add one, at a release that changes the format or the content of a record:

1. In the published app, create a vault with fictitious data only: every template, a nested
   folder, an item in the trash, an item with history, a tombstone, an ES256 and an EdDSA passkey
   (through the extension), and an attachment of more than 64 KiB.
2. Export it with an export password, and save it here as `<build>.bvault`.
3. Add `<build>` and the file's SHA-256 to `FROZEN` in `tests/frozen-backups.test.ts`.
4. Write `<build>.json` with `build`, `phrase` and `exportPassword`, and run
   `pnpm --filter @blindvault/tests exec vitest run frozen-backups`: the failure prints the summary
   the file restores to. Check every value against what you entered, then add it as `summary`.

A `.bvault` never changes once committed. Its manifest only gains fields: a key added to the
summary, as D335 added `values` and `history`, is checked against what the file's generator
entered, and no key already there changes.

## v1.0.0-rc.4

Made by `v1.0.0-rc.4.playwright.js`, which drives the published Chrome package of the release, its
hashes checked against `asset-manifest-chrome.txt`, and is kept as the record of the file and the
starting point of the next one. Two departures from a session by hand, accepted:

- the package ran from a copy whose `manifest.json` grants `host_permissions` `<all_urls>`, as the
  extension's end-to-end tests do, since Playwright cannot click the browser's permission prompt;
  the app's code is the published one;
- rc.4 has no "delete permanently" and purges a trashed item 30 days later: the vault was created
  with the browser clock 31 days back, the tombstone's item trashed, and the clock set back to the
  real time before a lock and an unlock, whose purge is the app's own. The vault, its phrase and
  its device are dated 31 days before the export.

## v1.0.0-rc.12

The first build of D337: a `.bvault` of format version 3 whose recovery keyslot is X-Wing. Made by
`v1.0.0-rc.12.playwright.js`, which is rc.4's script with the selectors of the redesigned app, and
drives the published Chrome package of the release, its hashes checked against
`asset-manifest-chrome.txt` and its build provenance attestation verified. The same vault content
and the same two departures as rc.4: rc.12 still has no "delete permanently", so the clock trick
stays, and the vault, its phrase and its device are dated 31 days before the export.

## v1.0.0

The first build that is not a pre-release (D342), and the oldest D310 commits to support. Made by
`v1.0.0.playwright.js`, rc.12's script with only its names and the seed of the attachment's bytes
changed, driving the published Chrome package of the release, its build provenance attestation
verified and every file checked against `asset-manifest-chrome.txt`. The same vault content and the
same two departures as rc.4: v1.0.0 still has no "delete permanently", so the clock trick stays,
and the vault, its phrase and its device are dated 31 days before the export. Its summary differs
from rc.12's only in the attachment's SHA-256 and the two passkeys, each checked against what the
script wrote: the attachment's bytes, and the credential IDs the site received.
