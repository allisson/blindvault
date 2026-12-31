# BlindVault — Android app

> Normative for the Android app; `overview.md` prevails on design. Implements D269, D270, D271,
> D274, D282, D290, D292, D293, D294, D295, D301 and D302. Measurements behind it are in
> `docs/spikes/android.md`. Terms follow `GLOSSARY.md` (app window, Keystore KEK, provider window,
> privileged browser, passkey).

## 1. Model

The Android app is a full installation of BlindVault, as the extension is (D267, D269): its own
origin (`https://appassets.androidplatform.net`), vault database, Local Config and Device record,
joined to the vault by pairing like any device. It cannot read the PWA's storage in a browser, and
no browser can read its storage.

| Part | Where | Holds keys | Role |
| --- | --- | --- | --- |
| Main window | `MainActivity`, a WebView running the whole `apps/web` app | yes, while unlocked | the app as on the web: unlocks, manages the vault, pairs, syncs, backs up |
| Provider window | `ProviderActivity`, a WebView running `provider.html`, a second entry of the build | yes, for one request | unlocks, shows who asks, takes the user's tap, signs or hands a password, then locks (§7) |
| Shell | `apps/android`, Kotlin | never the Master Key; the Keystore secret only in transit (§5) | serves the build, the bridge, the Keystore, the clipboard, files, the lock signals |
| Credential provider service | `CredentialProviderService`, Kotlin | never | answers Credential Manager with one entry that opens the provider window (§7.2) |
| Autofill service | `AutofillService`, Kotlin | never | answers a fill request with one dataset that opens the provider window (§8) |

Kotlin is limited to the shell, the two services and the Keystore (D269). Every check on the vault's
content, the matching of items and every signature run in the `apps/web` code of a window.

## 2. Package and build

`apps/android` holds the Gradle project and the step that copies `apps/web`'s Android build into it.
`apps/web` stays the only UI: the provider window is an entry of its build, and platform
differences sit behind its ports (D267, D290).

**Ports.** As in the extension (`extension.md` §2), `vite build --mode android` builds the Android
platform, `apps/web/src/platform/android.ts`, and the mode is replaced at build time, so the web
and extension builds carry none of it. It provides:

- no service worker and no update prompt (§10, D282);
- the lock signals of §4;
- the clipboard through the shell (§6.1);
- saving files through the shell (§6.2);
- the Keystore KEK in place of the unlock passkey (§5);
- the first screen's Android text (§11).

**Build.** `pnpm --filter @blindvault/android build`:

1. `vite build --mode android` writes `apps/web/dist-android`: no `public/` (its `sw.js`, `404.html`
   and web manifest are the web's), no `_headers`, the entry `index.html` (the main window), and
   with the credential provider (§7) a second one, `provider.html` (the provider window), and `headers.json`, the headers `_headers` sets on `/*`
   (`apps/web/build/pages.ts`), which the shell adds to every response.
2. `apps/android/build/assets.ts` copies it to `app/src/main/assets/web/` (not committed) and writes
   its `asset-manifest.txt` with the web build's format and code (D189), listing every file,
   `headers.json` included, and `app/version.properties` (not committed), the `versionName` and
   `versionCode` below; it prints the manifest's hash.
3. `./gradlew assembleRelease` builds the unsigned APK, `app-release-unsigned.apk`, with no R8
   minification and no baseline profile, so its bytes depend only on the pinned inputs.

**Pinned inputs.** The Gradle wrapper with `distributionSha256Sum`; Gradle's dependency verification
(`gradle/verification-metadata.xml`), with the SHA-256 of every artifact the build resolves; the
Android Gradle Plugin, which compiles Kotlin itself; `compileSdk` and `targetSdk` 36, `minSdk` 34
(D269); the build tools; and the JDK, Temurin 21. `docs/architecture.md` lists each with its
justification; every version is at least 14 days old when it lands, Maven artifacts checked by hand
against the same rule.

**Versions.** `versionName` is the package version (`1.0.0-rc.2`). `versionCode` is
`major × 1,000,000 + minor × 10,000 + patch × 100 + n`, where `n` is the release candidate's number,
or 99 for a release, so every release and candidate installs over the one before.

**Packages.** The release is `io.github.allisson.blindvault` (D274). A debug build adds the suffix
`.debug`, is installed over ADB only, and turns on WebView debugging; the release turns it off.

**Reproducibility.** CI builds the unsigned APK twice, as the web build (`docs/build.md`), and
compares them byte for byte. Signing is §10.

## 3. The WebView

Both windows set up their WebView the same way:

- **Origin.** `WebViewAssetLoader` serves `assets/web/` at `https://appassets.androidplatform.net/`,
  through a path handler of the shell that adds the headers of `headers.json` to every response, so
  the app runs under its real CSP and Trusted Types (D282). Any other URL is answered 404.
- **Navigation.** `shouldOverrideUrlLoading` keeps the WebView on the app's origin. A link to an
  `https:` URL outside it opens in the default browser through `ACTION_VIEW`; any other scheme is
  dropped. `window.open` opens nothing in the WebView.
- **Settings.** JavaScript on; `allowFileAccess` and `allowContentAccess` off; mixed content never;
  no `addJavascriptInterface` (§9). The manifest turns off Safe Browsing
  (`android.webkit.WebView.EnableSafeBrowsing` `false`) and WebView metrics
  (`android.webkit.WebView.MetricsOptOut` `true`): the WebView loads only the app's own origin, and
  neither may send a lookup or a metric about the app.
- **Autofill.** No autofill service, another password manager's or the system's augmented one,
  sees a field of the app, so none offers to save the local password or an item's secret, which
  `autocomplete="off"` does not stop in a WebView. The WebView reports its page's fields to the
  `AutofillManager` it gets from its context, and skips autofill when there is none; the shell
  creates it with a context that answers null for that service. `importantForAutofill` on the
  WebView alone does not stop it: measured on the A54, the session still opened. The WebView is
  also `IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS`, for the framework's own path. The local
  password cannot be filled by another manager either, and the app does not show the warning of
  D175 (D297).
- **Theme** (D314). The activities' theme is `Theme.DeviceDefault.DayNight`, which the WebView reads
  for `prefers-color-scheme`, so the app follows the system's dark theme as a browser does. Since the
  windows handle a `uiMode` change themselves (§4.1), each sets its system bar icons, its window
  background and the three-button navigation bar, the page's surface color, with no contrast scrim
  over that bar (D316), at creation and on every configuration change.
- **Camera.** `onPermissionRequest` grants only `RESOURCE_VIDEO_CAPTURE`, only to the app's origin,
  after the Android `CAMERA` permission is granted at runtime; every other resource is denied. The
  spike read the app's QR codes this way (D282).
- **Files.** `onShowFileChooser` opens `ACTION_OPEN_DOCUMENT` with the input's media types and hands
  the chosen document's URI to the WebView, which reads it for `<input type="file">` (restore,
  import, attachments). Saving is §6.2.

