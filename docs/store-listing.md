# BlindVault — Store listings of the extension

The texts and answers the Chrome Web Store and Firefox Add-ons (AMO) ask for, kept here so each
upload copies them unchanged and a change to them is reviewed like code (D270, D330). The
package is the release's archive, never a local build (`extension.md` §2). Only a release with no
pre-release suffix goes to a store.

## 1. Listing

| Field | Value |
| --- | --- |
| Name | BlindVault |
| Summary (the manifest's `description`, 132 characters at most) | A local-first, end-to-end encrypted personal vault. |
| Category | Chrome Web Store: Productivity › Tools. AMO: Privacy & Security |
| Language | English |
| Homepage | <https://github.com/allisson/blindvault> |
| Support | <https://github.com/allisson/blindvault/issues> |
| Privacy policy | <https://github.com/allisson/blindvault/blob/main/PRIVACY.md> |
| License (AMO) | MIT |
| Icon | `icon-128.png` of the package (`apps/web/public`, drawn by `icons.py`, D329) |
| Screenshots, 1280×800 | `docs/store/screenshot-*.png`, taken by `apps/extension/e2e/store-screenshots.spec.ts` |
| Small promo tile, 440×280 (Chrome Web Store) | `docs/store/promo-small.png`, taken by the same spec |

**Description:**

```text
BlindVault keeps your passwords, passkeys, 2-step codes, cards, identities, notes and files in a vault that is encrypted on your device and never leaves it in the clear. There is no BlindVault server and no account: your devices pair with each other and sync directly, end to end encrypted.

The extension is a device of your vault in the browser:

- Fill a login, with its current 2-step code, into the current page from the toolbar or with Ctrl+Shift+L (Command+Shift+L on macOS).
- Fill a payment card or an identity from the toolbar, into the fields the page declares for them. A card asks you to confirm the site first, and its PIN is never filled.
- It never submits the form for you, and never fills a frame of another site. Many shops take the card in a payment provider's frame: there, copy the card's fields from the popup.
- Copy a user name, a password or a 2-step code; BlindVault tries to clear the clipboard after the time you set.
- Sign in with passkeys stored in your vault, each request confirmed in its own window. Off until you turn it on in Settings › Passkeys.
- Pair with the BlindVault web app or the Android app by six digits, and sync on demand.
- Locks on its own: after inactivity, when the browser loses focus and, in Chrome, when your computer locks.

Hybrid post-quantum cryptography (X25519 + ML-KEM-768) protects every key exchange between your devices and the part of a backup your Recovery Phrase opens. It does not cover the browser's DTLS layer under that exchange, the offer that starts a sync (network details only, protected by X25519 and a key of the vault), a vault paired before v1.0.0-rc.12 until it is re-founded, the passkeys stored for sites (their algorithms are the sites'), the signatures of the stores, or the backups of a Recovery Phrase created before this protection, until you regenerate it.

Your data stays yours: nothing is collected, nothing is sent to the developer, and the code is open source with reproducible builds you can check against the installed package.
```

## 2. Single purpose (Chrome Web Store)

```text
BlindVault is a password manager: it keeps the user's logins, passkeys, payment cards and identities in an encrypted local vault and fills them into web pages on the user's request.
```

## 3. Permissions

Each justification as the Chrome Web Store's Privacy tab asks for it. AMO shows the same
permissions from the manifest; the reviewer notes (§6) carry these texts.

| Permission | Justification |
| --- | --- |
| `activeTab` | Filling: on the user's click on the toolbar button or the keyboard shortcut, the extension reads the current tab's address to list the matching logins, and which fields the page declares, to offer payment cards or identities where it asks for them. It writes the item the user chose into the page: a login with its one-time code, a card after a second confirmation that names the site, or an identity. No access to a tab without that gesture. |
| `scripting` | Filling: injects the functions that find the current tab's fields and write the chosen login, card or identity into them, under `activeTab`. Passkeys: registers the two content scripts that answer a site's passkey requests, only once the user turned stored passkeys on. |
| `idle` | Locks the vault at once when the computer locks (Chrome; Firefox's `idle` never reports it). |
| `clipboardWrite` | Clears a copied password or code from the clipboard after the time the user sets, when no page of the extension has the focus. |
| `offscreen` (Chrome) | Clears the clipboard: Chrome lets a service worker write to it only through an offscreen document with the reason `CLIPBOARD`. |
| `unlimitedStorage` (Chrome) | Keeps the encrypted vault from being evicted: Chrome refuses `navigator.storage.persist()` to an extension. |
| Optional host permission `<all_urls>` | Asked only when the user turns on stored passkeys in Settings › Passkeys, and removed when they turn them off. A site may ask for a passkey from any page and any frame, so the passkey content scripts must run in all of them at `document_start`, before the site calls `navigator.credentials`. |

**Remote code (Chrome Web Store):** No. Every script is in the package; the extension pages' CSP is
`script-src 'self' 'wasm-unsafe-eval'` (WebAssembly for libsodium, shipped in the package).

## 4. Data use

**Chrome Web Store, "What user data do you plan to collect":** none of the categories is checked.
The extension reads the current page's address and the fields it declares, writes logins, one-time
codes, payment cards and identities into it on the user's request, and keeps the vault on the device,
encrypted; none of it is collected, which the store defines as transmitted off the device.

The three certifications, all checked:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**AMO:** the Firefox manifest declares `data_collection_permissions.required: ["none"]`.

## 5. Distribution

| Field | Value |
| --- | --- |
| Visibility | Public |
| Regions (Chrome Web Store) | All |
| Trader status (Chrome Web Store) | Declared by the publisher in the dashboard |
| Verified CRX uploads (Chrome Web Store) | On after the first upload (D330, §8) |

## 6. Notes to reviewers

```text
BlindVault is an open-source, local-first password manager: https://github.com/allisson/blindvault. The extension has no server. Its network use is WebRTC between the user's own devices for pairing and sync, with STUN servers the user can edit, and WebSocket (wss:) connections to the Nostr or MQTT relays the user enters in Settings › Relay, only in two cases: when the user turns on automatic sync there (off by default), and the connections then carry only a topic and end-to-end encrypted payloads; or when the user presses Test relays there, which opens one connection to each relay typed and sends random bytes to a random topic. There is no default or official relay.

- The package is built reproducibly from the tagged source; every file and its SHA-256 are listed in asset-manifest.txt, and the release publishes the same archive.
- <all_urls> is an optional host permission, requested only when the user turns on stored passkeys in Settings › Passkeys (permissions.request on that click) and removed when they turn them off. No host permission is granted at install.
- With that permission, the extension registers two content scripts at document_start in all frames. passkey-main.js runs in the MAIN world because it must replace navigator.credentials.create and get, which only the page's own world can do; it keeps the originals and hands every call it does not serve back to them (no publicKey, conditional mediation, or a request the user cancels). passkey-isolated.js relays the request to the service worker, which takes the origin only from the message sender. Each request is shown in a confirmation window, and nothing happens without the user's choice there.
- Filling uses activeTab and scripting on the user's gesture (toolbar button or Ctrl+Shift+L), never submits a form, and never fills a frame of another origin than the top page. The shortcut fills only a login and its one-time code.
- Payment cards and identities are filled only from the popup, only into fields whose autocomplete attribute names the value (cc-number, given-name and so on). A card needs a second step that shows the site's host and the card's last four digits; its PIN is never filled.
- To try it: open the extension's page from the toolbar, choose "Create a new vault", set a password, add a Login item for a site, then open that site and click the toolbar button. For a card or an identity, add an item of that type and open any page with a checkout or sign-up form that declares those fields.
```

AMO adds, in the same field, the build of §7.

## 7. Source package (AMO)

The Firefox package holds bundled and minified code (Vite's build of `apps/web`), so AMO asks for
the source and the steps that rebuild it.

- **Source:** the archive GitHub makes of the release tag,
  `https://github.com/allisson/blindvault/archive/refs/tags/v<version>.tar.gz`, uploaded as the
  version's source.
- **Build instructions**, in the version's reviewer notes:

```text
Build of the Firefox package from the source archive of the tag. Needs Node 26.13.0 (as in .nvmrc) and pnpm 10.33.0 through corepack, on Linux or macOS.

  corepack enable pnpm
  pnpm install --frozen-lockfile
  pnpm --filter @blindvault/extension build

The package is apps/extension/dist/blindvault-firefox-<version>.zip, and apps/extension/dist/firefox/ is the same files unpacked. It equals the uploaded package byte for byte: the build is reproducible (docs/build.md), and CI builds it twice and compares. Each file's SHA-256 is in its asset-manifest.txt; `shasum -a 256 -c asset-manifest.txt` in the unpacked directory checks them.
```

## 8. Upload

1. **Package.** Download `blindvault-chrome-<version>.zip` and `blindvault-firefox-<version>.zip`
   from the release, and check them as `docs/build.md` describes.
2. **Chrome Web Store, first upload.** Upload the ZIP, fill §1 to §6, and submit. Once the item
   exists, opt in to verified CRX uploads in the Package tab with the public key pinned in
   `apps/extension/build/crx-public-key.pem`, whose private key is kept offline (D330).
3. **Chrome Web Store, later uploads.** Sign the ZIP into a CRX with
   `apps/extension/build/sign-crx.sh <tag> <key>`, which writes `blindvault-chrome-<version>.crx`
   to the current directory and removes its work directory on any exit, and upload the CRX. The
   key is handed to Chrome as a PEM file, so that file lives on encrypted media, mounted only to
   sign (D333).
4. **AMO.** Upload the ZIP as a listed version, attach the source archive of §7, and paste the
   notes of §6 and §7.
5. **After the first upload of each store.** Download the package the store serves and check it
   against `asset-manifest.txt` (`extension.md` §8.2); the result is recorded in a new decision,
   with how the check treats a `manifest.json` the store rewrote. Chrome Web Store: D343. AMO: D344.
