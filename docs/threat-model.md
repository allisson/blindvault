# BlindVault — Threat Model

> Reorganizes `overview.md` §3 by attacker, with pointers to where each mitigation is specified.
> It introduces no decision: the overview prevails, and a change here starts as a change there.

## Assets

Vault contents, secrets, passwords, credentials, recovery material (the Recovery Phrase and its
entropy), cryptographic keys (Master Key, Vault Keys, record keys, KEKs, device static keys),
encrypted backups and synchronized records (§3).

## Trust assumptions

- The browser, the operating system and the JavaScript bundle running the app are trusted while the
  vault is unlocked. Cryptographic confidentiality and application integrity are separate
  properties: a malicious bundle, extension, browser or OS can read an unlocked vault (§3).
- The first load of the app is trusted on first use (TOFU, D5); later updates of the app's assets
  are confirmed by the user, and a changed service worker is detected but cannot be prevented (D63,
  D142).
- libsodium, its X-Wing included, the copied Noise state machine (D157) and the CBOR decoder (D10)
  are correct; the copied Noise code, its `psk` modifier included, is gated by the official vectors,
  and X-Wing by its specification's vectors and an independent implementation (D337).
- Recorded traffic stays secret while X25519 holds, or ML-KEM-768 holds, or the symmetric secret of
  its handshake stays secret: the pairing secret read from a QR code, or the Master Key in sync
  (D337). The one-message reconnection payload has no X-Wing exchange and rests on X25519 and the
  Master Key; it carries network details, no vault data (D340).
- Whoever holds the Master Key or the Vault Key holds the vault. v1 has no revocation (§20) and
  never rotates the Master Key (D11).

## Attackers

### A1. Holder of a locked device or a copy of its storage

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Reads vault content | Protected | Every record encrypted; keys wrapped under the Device KEK or PRF KEK | `crypto-spec.md` §8–§12 |
| Reads an attachment | Protected | Each blob encrypted under a random key of its own, held only inside its item's encrypted content (D278) | `attachments.md` §2, §9 |
| Guesses the local password offline | Partially protected | Argon2id calibrated to about 1 s, 64 MiB floor; zxcvbn score 4 required (D9, D71) | `crypto-spec.md` §6 |
| Reads the local password saved by the browser | Partially protected | Depends on how the browser protects saved passwords; the UI warns against saving it wherever a local password is set (D175) | overview §5.3 |
| Tampers with a record header (LWW, deletion, replay) | Protected | Whole header bound through AAD (D21) | `crypto-spec.md` §8, §9.5 |
| Tampers with Local Config | Protected | Encrypted part under a Master Key subkey; local wraps bound to `localConfigId`, so no part moves to another device of the vault (D58, D121) | `crypto-spec.md` §12 |
| Learns whether a relay is set, or which | Protected | The relay setting sits in the encrypted part of Local Config, and every Local Config is written with `localConfigFormatVersion` 3, set or not (D351, D372) | `sync-protocol.md` §4.6 |
| Tampers with Argon2id parameters to exhaust memory | Protected | Accepted range checked before deriving | `crypto-spec.md` §6 |
| Reads a copy of the storage taken before a local password change or a passkey removal | Accepted | The copy still opens with the old password or passkey; a change protects later copies only (D266) | overview §5.3 |
| Points the STUN list at its own server, with write access to `localStorage` | Limited, accepted | The list is not authenticated; the screen shows the list in use, and the server learns the public IP at the next pairing or sync (D209, D266) | overview §9.2 |
| Rolls the storage back to an earlier copy | Limited, accepted | Undetectable; peers restore newer records at the next sync (D77) | overview §3 |
| Clones the storage into a second running installation, or copies another device's whole Local Config into this one, opened with the same local password or a synced passkey | Limited, accepted | Undetectable; documented: replace the clone by pairing (D87, D153, D265) | overview §3 |
| Reads metadata | Accepted | Header, counts, HLCs (editing times and `deviceId`), size buckets, cleartext Local Config fields (§3, D92, D96, D121) | overview §3 |
| Learns the size of each attached file | Accepted | A blob's length gives its file's size to 17 bytes per 65,536; the number of blobs shows too (D278) | `attachments.md` §9 |
| Unlocks with a synced passkey's platform account | Partially protected | Shown at setup when the credential is backup-eligible (D84) | overview §5.5 |
| Holds the device while unlocked | Out of scope | OS and device security; auto-lock and hidden-app lock (D88, D54, D151), kept by the wall clock and running before a creation or a restore commits (D263); changing the local password or setting up a passkey needs the current password (D168, D172); exporting a backup, which yields the Master Key, needs the local password or the passkey again (D181); the Firefox extension has no operating-system lock, since Firefox's `idle` never reports `locked` (D311) | overview §5.5, §7, §10 |
| Unlocks the Android app on a stolen locked phone | Protected | The Keystore KEK comes from a secret the Keystore releases only behind a strong-biometric prompt, under a key invalidated when the enrolled biometrics change, and wraps the Master Key bound to `localConfigId`; setting it up needs the local password (D271, D290, CRYPTO-INV-028) | `android.md` §5 |
| Copies the Android app's data through Android's backup or device transfer | Protected | `allowBackup` off and every domain excluded from cloud backup and device transfer (D290) | `android.md` §3 |
| Reads a removed or replaced stored passkey from item history | Accepted | Kept until history is purged; the UI says so and tells the user to remove the passkey on the site (D268, D288) | `extension.md` §7.5 |