**Manifest.** Permissions `INTERNET` (WebRTC, §11), `CAMERA` and `USE_BIOMETRIC`, and no storage
permission. The libraries' own additions are removed from the merged manifest: `USE_FINGERPRINT`,
`androidx.startup`'s `InitializationProvider` and `profileinstaller`'s `ProfileInstallReceiver`; what
remains beside the two activities and the credential provider service is `androidx.core`'s signature
permission for its non-exported receivers (D302). `allowBackup="false"`, and `dataExtractionRules` exclude every domain from cloud backup
and device transfer, so neither the vault database nor Local Config reaches Google Drive or another
phone; the vault leaves the device only by pairing, sync or `.bvault` (D290). Cleartext traffic is
off (`usesCleartextTraffic="false"`). Both activities set `FLAG_SECURE`: no screenshot, no screen
recording, and a blank thumbnail in Recents.

## 4. Windows, sessions and locks

### 4.1 Main window

- One activity, `MainActivity`, `launchMode="singleTask"`. Its WebView survives rotation and size
  changes (`configChanges` `orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden|uiMode`),
  so they never lock the vault.
- It unlocks by local password or Keystore KEK (§5). The unlock-passkey settings are absent: WebAuthn
  does not run on the app's origin (D271, D282).
- When Android ends the process, the vault is locked: its keys leave memory with it.
- It is an app window (D51): the provider window takes the vault over from it (§7.1).

### 4.2 Locks

| Lock | Android | Web, as before |
| --- | --- | --- |
| Auto-lock | 1 to 60 min without a touch or a key in the window (D151) | same |
| Hidden-app lock | the activity stopped (`onStop`) for the set time, immediately to 15 min; `onStart` before then resets it; not while the shell's own file picker is open (D294) | the page hidden (D54, D151) |
| Operating-system lock | at once, when the screen turns off (`ACTION_SCREEN_OFF`) | — |
| Manual | the app's Lock | the app's |

The shell reports `onStop`, `onStart` and the screen turning off to the window over the bridge
(§9); the platform port turns them into `LockSignals`. The shell can write to the window only once
the window has written to it, so the port sends `lifecycle-watch` the first time it is used, and
takes the state the shell answers (D293). A lock follows D93 and D263.

The shell's pickers, opening a file (§3) and saving one (§6.2), are system activities in front of the
window, which gets `onStop`. From the call that opens one to its result, the shell does not report
that stop as `hidden`, so a lock set to immediately does not abort the operation the window asked
for (D294). The auto-lock and the screen turning off still lock.

## 5. Keystore KEK (D271, D290, D292)

The Keystore KEK replaces the unlock passkey on Android: the same place in Settings, the same rules
for setting it up and removing it (D172, D173). It is a change to the key hierarchy, specified in
`crypto-spec.md` §5.3 and §12.

**The Keystore key.** An AES-256-GCM key in the Android Keystore, alias
`blindvault-kek-<localConfigId in hex>`, created with:

- `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG)`: a BiometricPrompt on every use;
- `setInvalidatedByBiometricEnrollment(true)`: a new enrolled biometric destroys it;
- `setIsStrongBoxBacked(true)` first, and the TEE when the device has no StrongBox, as the A54
  (D282); Settings shows which one holds the key.

Every Keystore message carries `localConfigId` (base64url), from which the shell names the key
(D292).

**Status.** `keystore-status` answers whether a strong biometric is enrolled (`available`) and, when
the key exists, whether StrongBox holds it (`strongBox`, from its `KeyInfo`). The window offers the
setup only when `available`, and Settings shows `strongBox`; nothing of it is stored.

**Construction.** The Master Key never crosses the bridge:

1. **Setup.** The window opens the Master Key wrap with the current local password (D172), before
   any BiometricPrompt, so a wrong password creates no key. It generates
   a random 32-byte Keystore secret, and sends it to the shell (`keystore-seal`). The shell creates
   the key, shows the BiometricPrompt, encrypts the secret, and answers the GCM IV and ciphertext.
   The window derives the Keystore KEK from the secret, wraps the Master Key under it bound to
   `localConfigId` (D121), writes the Keystore KEK state in Local Config's cleartext part, and wipes
   the secret. A setup that fails after the shell answered deletes the key.
2. **Unlock.** The window sends the IV and ciphertext (`keystore-open`); the shell shows the
   BiometricPrompt, decrypts, and answers the secret, which the window turns into the Keystore KEK,
   then wipes. The shell wipes the secret's bytes too, as best effort: the base64url text of the
   answer and of `keystore-seal` is a `String`, which cannot be wiped and stays in memory until it is
   collected (D309).
3. **Removal.** The window removes the Keystore KEK state and asks the shell to delete the key
   (`keystore-delete`). Erase, re-founding and every replacement of the vault remove it too (D120),
   the key by the old `localConfigId`, after the commit. The window does not wait for the answer:
   the key opens nothing once its wrap is gone (D292).
4. **Re-authentication.** As the unlock passkey, the Keystore KEK opens the Master Key wrap again
   for a backup export, a Recovery Phrase regeneration, a re-founding and the start of a pairing
   (D181, D185, D187, D202). "Vault ready" recommends setting it up in the passkey's place (D198).

**Keystore KEK state**, in Local Config (`record-content.md` §9): the IV, the encrypted secret and
the Master Key wrap. Without the Keystore key it opens nothing; with it, only behind the biometric.

**Failures.**

| Shell answer | Window |
| --- | --- |
| `cancelled` | stays on the unlock screen |
| `invalidated` (`KeyPermanentlyInvalidatedException`) | unlocks by password only, says the enrolled biometrics changed, and after the next password unlock in this process removes the state and the key; at a re-authentication, unlocked, removes both at once (D292) |
| `unavailable` (no strong biometric enrolled) | offers no setup; an existing state unlocks by password only, with the reason |

The setup screen states that a lost phone is then protected by its biometric instead of the local
password and Argon2id, as the unlock passkey's does (D75). The Keystore KEK never sets a local
password (D173). It depends on no platform account, so D84 does not apply (D271).

## 6. Clipboard and files

