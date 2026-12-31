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
- Save the login you typed on a page with "Save this login" in the popup, or let BlindVault offer it after you sign in or change a password. The offer is off until you turn it on in Settings › Save logins, and nothing is saved until you confirm.
- Copy a user name, a password or a 2-step code; BlindVault tries to clear the clipboard after the time you set.
- Sign in with passkeys stored in your vault, each request confirmed in its own window. Off until you turn it on in Settings › Passkeys.
- Pair with the BlindVault web app or the Android app by six digits, and sync on demand.
- Locks on its own: after inactivity, when the browser loses focus and, in Chrome, when your computer locks.

Hybrid post-quantum cryptography (X25519 + ML-KEM-768) protects every key exchange between your devices and the part of a backup your Recovery Phrase opens. It does not cover the browser's DTLS layer under that exchange, the offer that starts a sync (network details only, protected by X25519 and a key of the vault), a vault paired before v1.0.0-rc.12 until it is re-founded, the passkeys stored for sites (their algorithms are the sites'), the signatures of the stores, or the backups of a Recovery Phrase created before this protection, until you regenerate it.

Your data stays yours: nothing is collected, nothing is sent to the developer, and the code is open source with reproducible builds you can check against the installed package.
```

## 2. Single purpose (Chrome Web Store)

```text
BlindVault is a password manager: it keeps the user's logins, passkeys, payment cards and identities in an encrypted local vault and fills them into web pages on the user's request, and saves the logins the user types there once the user confirms.
```

## 3. Permissions

Each justification as the Chrome Web Store's Privacy tab asks for it. AMO shows the same
permissions from the manifest; the reviewer notes (§6) carry these texts.

| Permission | Justification |
| --- | --- |
| `activeTab` | Filling: on the user's click on the toolbar button or the keyboard shortcut, the extension reads the current tab's address to list the matching logins, and which fields the page declares, to offer payment cards or identities where it asks for them. It writes the item the user chose into the page: a login with its one-time code, a card after a second confirmation that names the site, or an identity. Saving: when the user clicks "Save this login" in the popup, it reads the user name and the password typed in the page, and saves them once the user confirms. No access to a tab without that gesture. |
| `scripting` | Filling: injects the functions that find the current tab's fields and write the chosen login, card or identity into them, and the one that reads the login the user asked to save, under `activeTab`. Passkeys and the offer to save logins: registers the content scripts of each, only once the user turned it on. For that offer, it also checks whether the password field left the page, a sign that the site took the login. |
| `idle` | Locks the vault at once when the computer locks (Chrome; Firefox's `idle` never reports it). |
| `clipboardWrite` | Clears a copied password or code from the clipboard after the time the user sets, when no page of the extension has the focus. |
| `offscreen` (Chrome) | Clears the clipboard: Chrome lets a service worker write to it only through an offscreen document with the reason `CLIPBOARD`. |
| `unlimitedStorage` (Chrome) | Keeps the encrypted vault from being evicted: Chrome refuses `navigator.storage.persist()` to an extension. |
| Optional host permission `<all_urls>` | Asked only when the user turns on stored passkeys (Settings › Passkeys) or the offer to save logins (Settings › Save logins), and removed when both are off. Passkeys: a site may ask for a passkey from any page and any frame, so the passkey content scripts must run in all of them at `document_start`, before the site calls `navigator.credentials`. Saving: a user may sign in on any site, so the save scripts must be there when the form is sent. They read the user name and the password only then, with the vault unlocked, never while the user types, and nothing is saved until the user confirms. |

**Remote code (Chrome Web Store):** No. Every script is in the package; the extension pages' CSP is
`script-src 'self' 'wasm-unsafe-eval'` (WebAssembly for libsodium, shipped in the package).

## 4. Data use

**Chrome Web Store, "What user data do you plan to collect":** three categories are checked, since
the store asks for what an extension handles "even when data is processed or stored locally"
([User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), D376):

| Category | Why |
| --- | --- |
| Authentication information | the logins, one-time codes and passkeys the vault keeps and fills, and the user name and password read in a page to save them (`extension.md` §6.5) |
| Financial and payment information | the payment cards the vault keeps and fills |
| Personally identifiable information | the identities the vault keeps and fills |

None of it reaches the developer or a third party: it stays encrypted on the user's devices. The
current tab's address is read to match logins and no history of it is kept, so web history stays
unchecked.

The three certifications, all checked:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**AMO:** the Firefox manifest declares `data_collection_permissions.required: ["none"]`: a login read
in a page stays in the extension, and nothing is sent to the developer or a third party.

## 5. Distribution

| Field | Value |
| --- | --- |
| Visibility | Public |
| Regions (Chrome Web Store) | All |
| Trader status (Chrome Web Store) | Declared by the publisher in the dashboard |
| Verified CRX uploads (Chrome Web Store) | On after the first upload (D330, §8) |

## 6. Notes to reviewers

```text
BlindVault is an open-source, local-first password manager: https://github.com/allisson/blindvault. It has no server. Network use: WebRTC between the user's own devices for pairing and sync, with STUN servers the user can edit; and wss: connections to the Nostr or MQTT relays the user enters in Settings › Relay, only with automatic sync on (off by default; a topic and end-to-end encrypted payloads) or on Test relays (random bytes to a random topic). There is no default relay.

- The build is reproducible from the tagged source; asset-manifest.txt lists every file's SHA-256.
- <all_urls> is optional, requested only on the click that turns on stored passkeys (Settings › Passkeys) or the offer to save logins (Settings › Save logins), both off by default, and removed when both are off.
- Passkeys on: two content scripts at document_start in all frames. passkey-main.js runs in the MAIN world to replace navigator.credentials.create and get, and hands every call it does not serve back to the originals. passkey-isolated.js relays the request to the service worker, which takes the origin only from the message sender. Nothing happens without the user's choice in a confirmation window.
- Offer to save logins on: save.js and save-read.js run in the isolated world in all frames. They read one user name and password only when the user sends the form, with the vault unlocked, in a frame of the top page's origin; never while typing. The login stays in memory, 5 minutes at most, until the user confirms it in the popup. "Save this login" in the popup does the same on a click, under activeTab.
- Filling uses activeTab and scripting on the user's gesture (toolbar button or Ctrl+Shift+L), never submits a form, and never fills a frame of another origin. The shortcut fills only a login and its code.
- Cards and identities are filled only from the popup, into fields whose autocomplete attribute names the value. A card needs a second step showing the site and its last four digits; its PIN is never filled.
- To try it: open the extension's page from the toolbar, choose "Create a new vault", set a password, add a Login item for a site, open that site and click the toolbar button. To save one, type a login on a site and choose "Save this login" in the popup.
```

AMO adds, in the same field, the build of §7. The field takes 3,000 characters, both texts together.

**Test instructions (Chrome Web Store),** the tab's "Additional instructions", 500 characters at
most, with no user name or password:

```text
No account needed. Open the extension's page from the toolbar, choose "Create a new vault", set a password, add a Login item for a site, open that site and click the toolbar button. To save one, type a login on a site and choose "Save this login" in the popup. <all_urls> is optional, asked only when stored passkeys or the offer to save logins is turned on in Settings. Full notes: https://github.com/allisson/blindvault/blob/main/docs/store-listing.md#6-notes-to-reviewers
```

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

The package is apps/extension/dist/blindvault-firefox-<version>.zip. It equals the uploaded package byte for byte (docs/build.md); `shasum -a 256 -c asset-manifest.txt` in the unpacked directory checks every file.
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