### A2. Network attacker (passive or active), STUN provider

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Reads or alters traffic | Protected | Noise over DTLS; records stay encrypted end to end | overview §8.2, §9 |
| Records traffic to decrypt it later, with a quantum computer or a break of X25519 or of ML-KEM | Protected | Every handshake with more than one message mixes X25519, an X-Wing exchange and a symmetric secret through its `psk`: the pairing secret in pairing, a Master Key subkey in sync; the one-message reconnection payload rests on X25519 and that subkey and carries network details only (D340); devices paired before v1.0.0-rc.12 carried the Master Key under X25519 alone, answered by re-founding (D28, D340); the DTLS layer below is the browser's and protects nothing of its own (D337) | `crypto-spec.md` §13 |
| Learns IP addresses | Limited | STUN sees the public IP; the user chooses the providers or uses LAN-only mode (D136, D209) | overview §9.2 |
| Learns addresses from an old reconnection offer delivered again | Limited | The session fails at DTLS or `Noise_XKpsk3`, though the browser may first send ICE and STUN checks to the old addresses (D266) | `sync-protocol.md` §4.4 |
| Reads a reconnection payload sent through a third-party channel | Protected | Payload encrypted to the peer with `Noise_Kpsk0` (D17, D117) | `sync-protocol.md` |
| Reads a pairing payload sent through a third-party channel | Limited | Shows network addresses and the pairing secret, which takes away only the symmetric layer of the `psk`: the handshake still rests on X25519 and X-Wing; the UI says so (D117, D337) | overview §8.3 |

