# Proton Pass real export

The real-export fixture of D321 for Proton Pass passkeys (D324). The file was written by Proton
Pass's own client code and is never edited, reformatted or regenerated: a new export is a new file.

- `proton-pass-web-1.44.0.zip`: the web app (`pass.proton.me`, Proton Pass v1.44.0), Settings →
  Export → ZIP (unencrypted). It holds only `Proton Pass/data.json`.

## How it was made

A Proton Free test account on `pass.proton.me`. Proton Free has no file attachments (a Pass Plus
feature), so this export holds no attachment; D327 lets Proton's public export code stand in for
one, and the derived file below follows it.

1. The passkeys: the Proton Pass extension 1.45.0 (CRX of the Chrome Web Store) in a headed Chrome
   for Testing of Playwright, logged in to the account, registered two users on webauthn.io and
   saved each with "Save passkey": `bv-fixture-pp-k7q2m9` with the site's default algorithms
   (Ed25519 first), then `bv-fixture-pp-es256` with only ES256 under Advanced Settings, as a new
   login.
2. The export: the web app, through Playwright; the account password was typed by its owner.

Everything in it is fictitious except the test account's Proton `userId`, kept since the file is
not edited. The passkeys' private keys sign only for those throwaway accounts on the webauthn.io
demo.

## What it holds

| Item | Type | Passkey | Attachments |
| --- | --- | --- | --- |
| `webauthn.io` | Login | `bv-fixture-pp-k7q2m9`, EdDSA (OKP Ed25519), `cnt` nil | none (`files: []`) |
| `webauthn.io` | Login | `bv-fixture-pp-es256`, ES256 (EC2 P-256), `cnt` nil | none (`files: []`) |

Each passkey's JSON gives `credentialId` and `userHandle` in padded standard base64, `keyId` in
base64url, `createTime` in seconds, and no counter. Its `content` is MessagePack: an outer map
`{c, v: 1}` whose `c` is an array of uint8 holding the inner MessagePack map (`key`, `cid`, `rid`,
`uhd`, `cnt`, `ext`, `udn`, `un`); `key` is a COSE key written with `{t, c}` tags, as D324
describes.

## Derived: `proton-pass-web-1.44.0-derived-attachment.zip`

**Not a real export.** It is the file above with one attachment added as Proton's export code
writes one (ProtonMail/WebClients, `packages/pass/lib/export/archive.ts`, D327), so the end-to-end
test can import a Proton Pass attachment until a Pass Plus export is had. It was made with
Python's `zipfile`, stored entries as Proton's `client-zip` writes them, every date
2026-12-01 00:00:00:

- `Proton Pass/data.json`: the real one, read and written back as compact JSON (byte for byte the
  same before the change), with the first item's `files` set to
  `["bv-fixture-pp-attach.1c40ad017a1e32ce.txt", "bv-fixture-pp-gone.1c40ad017a1e32ce.pdf"]`;
- `Proton Pass/files/bv-fixture-pp-attach.1c40ad017a1e32ce.txt`: `BlindVault Proton Pass derived
  fixture: an attachment added as Proton's export code writes one (D327).` and a line feed.

The `.pdf` is listed and not in the zip, as a file the export did not carry.

SHA-256 `2a2841913960b435241074a47438a8113b22502be9a8c5a653e7994c78eb81a9`.