### 6.1 Clipboard

`clipboard-copy` writes through `ClipboardManager` with `ClipDescription.EXTRA_IS_SENSITIVE`, so
Android hides the value in its clipboard preview; the page's `navigator.clipboard` needs the focus,
which a WebView in an app does not reliably have (D282). The clear's timer runs in the shell, which
calls `clearPrimaryClip()` when it ends, with or without the focus, and when the vault locks.
**Limit:** a process Android ends before the timer leaves the value until Android's own clipboard
expiry.

### 6.2 Saving a file

A backup (`.bvault`) or a downloaded attachment is saved through the shell, since a WebView does not
download a `blob:` link:

1. `file-save` `{name, mediaType}`: the shell opens `ACTION_CREATE_DOCUMENT` and answers `ready` or
   `cancelled`.
2. `file-chunk` `{data}`: base64, at most 1 MiB decoded, written in order; answered `ok`.
3. `file-end`: the shell closes the document and answers `saved`.

One save runs at a time; a save asked while another runs is dropped. A lock (the window sends
`file-abort`), or the window leaving, aborts the save and deletes the partial document. An attachment keeps
the sanitized name and `application/octet-stream` (D273, CRYPTO-INV-025).

## 7. Credential provider (D269, D290)

The app is a third-party provider of Credential Manager for passkeys and passwords. It uses
`androidx.credentials` (D290) for the request and response types, the calling app's information and
the privileged-browser check.

### 7.1 Provider window

Every request the user picks opens `ProviderActivity`, which loads `provider.html`:

1. It takes the vault over from the main window (D51, `takeOver`): the main window shows the vault
   opened elsewhere, as for a second app window. The user's choice of BlindVault in the system sheet
   is the gesture.
2. It unlocks with the Keystore KEK or the local password. That unlock is the user verification:
   every assertion and creation reports UV.
3. It shows who asks (§7.3), the `rpId` or the site, and what the request will do.
4. The user's tap on Confirm is the user presence (UP); for a get, the tap on one passkey or login.
5. It answers through the shell (`provider-result`), locks, and finishes.

**Ending** (D301). "Use another authenticator" finishes with `RESULT_CANCELED`, and Android shows its
sheet again, where the user picks another provider. Cancel, Back, the window stopped (`onStop`), a
lock or the request's time, bounded as in `extension.md` §7.4, answer a cancellation exception
(`GetCredentialCancellationException`, `CreateCredentialCancellationException`), which ends the
caller's call. `InvalidStateError` and `NotAllowedError` are answered as the public-key DOM
exceptions of those names. The window holds no session after its answer. A vault read-only for its
clock (D73) answers a create with `NotAllowedError`.

**Activity.** `ProviderActivity` runs in the app's process, so its WebView shares the main window's
data, in a task of its own (`taskAffinity` empty, out of Recents). A request that arrives while one
is open finishes the open one with a cancellation. Its WebView is set up as §3's, autofill included
(D297).

### 7.2 Entries

The services hold no session, so they cannot know what the vault holds:

- `onBeginGetCredential` answers one entry per option asked, passkey or password, labeled
  BlindVault, whose `PendingIntent` opens the provider window. When no passkey of the `rpId` exists,
  the window says so after the unlock and answers no credential.
- `onBeginCreateCredential` answers one create entry, BlindVault, for a passkey. Creating a password
  is out of v1 (§12).
- Every caller but a refused one (§7.3) gets these entries, a privileged browser or an app: whether
  an app is bound to the domain is checked in the window (§7.4, D303).
- Each `PendingIntent` is `FLAG_MUTABLE`, so Android appends the request, never `FLAG_ONE_SHOT`, with
  a request code of its own. The services answer at once: Android gives each begin call 3 s (D301).
- `onClearCredentialState` does nothing: the provider keeps no state.

### 7.3 Who asks

`CallingAppInfo.getOrigin(allowlist)` decides the caller, against the privileged-browser allowlist
the build ships:

- **Privileged browser.** The caller's package and signing certificate are in the allowlist, and the
  browser set an origin: the origin is the site's, and the `rpId` checks of `extension.md` §7.2 apply
  (`https:` origin, an `rpId` equal to its host or a registrable suffix that is not a public suffix,
  §5.5 there). The response uses the browser's `clientDataHash`; the browser builds `clientDataJSON`.
- **App.** No origin set: the caller is a native app. It gets a passkey of an `rpId`, or a password of
  an item, only when the app is bound to that domain (§7.4). `clientDataJSON` is built by the window
  with the origin `android:apk-key-hash:<base64url of the SHA-256 of the app's signing certificate>`.
  An app with more than one current signer (`apkContentsSigners`) is refused, for passkeys and
  passwords: that origin would name one of them (D303).
- **Refused.** An origin set by a caller outside the allowlist, which any app can do, since
  `CREDENTIAL_MANAGER_SET_ORIGIN` is a normal permission: the request gets no credential.
  `getOrigin` reports it by throwing `IllegalStateException`; it returns `null` for an app.

