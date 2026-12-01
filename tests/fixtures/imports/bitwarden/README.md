# Bitwarden real export

The real-export fixture of D321 for Bitwarden (D322). Both files were written by Bitwarden's own
client code and are never edited, reformatted or regenerated: a new export is a new file.

- `vaultwarden-web-2026.10.1.json`: Tools → Export vault → `.json`.
- `vaultwarden-web-2026.10.1.zip`: the same, `.zip (with attachments)`. Its `data.json` is the
  `.json` export byte for byte.

## How they were made

A test account `fixture@example.test` on a local Vaultwarden (`vaultwarden/server` in Docker,
web vault 2026.10.1) behind Caddy with `tls internal` on `https://localhost:8443`, since
Bitwarden's clients refuse an `http` server even on `localhost`.

1. The passkey: the Bitwarden extension 2026.11.0 (`bit-dist-chrome` of the `browser-v2026.11.0`
   release of `bitwarden/clients`) in a headed Playwright Chromium, logged in to that server,
   registered `bv-fixture-bw-bsgbo4` on webauthn.io and saved it as a new login. Headless fails:
   the extension cannot open its passkey window, and a `HeadlessChrome` user agent makes it take
   the browser for Safari.
2. The other items and every attachment: the Bitwarden CLI 2026.10.1 (`bw create item`,
   `bw create attachment`).
3. Both exports: the web vault, through Playwright.

Everything in them is fictitious. The passkey's private key signs only for that throwaway account
on the webauthn.io demo.

## What they hold

| Item | Type | Passkey | Attachments, folder in the zip |
| --- | --- | --- | --- |
| `webauthn.io` | Login | ES256, counter `"0"` | `passkey-readme.txt` in `webauthn.io/` |
| `Bank: A/B` | Login | none | `statement.txt`, `scan.png` (1×1 PNG) in `Bank_ A_B/` |
| `Twin` ("first twin") | Secure Note | none | `twin.txt` in `Twin/` |
| `Twin` ("second twin") | Secure Note | none | `twin.txt` in `Twin_1/` |

The two `Twin` items cover a repeated name: under D322 neither folder imports, and both files are
counted as an ambiguous link.
