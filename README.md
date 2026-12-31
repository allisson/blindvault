<p align="center">
  <img src="apps/web/public/icon.svg" alt="" width="96" height="96">
</p>

<h1 align="center">BlindVault</h1>

<p align="center">
  A safe box for your secrets that lives on your own devices, and only you hold the key.
</p>

BlindVault is a local-first, end-to-end encrypted personal vault: passwords, 2-step codes, passkeys,
cards, notes, documents and files. There is no account and no server that stores your data. The
vault lives on your devices and in the encrypted backups you make, and your devices sync with each
other directly. It runs in the browser as an installable app, as a browser extension and as an
Android app.

**Official build: https://blindvault.allisson.dev**. To serve it yourself, see
[docs/self-hosting.md](docs/self-hosting.md).

> [!WARNING]
> BlindVault has had no independent security review. The reviews it has had were made by an AI
> model at the developer's request, and each is listed with its findings in
> [docs/review-brief.md](docs/review-brief.md). Before you use it, read [docs/limitations.md](docs/limitations.md): what it
> cannot protect, and when a vault is lost for good.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/vault-desktop-dark.png">
  <img alt="The vault on a desktop: folders, the items of the Work folder, and a login with its password masked and its current 2-step code" src="docs/screenshots/vault-desktop-light.png">
</picture>

## How it works

**No cloud holds your vault.** Most password managers keep your vault on a company's server.
BlindVault has no server for your data and no account. The network carries only the app's own files
and, when devices connect, the STUN servers you choose, or none in "Same network only" mode.
Automatic sync, off by default, also uses the relays you enter. [PRIVACY.md](PRIVACY.md) lists every
connection.

**Encrypted before it is saved.** Everything you type is encrypted on your device before it is
stored or synced. The device only ever keeps the encrypted version, and nothing readable is written
to disk.

**Keys inside keys.** An item is never encrypted straight with your password. It sits at the end of
a chain, and each key wraps the next:

```
local password, unlock passkey or Recovery Phrase
  → Master Key   one per vault, the same on every device, never stored unwrapped
  → Vault Key    wraps every record key
  → record key   a new random key on every write
  → your item    sealed with XChaCha20-Poly1305
```

Your local password first goes through Argon2id, calibrated on each device to about one second and
at least 64 MiB of memory, so guessing passwords is slow.

**Devices meet face to face.** To add a device, both screens show the same six-digit number. You
check that they match, and only then does any key cross over.

**Ready for quantum computers, in the exchanges that carry keys.** From v1.0.0-rc.12, BlindVault
uses hybrid post-quantum cryptography (X25519 + ML-KEM-768) in every key exchange between devices
and in the backup's recovery keyslot, the part of a `.bvault` file the Recovery Phrase opens.
Traffic recorded today stays closed if one of X25519 and ML-KEM is broken later. It does not cover:

- the browser's DTLS layer under the device handshake, which carries nothing BlindVault trusts;
- the offer that starts a sync, which carries network details and no vault data: X25519 and a key
  of the vault protect it;
- a vault whose devices were paired before v1.0.0-rc.12, until you re-found it;
- the passkeys stored for sites: their algorithms are the sites' choice;
- the signatures of the stores and of the APK;
- the recovery keyslot of a Recovery Phrase created before this protection, until you regenerate
  the phrase, which Settings recommends.

No certification exists for this, and nothing is "quantum-proof".

**Every device keeps the whole vault.** Paired devices talk straight to each other over WebRTC and
exchange changes. Each one holds a complete encrypted copy.

**Lose every device, still get it back.** You write down 24 words when you create the vault. That
Recovery Phrase opens your `.bvault` backup on a brand-new device.

## Features

**Your data stays yours**

- No account, no data server, no telemetry or analytics.
- Installs as a PWA and works offline.
- Unlock with the local password or an unlock passkey (WebAuthn PRF). Auto-lock, and a lock when
  the app stays hidden.

**Sync without a server**

- Pair devices through a QR code or copied text, confirmed by the same six-digit number on both
  (Noise protocol).
- Paired devices sync peer to peer.
- Retire a lost device, and see when each device last synced.

**Three ways in**

- **The web app**, installed from the browser.
- **A browser extension** for Chrome 127+ and Firefox 149+ that fills logins and their 2-step
  codes from its popup or a keyboard shortcut, and cards and identities from its popup. It saves
  the logins you type, too.
- **An Android app**, for Android 14 and later, that offers your logins, 2-step codes, cards,
  identities and passkeys to other apps and browsers through Credential Manager and autofill, and
  unlocks with biometrics.
- The extension and the Android app are devices of the vault like any other: pair them, and they
  sync with the rest.