**Client data** (D301). With a privileged browser, the window signs `authenticatorData ‖
clientDataHash` with the hash the browser passed, and the response leaves `clientDataJSON` out:
Chromium puts its own in its place (Google's guide and sample do the same). With an app, the window
builds `clientDataJSON`, hashes it and returns it.

**Allowlist.** Google's published list of privileged browsers
(`https://www.gstatic.com/gpm-passkeys-privileged-apps/apps.json`), kept in the repository as
`apps/android/app/src/main/assets/privileged-apps.json`, filtered to its `release` signatures, pinned
by date and SHA-256 in a header file, and updated before each release, every package reviewed. A
package the header file names `excluded`, a debug build so far, is left out; the packages it names as
not browsers stay for passkeys, as Google lists them, and are left out of autofill (§8, D309) and of
password requests, whose result names no site (D336): a password request's `getOrigin` takes the list
without them, so the origin one of them sets is refused. For a passkey `getOrigin` takes the file's JSON
as it is. The app never fetches it: that
call would tell Google who uses BlindVault.

### 7.4 Binding an app to a domain

An app is bound to a domain when `https://<domain>/.well-known/assetlinks.json`:

- answers `200` with `application/json`, with no redirect, within 10 s and 256 KiB;
- holds a statement with the relation `delegate_permission/common.get_login_creds` whose target is
  `android_app` with the caller's `package_name` and a `sha256_cert_fingerprints` entry equal to the
  SHA-256 of the caller's signing certificate (every signer, when there are several).

The shell fetches it (`provider-assetlinks`), over HTTPS only, from the provider window's request:
for a passkey, the `rpId`; for a password, the host of the URL of the login the user picked. The
answer stays in the window's memory for its request and is never stored. A network failure, a
redirect or a missing statement binds nothing, and the window says which. The fetch tells the site
that its app is used, and carries no vault data (D269).

**Fetch** (D303). The shell takes `domain` only as a lowercase ASCII host name with a dot, not an IP
address, at most 253 characters, and answers `invalid` otherwise. It fetches without redirects or
cache, within 10 s for the whole and 256 KiB, with the `User-Agent` `BlindVault` and nothing about
the device, at most 16 times per window, and answers:

| Answer | When |
| --- | --- |
| `bound` | `200`, `application/json`, and a statement of the relation for the caller's package and every signer |
| `unbound` | another status, another media type, a body that is not strict JSON (§13), or no such statement |
| `redirect` | a `3xx` |
| `network` | no answer: DNS, TLS, the time, the size |

### 7.5 Passkeys

The window reuses the extension's code for the vault's side (`extension.md` §7.2 to §7.6, D288):
the choice of passkey, authenticator data with UP, UV, BE and BS and `signCount` 0, ES256 and EdDSA,
attestation `none`, `excludeCredentials` answered `InvalidStateError` only after the confirming tap,
a create that saves into a matching Login item or a new one, and the history notice. It differs
only in who asks (§7.3) and in where the confirmation happens (§7.1). `credProps` is answered; no
other extension, `prf` included.

**An app's passkeys** (D303). The request names its `rpId` (`rp.id` on create): a registrable domain,
never an IP address, a public suffix or `localhost`, checked as `extension.md` §7.2 checks the origin
`https://<rpId>`. The window asks `provider-assetlinks` for the `rpId` as soon as it reads the
request, before the unlock, so the user types nothing for an app that is not bound; it then says why,
and Cancel ends the call. The shell keeps each domain answered `bound` for the request, and lets an
app's passkey result through only when the `rpId` its `requestJson` names is one of them, so a result
for another domain is refused even from the window (D309). The passkeys and the items to save in are those of `https://<rpId>`, and the
window shows the app's package and the domain it is bound to in place of the site.

### 7.6 Passwords

A password request lists the Login items that match the caller:

- a privileged browser's origin: the matching of `extension.md` §5;
- an app: the window offers a search over Login items (`extension.md` §4, `search`), and the login
  the user picks is handed over only when the app is bound to the host of its URL (§7.4).

The password is handed to Credential Manager as the response; nothing is written in the vault.

Details (D303): only a Login with a user name and a password is listed. An app's tap asks
`provider-assetlinks` for the host of each of the login's `https:` URLs, in order, until one binds:
the exact host, never its registrable domain. When none binds, the window says so, and the user picks
another login or cancels. The request's time is 300 s (`extension.md` §7.4's default).

### 7.7 Messages (D301)

**`provider-request`**, which the window sends once, at start, answered with:

| Key | Value |
| --- | --- |
| `kind` | `get`, `create`, `password` (D303), or, for an autofill request (§8, D371), `fill` for a login, `card` for a card and `identity` for an identity; `save` for a login to save (§8, D372) |
| `caller` | `{kind: "browser", origin, packageName}`, a privileged browser and the origin it set (§7.3); or `{kind: "app", packageName, certSha256}`, the SHA-256 of every signing certificate, lowercase hex |
| `requestJson` | the WebAuthn options JSON as the caller sent it, at most 64 KiB; absent for `password`, `fill`, `card`, `identity` and `save` |
| `clientDataHash` | 32 bytes, base64url, from a privileged browser only |
| `fields` | `fill`: the fields found, at least one of `userName`, `password` and `code`. `card` and `identity`: at least one `{field, format?, maxLength?, options?, multiline?}`, each `field` once (below) |
| `login` | `save`, when the page gave one: `{userName, password}`, the user name trimmed and at most 1,024 characters, empty when there is none, the password 1 to 4,096 |
| `problem` | `save` with no `login`: `unclear`, no telling which password is the new one, or `no-login` (D375) |

A `card` request's `field` is `number`, `cardholder`, `expiry`, `expiryMonth`, `expiryYear` or `cvv`.
`format` is set for the three expiry fields only: `MM/YY`, `MM/YYYY` or `YYYY-MM` for `expiry`, `MM` for
`expiryMonth`, `YY` or `YYYY` for `expiryYear`. `maxLength` is the most characters a text field takes, absent when it
sets none. `options` is a list's options, 1 to 200 texts of at most 200 characters, absent for a text field.

An `identity` request's `field` is `name`, `firstName`, `lastName`, `email`, `phone`, `birthDate`, `address` or
`addressLine1`, never with a `format`. `multiline`, always `true`, is set for `address` only, when its field takes
several lines.

The window copies from `requestJson` only the keys of `extension.md` §7.7, each credential reduced
to `{type, id}`, and checks them with the same bounds; a request that fails a check ends with
`NotAllowedError`. A `provider-request` answered with an error, or sent a second time, ends the
window.

**`provider-result`** `{result}`, sent once; the shell checks it against the request and the caller,
answers Credential Manager and finishes the activity:

| `result.kind` | Keys | Credential Manager |
| --- | --- | --- |
| `created` | `id`, `attestationObject`, `authenticatorData`, `publicKey`, `publicKeyAlgorithm`, and `clientDataJSON` for an app | `CreatePublicKeyCredentialResponse` |
| `asserted` | `id`, `authenticatorData`, `signature`, `userHandle`, and `clientDataJSON` for an app | `GetCredentialResponse` with a `PublicKeyCredential` |
| `error` | `name`: `NotAllowedError` or `InvalidStateError` (create only) | the public-key DOM exception of that name |
| `saved` | —; a `save` request only (D372) | none: the activity finishes |
| `cancelled` | — | a cancellation exception; for a `save` request, the activity finishes |
| `password` | `userName`, `password`, each 1 to 16384 characters; a `password` request only (D303) | `GetCredentialResponse` with a `PasswordCredential` |
| `fill` | at least one of the request's `fields`, no other: `userName`, `password`, as above; `code`, 6 to 8 digits; a `fill` request only (D371) | none: the dataset of §8 |
| `card` | at least one of the request's `fields`, no other, each a text: `number` and `cvv` digits, an expiry field in its `format`, none longer than its `maxLength`; for a list, one of its options, which no other option equals; a `card` request only (D371) | none: the dataset of §8 |
| `identity` | at least one of the request's `fields`, no other, each a text of 1 to 16384 characters: `birthDate` as `YYYY-MM-DD`, no line break but in a `multiline` field, none longer than its `maxLength`; for a list, as for `card`; an `identity` request only (D371) | none: the dataset of §8 |
| `browser` | — | `RESULT_CANCELED` |