### A3. Malicious peer or pairing man-in-the-middle

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| MITM during pairing | Protected | SAS from the handshake hash, confirmed on both devices (D148); prologue binds both payloads and DTLS fingerprints | `crypto-spec.md` §13, `pairing-protocol.md` |
| Searches offline for matching SAS values, replacing copy/paste payloads | Protected | The initiator's commitment and nonces revealed after the handshake: one guess in 10⁶ per pairing (D199) | `pairing-protocol.md` §6 |
| Receives the Master Key before confirmation | Protected | No key before SAS confirmation on both devices (CRYPTO-INV-011) | `pairing-protocol.md` |
| Impersonates a registered device after recovering its static private key, by a break of X25519 | Protected | The sync and reconnection `psk`s come from a Master Key subkey, so the static key alone neither opens a reconnection payload nor completes `Noise_XKpsk3` (D337) | `sync-protocol.md` §4.2, §5 |
| Replays an old authentication | Protected | `Noise_XKpsk3` bound to the session (CRYPTO-INV-008, 009) | `sync-protocol.md` |
| Sends corrupted, oversized or foreign records | Protected | Verification on receipt before merge (D57, D64, D66, D129, D144, D260) | `crypto-spec.md` §9.5 |
| Sends records from the future to win LWW | Protected | 24-hour future-clock bound (D76), applied to a purged tombstone at its purge date (D262) | `sync-protocol.md` |
| Resurrects deleted data from a stale device | Protected | Persistent tombstones (D27) | `sync-protocol.md` |
| Sends a substituted, oversized or truncated attachment blob | Protected | A blob is written only whole and when its BLAKE2b-256 equals a `blobId` this device asked for, checked before anything is written; one outside 42 to 10,488,521 bytes, unasked, out of order or past its length aborts the session (D278, D279, CRYPTO-INV-025) | `attachments.md` §9, `sync-protocol.md` §10.1 |
| Withholds a blob | Limited | The item and its other fields stay usable; the attachment shows as waiting for sync and is asked for at the next sync (D278) | `attachments.md` §6, §7 |
| Floods the link before the SAS or the sync handshake | Protected | At most 2,098,388 bytes unread until the peer is authenticated, then the link closes (D264) | `pairing-protocol.md` §4 |

### A4. Holder of a `.bvault` file

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Opens it with a guessed export password | Partially protected | Argon2id at the D9 floor; 10^14 estimated guesses required (D134) | `backup-format.md` |
| Truncates or alters it | Protected | Authenticated header; `secretstream` final tag required (D95) | `backup-format.md` |
| Exhausts memory with tampered parameters | Protected | Accepted range checked before Argon2id (D78) | `backup-format.md` |
| Substitutes a blob in the file | Protected | The file is authenticated whole before the commit; a blob is written only when it matches a `blobId` a committed record cites, any other dropped; a file changed after the first pass stops the blobs, which wait for sync (D279, CRYPTO-INV-025) | `backup-format.md` §8 step 11 |
| Opens the recovery keyslot by breaking its asymmetric primitive | Protected | An X-Wing keyslot falls only if X25519 and ML-KEM both do; the X25519 keyslot of an envelope made before D337 needs its public key too, which no file holds, and Settings recommends regenerating the phrase (D337) | `backup-format.md` §3 |
| Reads metadata | Accepted | `phraseId`, phrase date, format version, keyslot presence, file size (§3) | overview §10 |
| Holds an old Recovery Phrase | Accepted | An exposed phrase is a Master Key compromise; regeneration is for a lost phrase (§5.4) | overview §14 |

### A5. Holder of the Master Key (retired device, former device, leaked backup password)

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Keeps reading replicated data | Accepted | No revocation in v1 (§20); response is re-founding (D28) | overview §14 |
| Returns under a new identity or forges a retirement | Limited | New-device and retirement notices (D47, D48); re-founding | overview §8.4 |
| Forges its own record back to not retired | Protected | A retired copy wins under the same header too; every Device record is sent (D31, D261) | `sync-protocol.md` §1.3, §8 |
| Destroys items or their history with records that look honest | Accepted | A purged tombstone before its date is rejected (D262); a tombstone dated 30 days back, or 20 newer Item Versions, still remove an item or its history on every device; earlier backups keep them | `sync-protocol.md` §1.3 |
| Silently replaces the Recovery Envelope | Limited | Envelope immutable per `phraseId`; replacement announced (D43, D44) | `crypto-spec.md` §11 |
| Makes the vault unreadable through LWW | Protected | Vault Key record immutable per epoch; never deleted (D42) | `sync-protocol.md` |
| Exhausts a tab's memory once authenticated | Accepted | No cap after both SAS confirmations or the sync handshake, since a vault may wait unread; the tab drops, nothing persists or leaks (D264) | `pairing-protocol.md` §4 |