- Get the extension packages and the Android app from
  [GitHub Releases](https://github.com/allisson/blindvault/releases/latest).
- Install the extension from the
  [Chrome Web Store](https://chromewebstore.google.com/detail/blindvault/pfijidcgiaclpchdbnaoafblplgebjfa)
  or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/blindvault/). The packages they
  serve are the release's, which `docs/build.md` shows how to check.

**Filling, only when you ask**

- A login and its code are filled only on the site or app they belong to.
- Cards and identities go only into fields the page or app declares for them. Before a card
  is filled, you confirm the site or app and the card's last four digits. Its PIN is never filled.
- A card or an identity never goes into a frame of another site. Many shops take the card in one:
  copy its fields there.
- No form is ever submitted for you.

**Saving, only when you confirm**

- Sign in or change a password on a site, and save the login without typing it again. You see the
  site and where it goes first; a changed password keeps the old one in the item's history.
- In the extension, choose "Save this login" in the popup, or turn on the offer in Settings › Save
  logins. It is off by default, asks for access to all sites, and reads the login only when you send
  it, with the vault unlocked.
- On Android, the system asks after you sign in on a site in a supported browser, and BlindVault
  opens to confirm. Logins typed in apps are not saved.

**Passkeys, both ways**

- Unlock the vault with a passkey instead of typing your password.
- Keep your website passkeys in the vault, and sign in with them through the extension or the
  Android app. The web app shows and syncs them, but cannot sign in with them.

**Your 2-step codes too**

- Add a site's setup key to its login, and the vault shows the current six-digit code, ready to
  copy or fill, like an authenticator app.
- The codes sync to every device, go into your backups, and come along when you import.

**A vault, not only a password manager**

- Seven templates: Login, Secure note, Payment card, Identity, Developer credential, Crypto wallet
  and Document.
- Ten field types, including 2-step codes, seed phrases, dates and long text. Add any field to any
  item.
- Attach files of up to 10 MiB to any item. Each file is encrypted on its own, reaches every paired
  device and goes into your backups.
- Nested folders, tags, search, item history and a trash kept for 30 days.
- Password generator: random characters or BIP39 words, with the entropy shown in bits.
- Secrets stay masked until you reveal them. A copied secret is cleared from the clipboard after
  30 seconds, when the browser allows it.

**Bring your old vault along**

- Import from Bitwarden, 1Password, LastPass, Dashlane, Proton Pass, KeePassXC, Apple Passwords
  and Chrome. Logins, cards, notes and 2-step codes land in a folder of their own, after a preview;
  attachments and passkeys too, where the export carries them.

**Recovery you control**

- A 24-word Recovery Phrase, confirmed at creation, opens your backups and resets a forgotten local
  password.
- Encrypted `.bvault` backups, opened with the Recovery Phrase or an optional export password, with
  a reminder after 30 days. Restore one on a new device, or merge one into a vault.
- If a key may be compromised, re-found the vault: the same items under entirely new keys.

**Made for every screen**

- Mobile, tablet and desktop layouts, chosen by window width.
- Light and dark themes, six accent colors, English and Brazilian Portuguese.
- WCAG 2.2 AA, checked with axe-core on every screen in both themes.

### Install the Android app

Install the signed APK by hand from a release, or through [Obtainium](https://obtainium.imranr.dev),
which also brings you updates: the app never checks for them itself.

1. In Obtainium, choose Add App and enter `https://github.com/allisson/blindvault`.
2. In "Filter APKs by regular expression", enter
   `^blindvault-android-[0-9.]+(-rc\.[0-9]+)?\.apk$`. A release also holds an unsigned APK, which is
   for verification only and does not install.
3. Install. The first install of a release may show Play Protect's "App scan recommended" screen:
   scanning sends the APK to Google, which holds no vault data.

To check what you installed, compare the hash in Settings › About with the "Asset manifest SHA-256"
in the release notes. [docs/build.md](docs/build.md#android) explains how to rebuild the APK and
compare it with the published one.

## Screenshots

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pairing-dark.png">
        <img alt="Pairing a new device: it shows the six-digit number to compare with the other device" src="docs/screenshots/pairing-light.png">
      </picture>
      <p align="center">Pairing: both devices compare the same number</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/devices-dark.png">
        <img alt="Devices: this device and the paired one, with when it last synced" src="docs/screenshots/devices-light.png">
      </picture>
      <p align="center">Devices: every paired device and its last sync</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/generator-dark.png">
        <img alt="The password generator over a new login, showing 131 bits of entropy" src="docs/screenshots/generator-light.png">
      </picture>
      <p align="center">The password generator</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/import-dark.png">
        <img alt="Importing a Bitwarden export: the preview of the three items that come in" src="docs/screenshots/import-light.png">
      </picture>
      <p align="center">Import: a preview before anything is written</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/settings-dark.png">
        <img alt="Settings: the index of its pages, each with its current value" src="docs/screenshots/settings-light.png">
      </picture>
      <p align="center">Settings</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/backup-dark.png">
        <img alt="Backup: exporting an encrypted .bvault file" src="docs/screenshots/backup-light.png">
      </picture>
      <p align="center">Backup: an encrypted <code>.bvault</code> file</p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="40%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/vault-tablet-dark.png">
        <img alt="The tablet layout: a login with its 2-step code" src="docs/screenshots/vault-tablet-light.png">
      </picture>
      <p align="center">Tablet</p>
    </td>
    <td width="30%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/list-mobile-dark.png">
        <img alt="The mobile layout: the items of the Work folder" src="docs/screenshots/list-mobile-light.png">
      </picture>
      <p align="center">Mobile: a folder</p>
    </td>
    <td width="30%" align="center">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/item-mobile-dark.png">
        <img alt="The mobile layout: a login with its 2-step code" src="docs/screenshots/item-mobile-light.png">
      </picture>
      <p align="center">Mobile: an item</p>
    </td>
  </tr>
</table>

The screenshots follow your system theme. They show made-up data, and
`pnpm --filter @blindvault/web screenshots` takes them again.

## Built on proven tools

BlindVault invents no cryptography. It uses well-studied building blocks from libsodium.

| Building block | What it does |
| --- | --- |
| XChaCha20-Poly1305 | Seals each record and detects any change to it. |
| Argon2id | Turns your local password into a key, slowly on purpose. |
| Noise with X25519 and a `psk` | The handshake behind pairing and sync, confirmed by the six-digit number. |
| X-Wing (X25519 + ML-KEM-768) | Mixed into every handshake and seals the backup's recovery keyslot, so breaking X25519 alone opens neither. |
| BIP39, 256 bits | Writes the random recovery secret as 24 words. |
| Associated data (AAD) | Binds each sealed record to its vault, its ID, its key epoch and its version, so one record cannot pass for another. |
| Padding to 256 bytes | Rounds every record's size up, so sizes reveal little. |

## Verifiable

- No data server, no account, no tracking, nothing readable saved to disk.
- Reproducible builds: rebuild the web app, the extension or the Android app from source and get the
  same hashes as the published ones ([docs/build.md](docs/build.md)).
- Updates are applied only after you confirm them.
- Few dependencies, pinned exactly, with no install scripts.

## Development

Node `26.13.0` (`.nvmrc`) and pnpm `10.33.0`, through corepack:

```sh
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm --filter @blindvault/web dev    # dev server
pnpm run ci                          # lint, typecheck, format and tests, as CI runs them
pnpm test:e2e                        # Playwright on Chromium, Firefox and WebKit
```

[AGENTS.md](AGENTS.md) lists every command and the repository layout.

## Design and review

The design is written down before the code, and review of it is welcome. Start with the overview,
which prevails over every other document:

- [docs/overview.md](docs/overview.md): architecture, cryptography, protocols, invariants and the
  decision log (section 21).
- [docs/threat-model.md](docs/threat-model.md): what BlindVault defends against, and what it does not.
- [docs/crypto-spec.md](docs/crypto-spec.md): primitives, key hierarchy, AAD and record encryption.
- [docs/pairing-protocol.md](docs/pairing-protocol.md): pairing two devices over WebRTC with Noise
  and a SAS.
- [docs/sync-protocol.md](docs/sync-protocol.md): reconnection and sync between paired devices.
- [docs/backup-format.md](docs/backup-format.md): the encrypted `.bvault` backup file.
- [docs/record-content.md](docs/record-content.md): what an encrypted record holds.
- [docs/attachments.md](docs/attachments.md): how a file attached to an item is encrypted, synced
  and backed up.
- [docs/extension.md](docs/extension.md): the browser extension, filling and stored passkeys.
- [docs/android.md](docs/android.md): the Android app, its credential provider and autofill.
- [docs/security-invariants.md](docs/security-invariants.md): each invariant and the tests that
  cover it.
- [docs/build.md](docs/build.md): the reproducible build and the asset manifest.
- [docs/roadmap.md](docs/roadmap.md): the phases up to v1.0, and what comes after it.
- [GLOSSARY.md](GLOSSARY.md): the domain terms.

Send design findings and questions as GitHub issues. Report a vulnerability privately, as
[SECURITY.md](SECURITY.md) explains.

## License

[MIT](LICENSE).