Bytes are base64url without padding, each bounded. A `created` or `asserted` result is signed for the
request: the first 32 bytes of `authenticatorData` are the SHA-256 of the `rpId` the request names, or
of a browser's origin host when it names none (a `requestJson` that is not strict JSON, §13, names
none); a `created` result's `attestationObject` is the `none`
attestation object over that `authenticatorData`, byte for byte as the window writes it (core
deterministic CBOR `{fmt: "none", attStmt: {}, authData}`, nothing else), so the `authData` a relying
party verifies at registration is the one checked; an app's `clientDataJSON` is a strict JSON object (§13) whose `type`
is `webauthn.create` or `webauthn.get` as the request, whose `challenge` is the request's as it names
it, and whose `origin` is the app's `android:apk-key-hash` (D336). Anything else is refused as an
invalid result. The shell writes the response JSON: `id` and
`rawId`, `type` `public-key`, `authenticatorAttachment` `platform`, the `response` keys above,
`transports` `["internal", "hybrid"]` on create, and `clientExtensionResults`, with `credProps.rk`
true on create.

## 8. Autofill (D269, D290, D304)

The app is also an `AutofillService`; Android groups it with the credential provider of the same
package, and the user enables both in Settings › Passwords & accounts. Chrome fills through it only
with "Autofill using another service" chosen in its settings.

- `onFillRequest` finds the login's, the card's or the identity's fields in the `AssistStructure`, and answers one
  dataset, BlindVault, with a menu presentation, whose authentication opens the provider window. It
  answers no dataset when the structure holds no such field. No inline suggestion and no settings
  activity.
- **Who asks.** The package of the structure's activity, with its signing certificates from
  `PackageManager`. When a `CallingAppInfo` made of that package, its certificates and the origin
  `https://<webDomain>` passes `getOrigin` with the allowlist's browsers (§7.3: the allowlist
  without the packages `privileged-apps.txt` names as not browsers, D309), and the focused field's
  `getWebScheme()` is `https`, the request is the site's, with that origin. Otherwise it is the app's,
  and §7.4 applies: a web domain reported by any other app is ignored.
- The window lists the matching logins (§7.6), and the user's tap on one answers the dataset with the
  user name, the password and the current code for the fields found. The app that asked submits its form, or not;
  BlindVault never does.
- **Out of v1.** The compatibility mode for browsers without native autofill (§12). Saving a login is
  below (D372).

**Fields** (D304):

| Field | A node that |
| --- | --- |
| Password | has `password` in its `autofillHints`, or the HTML `type` `password`, or an `inputType` of the text class with the variation `PASSWORD`, `WEB_PASSWORD` or `VISIBLE_PASSWORD`; never one that declares, by hint or `autocomplete`, a new password, a one-time code or a card's value |
| User name | has `username` or `email` as a hint or HTML `autocomplete`; else the last text or email field before the first password field, in the structure's order, never one that declares a code or a card's value |
| Code (D371) | declares `one-time-code` or the hint `2faAppOTPCode`, in the page itself (**Frames** below), and takes six characters or more by its `maxlength`; the focused one, else the first |

| Card (D371) | declares a card's value, in the page itself, visible, and is a list or a text field of a type that can hold it (**Card fields** below); for each value, the focused one, else the first |
| Identity (D371) | declares an identity's value, in the page itself, visible, and is a list or a text field of a type that can hold it (**Identity fields** below); for each value, the focused one, else the first |

One request asks for a login, a card or an identity, never two of them: for a card or an identity when the focused
field is one's, else for a login, and for a card, then an identity, when there is no login field to fill. The other
fields get a request of their own when the user reaches them.

An email field may be a login's user name or an identity's. It is an identity's when the page's fields hold no
password field, one that declares a new password aside, and declare another of the identity's values: a form that
asks for a name or an address and no current password is not a sign-in. Otherwise it is a login's.

A login's dataset is answered when there is a password field, a code field, or a user name field named by a
hint (a sign-in in two steps).

**Card fields** (D371):

| Value | `autocomplete` | Android hint |
| --- | --- | --- |
| `number` | `cc-number` | `creditCardNumber` |
| `cardholder` | `cc-name` | none |
| `expiry` | `cc-exp` | `creditCardExpirationDate` |
| `expiryMonth` | `cc-exp-month` | `creditCardExpirationMonth` |
| `expiryYear` | `cc-exp-year` | `creditCardExpirationYear` |
| `cvv` | `cc-csc` | `creditCardSecurityCode` |

- The `autocomplete` token counts as in `extension.md` §6.4: the last one, or the one before `webauthn`.
- An HTML text field is of type `text`, `tel` or `password`, or `number` for a value of digits alone, or `month` for
  `cc-exp`. A list with no options, or past the bounds of §7.7, is no field.
- The format of `cc-exp` is that of `extension.md` §6.4, its `placeholder` read from the node's hint, or from its
  `label` (**What Chrome declares** below); the year takes two digits when its `maxlength` is 2.
- A list's option is compared by its text alone, since the structure does not carry its value: a month list whose
  options are names is left empty.

**Identity fields** (D371):

| Value | `autocomplete` | Android hint |
| --- | --- | --- |
| `name` | `name` | `personName` |
| `firstName` | `given-name` | `personGivenName` |
| `lastName` | `family-name` | `personFamilyName` |
| `email` | `email` | `emailAddress` |
| `phone` | `tel` | `phoneNumber` |
| `birthDate` | `bday` | none |
| `address` | `street-address` | `streetAddress` |
| `addressLine1` | `address-line1` | none |

- An HTML field is a `<textarea>`, or of type `text`, `email` or `tel`, or `date` for `bday`.
- `address` takes several lines in a `<textarea>`, or in an app's field whose `inputType` has the flag `MULTI_LINE`.
  Anywhere else an address of several lines is not written, as in `extension.md` §6.4.

**Domain** (D304). A node's web domain is the `webDomain` of the nearest node, itself or an ancestor,
that sets one. The focused field's decides the request; only the fields of that same domain are
filled, so nothing goes into a cross-origin frame. An allowlisted browser whose focused field has
another scheme or no domain gets no dataset. A package that does not have exactly one signer, or
that the service cannot see, gets nothing; BlindVault's own package gets nothing.