### A6. Malicious host or bundle

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Serves a modified app | Limited | Reproducible builds, published hashes, confirmed asset updates, changed `sw.js` detected and vault locked (D5, D63, D142) | overview §11 |
| Other content on the app's origin | Excluded by deployment | Dedicated origin (D90) | overview §11 |
| Ships a compromised dependency in the bundle | Limited | Few dependencies, each justified; exact versions, 14-day minimum release age, no install scripts, updates reviewed; the reproducible build proves only that the bundle matches the source (D243) | overview §16, `architecture.md` |
| Lists the user's installed apps through the Android app's `QUERY_ALL_PACKAGES`, in a modified APK | Accepted | Android hides other packages from the autofill service, so the app holds the permission (measured on the A54); the shipped service reads only the package that asks, for its signing certificates, and stores or sends nothing (D304) | `android.md` §8 |
| Pushes a malicious extension version through a store or the publisher account | Limited | The store and the publisher account are roots of trust; on the Chrome Web Store, verified CRX uploads also require the maintainer's offline key, so the account alone publishes nothing (D330). `runtime.onUpdateAvailable` keeps the running code and its session until the vault locks; the confirmation of version and manifest hash is transparency only, since the new code shows it and a malicious one can skip it; the store's package can be checked against the release's `asset-manifest.txt` (D270, D285) | `extension.md` §8 |
| Ships a modified APK | Limited | Signing key offline and out of CI; Android installs an update only under the same key; reproducible APK with published SHA-256, signing certificate and rebuild instructions; About shows the asset-manifest hash and the certificate (D270, D290) | `android.md` §2, §10 |
| Blocks new Android installs by terminating the Play Console account that registers the package | Accepted | The account is a root of trust for installs, not for integrity; installed apps keep working, ADB and the advanced flow still install (D274) | overview D274 |

### A7. Hostile item content (imported or synced)

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Script injection | Protected | Strict CSP, Trusted Types, text-only rendering, `http:`/`https:` URLs only (D83) | overview §11 |
| Sends data out through a connection to any host, if script ever runs in the page | Limited | `connect-src` allows `wss:` to any host for the user's relays, and in WebKit `https:` too; `script-src 'self'` and Trusted Types keep foreign script out, an ESLint rule keeps `WebSocket` in the mailbox adapters, and a host that wants no relay may send `connect-src 'self'` as a header (D350, D353) | overview §9.1, §11 |
| Reverse tabnabbing, Referer leak | Protected | `noopener`, `noreferrer`, `no-referrer` (D147) | overview §13 |
| Clickjacking | Limited | The app does not open inside a frame (D83, D193) | overview §11 |
| Runs a hostile attachment in the app's origin | Protected | No preview: an attachment is only downloaded, as `application/octet-stream` whatever its `mediaType`, under a sanitized name, through an object URL revoked after the click (D273, CRYPTO-INV-025) | `attachments.md` §7, §9 |

### A8. Author or holder of an import file

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Exhausts memory with an oversized file or a zip bomb | Protected | Any file above 100 MB rejected before parsing; a zip archive beyond 100 MB uncompressed or 10,000 entries rejected, and so are the copies of its entries that citing items take beyond 100 MB (D130, D332) | overview §15 |
| Sends a malformed file | Protected | Shape validated per format; rejected with a readable message, nothing written, and any unforeseen failure of a parser or of the mapping read as a file of another format, its keys wiped (D123, D332) | overview §15 |
| Gets plaintext persisted | Protected | File read only in memory; items encrypted like any write; a test asserts that no source plaintext reaches IndexedDB or `localStorage` (CRYPTO-INV-001) | overview §15, §18 |
| Gets a hidden field shown unmasked | Protected | A field the source marks hidden becomes a `secret` field (D242) | overview §15 |
| Reads the plaintext export left on disk | Limited | Outside the vault: warning before the file is chosen, reminder to delete it after the import (D123) | overview §15 |

