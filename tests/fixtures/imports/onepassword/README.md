# 1Password real export

The real-export fixture of D321 for 1Password (D325). The file was written by 1Password's own
client code; only the account's name and email were anonymised, as listed below. A new export is a
new file.

- `1password-mac-8.12.48.1pux`: the 1Password 8.12.48 app for macOS, File → Export → the account →
  1PUX.

## How it was made

A 1Password trial account (individual) on `my.1password.com`.

1. The Document and the Login with two attachments: the web app (`my.1password.com`), through
   Playwright, in a Chrome for Testing logged in to the account.
2. The passkey: the 1Password extension 8.12.48 (CRX of the Chrome Web Store) in that browser
   registered `bv-fixture-1p-pk` on webauthn.io and saved it with "Save passkey".
3. The two items 1Password makes for a new account, which hold the owner's name and email, were
   deleted before the export; deleted items are not exported.
4. The export: the desktop app; the account password was typed by its owner.

**Anonymised.** In `export.data`, `accounts[0].attrs` only: `accountName` and `name` became
`BlindVault Fixture` and `email` became `fixture@example.com`, the rest of the file byte for byte
as exported. The zip was written again with its entries in the same order, names, dates and
compression. The account's `uuid`, kept, is also in the file's name as 1Password gave it.

Everything else in it is fictitious.

## What it holds

| Item | Category | Files (`files/` in the zip) |
| --- | --- | --- |
| `bv-fixture-1p-doc` | Document (`006`) | `pqkkhrf5e2sjimiiexpkcoksfm__bv-fixture-1p-doc.txt`, cited by `details.documentAttributes` |
| `bv-fixture-1p-login` | Login (`001`) | `3rkfghhfygiprc3cda6yjym65u__bv-fixture-1p-attach.txt` and `tkxblbznnljzvn2kjuvhelllkq__relatório final.txt`, each cited by a section field's `value.file` |
| `webauthn.io` | Login (`001`) | none |

Each file is `files/<documentId>__<fileName>`, two underscores, its name as the item gives it
(spaces and accents kept, the zip's UTF-8 flag set). `webauthn.io` holds the passkey in 1Password
but the export carries only its username, `bv-fixture-1p-pk`: no key, credential ID or any other
trace of it.