**Window** (D304). The authentication opens `ProviderActivity` for the autofill request; its
`provider-request` answers `{kind: "fill", caller, fields}`. The window runs §7.6, except that it lists
each login with a value for at least one of the `fields`, and answers only those values; the code is
computed at the tap, or once an app is bound (D371). The fields' IDs stay in the shell. The asking app's process starts the authentication intent and may fill
in its extras, not its data: the caller and the fields are kept in memory under a random 32-byte token
in the intent's data (`blindvault-autofill:<token>`), taken once, at most 16 kept, and the structure
Android appends to the intent is not read. A `fill` result answers `RESULT_OK` with
`EXTRA_AUTHENTICATION_RESULT`, a dataset with its values for those fields;
`cancelled`, `browser`, Back, the window stopped, a lock or the request's time answer
`RESULT_CANCELED`, which fills nothing.

**Visibility** (D304). Android 14 hides the requesting package from the service: on the A54,
`getPackageInfo` failed and no dataset was answered until the package was visible. The app holds
`QUERY_ALL_PACKAGES` and reads only the package that asks; a `<queries>` for browsers would leave out
the apps of §7.4.

**Codes, cards and identities** (D371).

- **Spike, done.** On the A54 (Android 16, Chrome 159), 2026-12-24: a throwaway service, never part of
  this app, read test pages served on `http://localhost` and recorded no value. Every type stays in the
  phase. "What Chrome declares", below, has the result.
- **Fields.** Only one that declares its meaning, by hint or HTML `autocomplete`. The `autocomplete`
  names are those of `extension.md` §6.4. A code takes the hint `2faAppOTPCode`, never `smsOTPCode` or
  `emailOTPCode`; a card, the `creditCard*` hints; an identity, the `person*Name`, `emailAddress`,
  `phoneNumber` and `streetAddress` hints. The PIN is never filled. Values are adapted as in
  `extension.md` §6.4.
- **Who gets them.** A code follows §7.6: the site's matching logins, or an app bound to the login's
  host. A card or an identity may go to an allowlisted browser's site on `https`, or to any app with
  exactly one signer, and the window names the site, or the app by its package.
- **Card.** The window lists the cards that have a value one of the `fields` takes, the favorites first, with no
  search. After the tap on a card, a second step names the site, or the app's package, the number's last four digits
  and the fields that stay empty because the value does not fit. Fill answers the values, "Choose another card" returns to the list.
  It cannot be turned off. No `assetlinks.json` is fetched.
- **Identity.** The window names the site, or the app's package, and lists the identities that have a value one of the
  `fields` takes, the favorites first, with no search. Each names its values that stay empty because they do not fit,
  since the window closes at the fill. The tap on one answers its values, in one step. No `assetlinks.json` is fetched.
- **Frames.** A code, a card or an identity never goes into a frame of another domain than the page's.
  The structure tells the two apart: on a site, the focused field's domain and scheme must equal those of
  the `form` node above it, and only fields of that domain are filled. Without a `form` node that sets a
  domain, nothing is filled.

**What Chrome declares** (the spike):

| What | In the structure |
| --- | --- |
| `autocomplete` | in `autofillHints`, one entry per token, as the page wrote it: `[section-a, billing, cc-number]`. There is no HTML attribute `autocomplete` |
| Code, card, identity | each name tried arrives: `one-time-code`; `cc-name`, `cc-number`, `cc-exp`, `cc-exp-month`, `cc-exp-year`, `cc-csc`; `name`, `given-name`, `family-name`, `email`, `tel`, `street-address`, `postal-code`, `address-level2`, `bday`, `organization` |
| A field with no `autocomplete` | `autofillHints` is `null`. The attributes `ua-autofill-hints` and `computed-autofill-hints` hold Chrome's own guess (`CREDIT_CARD_NUMBER`); they are never read, since nothing is guessed |
| `maxlength` | the HTML attribute `maxlength`, `-1` when the page sets none; `getMaxTextLength()` is always `-1` |
| `placeholder` | in the attribute `label`, on a field without a `<label>` |
| `<select>` | the autofill type is a list, with its options' texts, not their values |
| A field the page hides | not visible when it is `display: none`; one that is only transparent arrives as visible, so BlindVault cannot tell it apart as the extension does. It is the page's own, on the site the user confirms |
| Form | one `form` node, with the page's domain, and its fields as children, those of its frames included |
| Field in a frame | the frame's own domain, on the field: another site, a subdomain, and a frame inside a frame all differ from the `form` node's. A frame of the page's own domain equals it, also inside another site's frame |
| Field in a `sandbox` frame | the domain is the text `null`, which equals no page's |

A domain carries no port, so a frame on another port of the page's host is not told apart. Not measured:
inputs outside any `<form>`, and other browsers. On `https`, 2026-12-24, the debug build filled a code
alone, and a user name, a password and a code together; it offered nothing on a `new-password` field nor
on a code in a `sandbox` frame. The same day it filled a card, on `https` and in a throwaway app with no binding:
text fields, lists, `type="month"`, and a card on a page whose login had just been filled; it offered nothing on a field that
declares nothing nor on a card in a `sandbox` frame. It also filled an identity, on `https` and in a throwaway app:
text fields, `type="date"`, and an address of two lines in a `<textarea>` and in a `MULTI_LINE` field; it offered nothing
on a field that declares nothing nor on a name in a `sandbox` frame. A change of the system's theme while the window is open recreates
Chrome's activity, and nothing is filled.

**Saving a login** (D372). Measured on the A54 before its code ("What Chrome hands over to save", below): Chrome
gives the autofill service all it needs, so Credential Manager stays out. The messages of §7.7 are written
with the code.

- **Asking.** The response to `onFillRequest` carries a `SaveInfo`, with no flag, also with no dataset, as on a
  sign-up. Its required fields are the ones declared `new-password`, else every password field; the user name's
  and the other password fields are optional. Only visible fields are required: Android never asks while one is
  empty. With the focus in a frame of another domain there is no `SaveInfo`. Android draws its own "save" question; the service gets no
  value before the user accepts it.
- **After a refused sign-in.** Android asks at the send and does not wait for the password field to leave the
  page, as the extension does, so it may ask to save a password the site refused. The user decides at the
  question and again in the window; an update keeps the previous password in the item's history.
- **Who.** Only a site in a privileged browser, on `https`, by the checks of **Who asks** above, and only fields
  of the page's own domain (**Frames** above). An app gets no `SaveInfo`.