### A9. Malicious website (extension and Android autofill)

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Claims another origin to get a passkey assertion | Protected | The origin and frame come only from the browser's `MessageSender`, never from the page (D267, CRYPTO-INV-027) | `extension.md` §7.2 |
| Asks for a passkey of another site through its `rpId` | Protected | The `rpId` must equal the origin's host or be a registrable suffix of it that is not a public suffix, checked against a Public Suffix List pinned in the repository (D267, D283, CRYPTO-INV-027) | `extension.md` §5.5, §7.2 |
| Signs in with a stored passkey without the user knowing, or clickjacks the confirmation | Protected | A confirming click on every use (UP), in a `popup`-type window of the extension's origin that the page can neither cover nor click (D268, D283, CRYPTO-INV-027) | `extension.md` §7.4 |
| Gets a password filled into a look-alike or embedded page | Protected | Fill only on a user gesture (popup or shortcut, no icon in the page), only on `https:` and the item's exact origin unless the field allows the whole registrable domain, never into a frame cross-origin to the top (D267, D283, CRYPTO-INV-026) | `extension.md` §5, §6 |
| Navigates the frame between the match and the fill to receive the password | Protected | The injected function writes only when `location.origin` still equals the matched origin (D283, CRYPTO-INV-026) | `extension.md` §6.1 |
| Sends forged requests to the session host from a content script or the page | Protected | The session host acts only on senders of the extension's own pages and its service worker; filling has no channel from the page; the popup sends a tab ID, never a URL (D283, CRYPTO-INV-026, 027) | `extension.md` §4 |
| Probes which passkeys the vault holds through `excludeCredentials` | Protected | `InvalidStateError` is answered only after the user's confirming click, and only for a passkey of the create's own `rpId` (D283, D305, CRYPTO-INV-027) | `extension.md` §7.4 |
| Keeps the vault from locking by making passkey requests in the background | Protected | Only the user's interactions with the extension's own pages, a fill and an accepted choice in the confirmation window that uses or saves a passkey restart the auto-lock; a passkey request never does, nor the focus the confirmation window takes (D305, D333) | `extension.md` §3.2 |
| Opens the confirmation window from a background tab or an embedded frame, taking the focus | Protected | The browser's WebAuthn rules apply first: the page's tab active in a focused window, read by the service worker from the browser, and in a frame below the top the Permissions Policy feature (Firefox: the top's origin), read by the isolated script; otherwise the call goes to the browser with no window (D333) | `extension.md` §7.2 |
| Draws a click onto the spot where the confirmation window appears | Protected | Confirm stays disabled for 500 ms after the request shows and after each focus of the window (D305) | `extension.md` §7.4 |
| Gets a password filled into a field the user cannot see | Protected | A field of no size, or transparent, it or an ancestor, is not filled; a field below the fold is (D305, CRYPTO-INV-026) | `extension.md` §6.1 |
| Tells that the extension is installed | Accepted | With passkeys on, the page can see the replaced `navigator.credentials` methods and the extension's window messages; nothing of the vault crosses (D305) | `extension.md` §7.2 |
| Reads every page the user visits through the extension | Limited | With passkeys and the automatic save offer off, the extension has only `activeTab`, granted per gesture; `<all_urls>` is asked only when one of them is turned on, and removed when both are off. The save script reads a login only when the user sends its form, with the vault unlocked, and never what is being typed; a modified extension could read more (A6) (D283, D372) | `extension.md` §2, §6.5, §7.1 |
| Gets another site's passkey or password through an Android browser | Protected | The origin comes from an allowlisted privileged browser, through Credential Manager or the `webDomain` of the autofill structure on `https:`, never from the page; the `rpId` and the logins are checked against it as in the extension; autofill fills only the fields of the focused field's domain, never a cross-origin frame (D269, D301, D304, CRYPTO-INV-029) | `android.md` §7.3, §7.5, §7.6, §8 |
| Poses as a shop to get a card or an identity filled | Limited | A card or an identity holds no URL, so nothing matches it to a site. The user picks the item, and a card asks for a second step that names the site and cannot be turned off; the user who confirms on a false site gives it the card, as by typing it (D371, CRYPTO-INV-036) | `extension.md` §6.4, `android.md` §8 |
| Takes a card through a hidden or foreign frame of an honest shop | Protected | Nothing is written into a frame of another origin; the popup copies the card's fields instead (D371, CRYPTO-INV-026, 036) | `extension.md` §6.4 |
| Asks for more of a card or an identity than the user sees | Limited | Only visible fields that declare the value are written, and never the PIN; a field covered by another element, or pushed off the screen, counts as visible (D305, D371) | `extension.md` §6.1, §6.4 |
| Has a login saved, or a saved password replaced, without the user knowing | Protected | Every save is confirmed in the extension's popup, which the page can neither cover nor click, names the site, stays disabled for 500 ms and never has the focus when it shows (D373); a page can only cause an offer for its own origin, and an update keeps the previous password in the item's history (D372, CRYPTO-INV-037) | `extension.md` §6.5 |
| Has a password typed on another site, or in its frame, read as its own | Protected | The origin comes from the browser, never from the page, and only a frame of the top frame's origin is read (D372, CRYPTO-INV-037) | `extension.md` §6.5 |
| Learns whether the vault holds a login for it | Protected | The page's frame gets the same answer whatever becomes of the login, and the offer shows outside the page; the armed answer, which tells that the vault is unlocked and the site not refused, stays in the isolated world (D372) | `extension.md` §6.5 |

### A10. Other app on the Android device

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Asks the credential provider for another app's or site's passkey or password | Protected | A native app's package and every signing certificate are bound to the `rpId`, or to the host of the login the user picked, through that domain's `assetlinks.json` `get_login_creds` statement; a browser's origin is trusted only when its package and certificate are in the shipped allowlist of privileged browsers (D269, D290, CRYPTO-INV-029) | `android.md` §7.3, §7.4 |
| Sets a site's origin in its Credential Manager request, as `CREDENTIAL_MANAGER_SET_ORIGIN` is a normal permission | Protected | A caller outside the allowlist that sets an origin gets nothing (D290, CRYPTO-INV-029) | `android.md` §7.3 |
| Reports a web domain to the autofill service | Protected | A web domain is read only from an allowlisted browser; any other app is treated as itself and needs the `assetlinks.json` binding (D290, CRYPTO-INV-029) | `android.md` §8 |
| Gets a passkey response or a password without the user knowing | Protected | Each request opens the provider window, which unlocks (UV) and waits for the user's tap (UP); the services answer only an entry that opens it (D290, CRYPTO-INV-029) | `android.md` §7.1, §7.2 |
| Reads the clipboard after a copy | Limited | Written as sensitive, hidden from the clipboard preview, cleared by the shell's timer and on lock; a process Android ends first leaves it to Android's expiry (D290) | `android.md` §6.1 |
| Reads the local password or an item's secret as an autofill service, or saves it outside the vault | Protected | The WebView's context has no autofill manager, so the WebView reports none of its fields to an autofill service (D297) | `android.md` §3 |
| Captures the screen, or reads the app's thumbnail in Recents | Protected | `FLAG_SECURE` on every activity (D290) | `android.md` §3 |
| Calls the bridge from a page loaded in the WebView | Protected | The WebView loads only the app's origin; the bridge answers that origin's main frame only, with strictly validated messages, and there is no `addJavascriptInterface` (D290) | `android.md` §3, §9 |
| Learns that the user has the app of a site | Accepted | Fetching `assetlinks.json` tells the site that its app is used; it carries no vault data, and is made only for the domain of the request or of the login the user picked (D269, D290) | `android.md` §7.4 |
| Has a login saved under a site that is not its own | Protected | Only a site named by an allowlisted browser is saved; an app gets no save question, and every save is confirmed in the provider window (D372, CRYPTO-INV-037) | `android.md` §8 |

### A11. Relay operator, or anyone who reads or posts to a relay

| Threat | Status | Mitigation | Specified in |
| --- | --- | --- | --- |
| Reads a reconnection payload | Protected | Encrypted to its peer with `Noise_Kpsk0`, whose `psk` is a Master Key subkey; it carries network details only and no identity in the clear; no adapter sends a `deviceId`, a device name or an account (D17, D213, D340, D351) | `sync-protocol.md` §4.2, §4.5 |
| Links one vault's traffic over time, and learns addresses, timing and how many devices come online | Accepted | One topic per vault, fixed in time, from the Master Key subkey `K_relayTopic`, so only a reader of the relays links it, and a re-founding changes it; a device coming online publishes one payload to each peer it holds, and one every 2 minutes to a peer still without a session once the first expires; each Nostr event is signed with a key of its own and each MQTT connection has a random client identifier, so nothing but the topic and the address links sessions; the same trust as STUN (D348, D349, D351, D358) | overview §9.1, `sync-protocol.md` §4.4, §4.5 |
| Impersonates a device or injects records | Protected | The relay is not trusted: a Nostr signature is never checked, authentication comes only from `Noise_Kpsk0` and `Noise_XKpsk3`, and a payload that opens under no Device record's key is dropped without a notice (D349, D350, D351) | `sync-protocol.md` §4.5 |
| Replays an earlier payload | Limited | Nostr events before `EOSE` and retained MQTT messages dropped, and bytes seen in the last 10 minutes dropped before decryption; an older payload that opens ends its session at DTLS or `Noise_XKpsk3`, though the browser may first send ICE and STUN checks to the old addresses; a replayed offer of a peer makes this device publish its own again once per offer, no more than the relay sends (D266, D348, D351, D354) | `sync-protocol.md` §4.4, §4.5 |
| Floods the topic, which anyone who reads the relays can post to | Limited | Bytes outside 134 to 763 bytes dropped; at most 1,000 different bytes remembered; a payload is tried only while fewer than 30 were refused in the minute before it, and is otherwise dropped untried, a genuine offer included: a flood can keep automatic sync from starting, never the manual sync (D349, D351, D352) | `sync-protocol.md` §4.5 |
| Drops, delays or withholds payloads, or goes down | Accepted | A relay can only delay sync: an offer it drops, changes or holds back expires after 10 minutes and is offered again, then every 2 minutes; several relays add availability, though most public Nostr relays run the same software; a relay that fails is reconnected without stopping the others; the manual sync still works (D348, D349, D351, D358) | overview §9.1, `sync-protocol.md` §4.5 |
| Exhausts a tab with oversized frames | Protected | A Nostr frame above 16 KiB, or an MQTT packet whose remaining length is above 1,024 bytes, closes that connection (D351) | `sync-protocol.md` §4.5 |

## Non-adversarial risks

| Risk | Status | Mitigation |
| --- | --- | --- |
| Browser storage eviction | Partially protected | Persistent storage request, backups, replication; the persistence status and storage warnings: Safari in a plain tab, not kept on the only device, nearly full (D55, D103, D119, D196); an attachment whose blob would not fit refused when picked (`attachments.md` §7) |
| Accidental deletion | Protected | Trash with 30-day purge, item history (D6, D7) |
| Sync conflict | Protected (items), limited (folders) | HLC, LWW, item history; folders without history (D14) |
| Device clock wrong | Limited | Future-clock bound, read-only rules (D73, D74, D76, D149) |

## Out of scope (documented to users)

A compromised operating system, malware reading browser memory, malicious extensions, an attacker
holding an unlocked device, keyloggers, a malicious browser, and a malicious JavaScript bundle run
before integrity verification, the first load included (§3).