- **Which password.** As `extension.md` §6.5: the declared new one, else the value exactly two fields repeat, else
  nothing. The user name follows it too. The last structure alone is read, and a field hidden by then counts, since
  the page may have taken its form away. The user has already accepted Android's question, so with nothing to save
  the window opens and says why, with no unlock (D375).
- **Window.** `onSaveRequest` answers `onSuccess` with an `IntentSender` that opens the provider window,
  which unlocks and shows the confirmation of `extension.md` §6.5. Nothing is written before the tap on
  Save. A login already saved is said so, since the service could not know it, and so is a read-only vault.
- **Values.** Between the request and the window they are held in the app's memory only, under a random token taken once, as the
  autofill request above, one at a time, and dropped when the window ends or after 5 minutes. They are never logged.
- **Address.** The structure gives no port, so a site on another port than 443 is saved, and matched, without it.
- **Refusing.** The window's "Not now", Back, a lock, or the window stopped saves nothing. There is no list of
  refused sites: the service holds no session, and the list would be in the clear.

**What Chrome hands over to save** (the spike). On the A54 (Android 16, Chrome 159), 2026-12-28: a throwaway
service, never part of this app, on test pages served on `http://localhost`, with made-up values typed
over ADB; it recorded which of them each field held, never the value.

| Case | Android asks | What the service gets once the user accepts |
| --- | --- | --- |
| Sign-up, one password declared `new-password` | yes | user name and password |
| Sign-up, nothing declared, the password twice | yes | user name and both passwords |
| Sign-in | yes | user name and password |
| Changed password: the current one, the new one twice | yes | the three, each with what it declares |
| Sign-in in two steps, on two pages | yes, at the password | the password alone; the user name too only if the first page's response has `FLAG_DELAY_SAVE` |
| Sent by a script, with no navigation: form removed, address changed, or another page loaded | yes | user name and password |
| Sent by a script, sign-in refused, the form still there | yes | user name and password |
| Filled from the service's dataset, unchanged | no | nothing |
| Filled from the service's dataset, then the password changed by hand | yes, as an update | the user name and the changed password |

- The page's domain and scheme come with its fields.
- `onSuccess` with an `IntentSender` opened the service's window each time.
- `FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE` changed nothing.
- `FLAG_DELAY_SAVE` is not used: in one run, the user name it kept from one page came along with the next form
  sent, another one. A sign-in in two steps follows D372: without a user name on its page, the window asks
  for it.

On `https`, 2026-12-31, the debug build on the same A54, in Chrome 159, on a public test page: it saved a new
login, sent and refused by the site, and an update; it showed the declared new password of a change, said so for
two different passwords and for a login already saved, and wrote nothing on "Not now". A password sent from a
`sandbox` frame brought no question, nor did a login filled by BlindVault and sent unchanged.

Not measured by the spike: `https`, a form in a frame, a field the `SaveInfo` does not name, and other browsers. What a frame's fields declare is above.

## 9. Bridge (D290)

- **Transport.** `WebViewCompat.addWebMessageListener`, with the allowed origin
  `https://appassets.androidplatform.net` only, in the main frame only. No `addJavascriptInterface`:
  it exposes its object to every frame and origin the WebView loads.
- **Format.** JSON objects `{v: 1, type, id, ...}`, as the extension's RPC (`extension.md` §4): `type`
  from a closed list per window, every key validated by type and range, an unknown `v`, `type` or key
  refused with an error answer, never acted on. Bytes travel as base64url, except file chunks
  (base64, §6.2). The listener's JavaScript object is `blindvaultShell`; each message is the JSON
  text of one object, dropped unless it is strict JSON (§13).
- **Answers.** `{v: 1, id, ok: true, ...}` with the request's `id`, or `{v: 1, id, ok: false, error}`
  with `error` one of `invalid` (the request was refused), `cancelled`, `invalidated`, `unavailable`
  or `failed` (the shell could not do it). The window takes an answer only for a request it has
  pending, and ignores any other message, as it ignores a `lifecycle` with another `state`.
- **Senders.** The shell takes each type only from the window the table names; the provider window's
  types only from a provider window with a request in progress.

| From | `type` | Answer |
| --- | --- | --- |
| window | `keystore-status` `{localConfigId}` | `{available}`, with `strongBox` when the key exists (§5, D292) |
| window | `keystore-seal` `{localConfigId, secret}` | `{iv, sealed, strongBox}`, or `cancelled`, `unavailable` (§5) |
| window | `keystore-open` `{localConfigId, iv, sealed}` | `{secret}`, or `cancelled`, `invalidated`, `unavailable` |
| window | `keystore-delete` `{localConfigId}` | done |
| window | `clipboard-copy` `{text, clearSeconds}`, `clipboard-clear` | done (§6.1) |
| main window | `file-save`, `file-chunk`, `file-end`, `file-abort` | §6.2 |
| window | `build-info` | `{versionName, versionCode, certSha256}` (§10) |
| window | `lifecycle-watch` | `{state: "shown" \| "hidden"}`, the state now (§4.2, D293) |
| shell, to the window | `lifecycle` `{state: "hidden" \| "shown" \| "screen-off"}` | none (§4.2) |
| provider window | `provider-request` | `{kind, caller, requestJson?, clientDataHash?, fields?, login?, problem?}` (§7.7) |
| provider window | `provider-assetlinks` `{domain}` | `bound`, `unbound`, `network` or `redirect` (§7.4) |
| provider window | `provider-result` `{result}` | none; the shell answers the caller and finishes the activity (§7.7) |

The shell never holds the Master Key, a record key or an item's content: the Keystore secret passes
through it at setup and unlock, and a password, a user name or a signed response passes through it
toward the caller that asked. A login typed on a site passes through it the other way, toward the window (§8, D372).

## 10. Distribution, signing and updates (D270, D274)

- **Release.** The release workflow builds the unsigned APK and attaches it,
  `blindvault-android-<version>-unsigned.apk`, with its `asset-manifest-android.txt`, both attested.
  The maintainer signs it locally with the release key, kept offline and out of CI, with `apksigner`
  (schemes v2 and v3), through `apps/android/build/sign.sh`, which checks the unsigned APK's
  attestation against the tag, the signer against `apps/android/release-cert.sha256`, and that
  `apksigcopier` gives the signed APK back from the unsigned one and the signature. On the
  maintainer's confirmation it then attaches `blindvault-android-<version>.apk` and adds its
  SHA-256, the certificate's and the hash of the APK's asset manifest, which About shows, to the
  release body (D300). `docs/build.md`
  gives the rebuild's commands: build the unsigned APK, copy the published signature onto it with
  `apksigcopier`, and compare the bytes with the published APK.
- **Release key.** RSA 4096, valid 30 years, in a keystore kept offline by the maintainer. Android
  installs an update only under the same key, so its loss ends updates of installed apps: users would
  reinstall, losing the app's data, and restore from a backup or pair again.
- **Updates.** Only by hand: the APK from GitHub Releases, through Obtainium or a self-run F-Droid
  repository (D270). The app never checks for updates. Installing an update ends the running
  process, which locks the vault; the user starts the new version. There is no version lock (D290):
  installing the APK is the user's own confirmation, and Android installs over the app only an APK
  signed by the same key.
- **About** shows the version, the hash of the APK's `asset-manifest.txt` and the SHA-256 of the
  signing certificate, read from `PackageManager`. Its check outside the app compares the hash with
  the release body's Android section and runs `shasum -a 256 -c asset-manifest.txt` in the unzipped
  APK's `assets/web`, where the web's About checks the served files.
- **Developer verification** (D274, D295, D300). The release package is registered in the
  maintainer's Play Console account, with the release certificate's SHA-256; the console verified
  the key without a proof (D300). Should it ask for one, the proof is an APK of the same package,
  signed with the release key, holding only the console's snippet in
  `assets/adi-registration.properties` (`apps/android/build/registration-apk.sh`), uploaded to the
  console and never published. Android checks the registration at install, for direct installs
  from 2027 (D295); the app makes no call for it.

## 11. Onboarding, pairing and sync

- The first screen is the app's (D198), with the three starts. On Android it adds that the app is a
  separate device of the vault, recommends pairing with the PWA or another device, and states that it
  sees new items only after a sync.
- Pairing scans the other device's QR code with the camera (§3) or uses copy/paste; sync is the
  manual flow (D216). WebRTC runs in the WebView (D282), with the STUN list of D209.
- `navigator.storage.persist()` answers `false` in the WebView (D282). The data lives in the app's
  data directory and goes with an uninstall or a clear of the app's data; the backup reminders hold.
- The app shows its own texts where the browser's would be wrong (D298): the storage state says the
  vault goes only with the app or its data and offers no request to keep it; the export does not
  warn that the save dialog may lock the vault (D294); a file step names its types with no "or drop
  it here"; the default device name is "BlindVault app on Android"; Devices names the app's data, not
  the browser's storage, when this is the only device, and a URL field's "Match the whole domain"
  says the app offers the login in a browser, not that the extension fills it (D314).
- TalkBack reads a checkable control's name only from the control itself (D299). Measured on the
  Samsung A54, WebView 158.0.8127.46, with probes on the unlock screen: a checkbox named by a
  wrapping `<label>`, a `<label for>` or `aria-labelledby`, and a button with `aria-pressed` named
  by `aria-label` or `aria-labelledby`, reach it with no name; a checkbox with `aria-label`, a
  button with `aria-pressed` and text, and a `role="checkbox"` with text keep theirs. Chrome
  158.0.8127.42 reads all of them on the same build. A text field or select loses every name,
  `aria-label` included (Chrome gives it as the field's hint); its description (`aria-describedby`)
  is the only text TalkBack reads, so on Android a field is described by its own label. Removing
  the autofill wrapper (D297), `importantForAutofill` or `FLAG_SECURE` changes nothing.

## 12. Out of v1

Saving a password through Credential Manager, and saving a login typed in a native app (D372); autofill's compatibility mode; the single-tap biometric of Android 15
(`BiometricPromptData`); conditional (inline) suggestions of passkeys; devices below API 34; a tablet
layout beyond the app's own responsive one. Codes, cards and identities (D371) and saving a login typed
on a site (D372), out of v1, are in §8.

## 13. Tests

- **Kotlin, on the JVM.** The bridge's validation (every type, unknown `v`, `type` and key, a
  provider type outside a request), the allowlist's parsing and matching, `assetlinks.json`'s parsing
  and binding (relation, package, every signer, redirect, size), and `android:apk-key-hash`.
- **Strict JSON** (AD-02). On the device org.json is Android's, whose parser reads more than JSON:
  comments, single-quoted and unquoted strings, `=` or `=>` after a key, `;` between members, text
  after the value, and a repeated key, whose last value wins. The JVM tests run Maven's org.json,
  since Android's is a stub there, and it differs. So the shell parses JSON from outside (a bridge
  message, a passkey request's `requestJson`, an app's `clientDataJSON`, `assetlinks.json`) only once
  its own check found RFC 8259 text with no repeated key in any object, nested at most 32 deep; both
  parsers read the strings and whole numbers the shell takes from such text the same way. Anything else is what does not parse: a message dropped, no
  `rpId`, a result refused, an app unbound. The tests feed it what Android's parser would take.
- **Vitest, in `apps/android`.** `build/assets.ts`: the APK's asset manifest and the `versionCode`.
- **Vitest, in `apps/web`.** The Android platform port: lock signals, clipboard, file saving, the
  Keystore KEK's setup, unlock, failures and removal against a fake shell; the provider window's
  flow per caller kind.
- **Crypto.** `packages/crypto` and `packages/vault`: the Keystore KEK's derivation and wrap, with
  negative tests as for D75 and D121 (another purpose, `vaultId` or `localConfigId`; a wrong secret;
  a Local Config with a malformed Keystore KEK state), and vectors in `crypto-v1.json`.
- **CI.** The unsigned APK built twice and compared; no emulator, which has no real biometric.
- **By hand**, on the Samsung A54, recorded in `browser-matrix.md` (Android): install; create, pair
  and sync with the PWA; the Keystore KEK's setup, unlock, and invalidation by a new fingerprint; the
  locks of §4.2, behind the pickers too (D294); FLAG_SECURE; no autofill service offering to save
  the local password or an item's secret (D297); saving a backup and an attachment;
  About; a passkey create and get on `webauthn.io` in Chrome and Firefox; a password filled in Chrome
  on a public test sign-in page (§8), the throwaway debug app's native fields refused while unbound,
  and BlindVault's own fields offered nothing (D304); an app that is not bound, a throwaway debug app asking a password and a passkey of
  `webauthn.io`, refused (D303).

Negative tests, each named in `security-invariants.md` under CRYPTO-INV-028 (Keystore KEK),
CRYPTO-INV-029 (provider and autofill), CRYPTO-INV-036 (cards and identities) and CRYPTO-INV-037 (saving a login).

## 14. Threat model

`threat-model.md` A10 (another app on the device), A1 (a stolen phone) and A6 (a modified APK) hold
the entries this document specifies.
