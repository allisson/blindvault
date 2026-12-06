# Cryptographic and protocol review — brief

For the reviewer of the Release Gate item "Cryptographic and protocol review of the whole app"
(`roadmap.md`, Release — v1.0, D276, D339). v1.0 ships after an internal review, not an independent one
(D339); the brief stays the guide for an external reviewer after v1.0 (#167). It covers the PWA, attachments, the browser
extension, stored passkeys and the Android app. It says what to review, where the specification and
the code of each part live, what the project already checks, and how to report a finding. It
introduces no decision: `overview.md` prevails.

## The system in one paragraph

BlindVault is a local-first, end-to-end encrypted personal vault that runs in the browser as a PWA.
There is no data server: data lives on the user's devices and in encrypted `.bvault` backups, and
devices sync peer to peer over a WebRTC DataChannel, after a pairing confirmed by a short
authentication string. Every primitive comes from libsodium (`libsodium-wrappers-sumo` 0.8.4); the
Noise handshakes run on a copied, ported `noise-protocol` state machine.

An item can hold attachments, each file encrypted as an immutable blob under a key of its own. The
browser extension (Chrome, Firefox) and the Android app are full installations of the same `apps/web`
build, each a separate device of the vault joined by pairing. The extension fills passwords and
signs with passkeys stored in items; the Android app unlocks with a key held in the Android Keystore
behind a biometric, and answers Credential Manager and autofill requests.

## Scope

**In scope**

| Part | Specification | Code at `v1.0.0-rc.13` (`3cea67e`, lines, excluding tests) |
| --- | --- | --- |
| Primitives, layout encoding, key hierarchy, Argon2id, AEAD, AAD, record format, Vault Key, Recovery Envelope, Local Config wraps, transcripts and MACs, CBOR | `crypto-spec.md` §1–§15 | `packages/crypto/src` (5,968, of which `noise/` 1,243) |
| Noise state machine (copied, D157, D200), with the `psk` modifier (D337) | `architecture.md`, "Noise copy as built", `crypto-spec.md` §13 | `packages/crypto/src/noise/`, `src/noise.ts` |
| Pairing: payload and pairing secret, `Noise_XXpsk3` with X-Wing, commitment and SAS, re-admission | `pairing-protocol.md` | `packages/sync/src` (4,063 for the whole package) |
| Sync: reconnection payload (`Noise_Kpsk0`), `Noise_XKpsk3` with X-Wing and the initiator's static-key check, summaries, transfer, merge, retired peers, replay | `sync-protocol.md` | `packages/sync/src`, `packages/vault/src/session.ts`, `merge.ts`, `hlc.ts` |
| Backup: header, keyslots (the X-Wing recovery keyslot of format version 3, D337), Argon2id parameters, `secretstream`, restore | `backup-format.md` | `packages/backup/src` (963), `packages/crypto/src/backup-stream.ts`, `keyslot.ts` |
| Verification on receipt and merge rules | `crypto-spec.md` §9.5, `sync-protocol.md` §1 | `packages/vault/src` (6,429 without the import parsers and the Public Suffix List data) |
| Storage boundary: only encrypted records, blobs and Local Config reach IndexedDB (D82) | overview §6, §7, `attachments.md` §4 | `packages/storage/src` (706) |
| Local Config (cleartext and encrypted parts) | `record-content.md` §9, `crypto-spec.md` §12 | `packages/vault/src/local-config.ts`, `packages/crypto/src/local-config.ts` |
| Attachments: blob stream and `blobId`, the `attachment` field, the blob phase of sync and admission, backup format version 2, collection, download (D273, D277–D279) | `attachments.md`, `record-content.md` §4, `sync-protocol.md` §10.1, `pairing-protocol.md` §8–§9, `backup-format.md` | `packages/crypto/src/blob.ts` (129), `packages/sync/src/blobs.ts` and `blob-messages.ts` (335), `packages/vault/src/attachment.ts`, `session.ts`, `packages/storage/src/database.ts`, `apps/web/src/app/attachments.ts` |
| Extension: the session host, RPC senders, matching and the Public Suffix List, filling, locks, the version lock (D267, D270, D282–D287) | `extension.md` §1–§6, §8 | `apps/extension/src` (870), `apps/extension/build` (385), `apps/web/src/extension` (2,363, passkeys included), `apps/web/src/platform/extension*.ts` (335), `packages/vault/src/match.ts`, `psl/psl.ts` |
| Stored passkeys: interception, the `rpId` check, `clientDataJSON`, authenticator data, ES256 and EdDSA, the PKCS#8 layouts, the confirmation window, messages (D268, D288, D289) | `extension.md` §7, `record-content.md` §4 (`passkey`) | `packages/crypto/src/webauthn.ts` (433), `apps/web/src/extension/passkey*.ts`, `apps/extension/src/passkey-main.js`, `passkey-isolated.js`, `background.js` |
| Android Keystore KEK: derivation, the Master Key wrap, the bridge's part, invalidation (D271, D290, D292) | `crypto-spec.md` §5.3, §12, `android.md` §5 | `packages/crypto/src/keystore.ts`, `apps/web/src/app/keystore.ts`, `ShellKeystore.kt` |
| Android shell: the WebView, the bridge, the credential provider, `assetlinks.json` binding, autofill (D269, D290, D297, D301–D304) | `android.md` §3, §6–§9 | `apps/android/app/src/main/java/` (2,392, Kotlin), `apps/web/src/platform/android*.ts`, `apps/web/src/app/provider-flow.ts`, `keystore.ts` (2,043 together) |

**Out of scope** (unless a finding leads there): the UI and its copy, the import parsers, the build
and release pipeline (a separate gate item), the platforms the threat model trusts (the browser's
extension APIs, Android's Keystore, Credential Manager and WebView), and the documented out-of-scope
attackers of `threat-model.md` (compromised OS or browser, malicious extensions, an unlocked device
in hand, the first load).

## Read first

1. `threat-model.md`: assets, trust assumptions, attackers A1–A10 and the status of each threat.
2. `security-invariants.md`: CRYPTO-INV-001 to 032, each with the test that checks it.
3. `crypto-spec.md`, then `pairing-protocol.md`, `sync-protocol.md` and `backup-format.md`.
4. `attachments.md`, `extension.md` and `android.md`, each with its threat-model section.
5. `overview.md` §3 (threat model), §5–§10, and the decision log (§21) for any `Dn` cited.
6. `limitations.md`: what the project tells users it cannot do.

## What the project already checks

- **Test vectors from an independent generator.** `tests/vectors/generate.py` computes the crypto,
  record-content, backup and pairing vectors with Python's `hashlib` and PyNaCl, never the
  TypeScript code (`crypto-spec.md` §15); the TypeScript tests must reproduce them. Its X-Wing
  runs on `kyber-py` with PyNaCl and `hashlib`, checked first against the X-Wing specification's
  own vectors (D337).
- **Noise vectors.** `tests/vectors/noise.py` extracts the official cacophony and snow vectors for
  `Noise_XX`, `Noise_KK` and `Noise_K`, and the cacophony vectors for `Noise_XXpsk3`,
  `Noise_XKpsk3` and `Noise_Kpsk0` (snow has none), in `25519_ChaChaPoly_BLAKE2b`, at pinned commits
  checked by SHA-256; `packages/crypto` reproduces every handshake and transport message in `pnpm test`, and
  `noise-copy.test.ts` checks what they do not reach.
- **Invariants.** Every CRYPTO-INV row cites a passing test (`security-invariants.md`).
- **Negative tests** for tampered ciphertext, wrong AAD, wrong key epoch, replay and malformed input,
  per package; cross-package protocol and recovery tests in `tests/`.
- **Coverage** of 95% enforced on `packages/*` (`pnpm test:coverage`).
- **Blob vectors.** `blob-v1.json`, from the same independent generator, with edited blobs to
  refuse (`attachments.md` §10).
- **The Android shell's rules** in Kotlin unit tests on the JVM: the bridge's validation, the
  privileged-browser allowlist, `assetlinks.json` parsing and binding, autofill's fields and domains
  (`android.md` §13).
- **By hand**, where automation cannot reach: passkeys on `webauthn.io` in the extension (Chrome,
  Firefox) and on Android, the Keystore KEK and its invalidation, autofill, recorded in
  `browser-matrix.md`.

## Where a reviewer's attention is most useful

These are the constructions the project designed itself or changed from a source. They are listed
for attention, not because a weakness is known.

1. **The Noise port and its one logic fix** (`architecture.md`, D200): `split` assigns the
   CipherStates by role, where the original swapped them in even-length patterns such as KK. The
   `psk` modifier was added afterwards (D337): the `e`-token `MixKey`, the `psk` token, and a `psk`
   set after the handshake starts, before the message that mixes it. Every other change is
   mechanical (libsodium bindings, wiping, asserts) and listed in each file's header.
2. **The SAS with a commitment** (`pairing-protocol.md` §6, D199): six digits from the handshake
   hash and both nonces, the initiator's nonce committed in its payload, claimed one guess in 10⁶
   per pairing even when copy/paste lets a man in the middle replace both payloads.
3. **The prologues** binding both pairing payloads and both DTLS fingerprints (`pairing-protocol.md`
   §5), and the `Noise_Kpsk0` reconnection payload bound into the `Noise_XKpsk3` prologue
   (`sync-protocol.md` §4–§5). `Noise_Kpsk0` itself has no replay protection; `Noise_XKpsk3`
   provides it (D17).
4. **The layout encoding** (`crypto-spec.md` §3) and its claim of one encoding per value list, used
   for AAD, MAC inputs, hash inputs and prologues.
5. **The AAD** (`crypto-spec.md` §8) binding `recordFormatVersion`, `recordType`, `vaultId`,
   `recordId`, `keyEpoch`, `hlc` and `deleted`, and record identity as the pair (`recordType`,
   `recordId`) (D158).
6. **The key hierarchy** (`crypto-spec.md` §5): `crypto_kdf` contexts and subkey IDs, the Recovery
   KEK from the BIP39 entropy without PBKDF2, the recovery keyslot key pair from a derived seed (D16).
7. **Verification on receipt** (`crypto-spec.md` §9.5) before any merge, the 24-hour future-clock
   bound (D76), and tombstones (D27).
8. **Passwords:** Argon2id calibrated to about 1 s with a 64 MiB floor and range checks before
   deriving (D9, D78), the export-password bar of 10^14 estimated guesses (D134).
9. **WebAuthn PRF:** the UV flag checked before any derivation (CRYPTO-INV-021), the local wrap bound
   to `localConfigId` (D121).
10. **Accepted limits** to confirm as stated: no revocation and a Master Key never rotated (D11, §20),
    re-founding as the response (D28), best-effort wiping in JavaScript (CRYPTO-INV-010), the
    metadata left visible (§3).
11. **Blobs without additional data** (`attachments.md` §2, §9, D278): a random key used for one
    file, held only inside its authenticated item, binds the blob to its identity; a received blob is
    accepted only when its BLAKE2b-256 equals a `blobId` asked for (CRYPTO-INV-025). A blob's length
    reveals its file's size in storage.
12. **Who asks for a passkey or a fill in the extension** (`extension.md` §4, §5.5, §7.2, D283,
    D287): the origin, frame and top origin come only from `MessageSender`, the `rpId` is checked
    against a Public Suffix List pinned in the repository, and the session host acts only on the
    extension's own pages and service worker (CRYPTO-INV-026, 027).
13. **The authenticator the extension emulates** (`extension.md` §7.3, §7.4, D268, D288): UP is the
    click in a `popup`-type window of the extension's origin, UV is reported because the vault is
    unlocked, `signCount` is always 0 with BE and BS set, attestation is `none`; the ES256 key is
    generated extractable, exported once to the fixed PKCS#8 layout and imported non-extractable
    only to sign; a removed or replaced passkey stays in history until it is purged.
14. **The version lock is transparency, not protection** (`extension.md` §8.2, D285): the new code
    shows its own confirmation; what holds is that an update waits until the vault locks.
15. **The Keystore KEK** (`crypto-spec.md` §5.3, `android.md` §5, D271, D292): a change to the key
    hierarchy; the Master Key never crosses the bridge, only a 32-byte Keystore secret released after
    a strong-biometric prompt (CRYPTO-INV-028). A lost phone is then protected by its biometric
    instead of the local password and Argon2id, as with the unlock passkey (D75).
16. **Who asks on Android** (`android.md` §7.3, §7.4, §8, D301, D303, D304): `getOrigin` against the
    shipped privileged-browser allowlist, an app's origin `android:apk-key-hash:` bound to a domain
    by its `assetlinks.json` `get_login_creds` statement, a browser's `clientDataHash` signed as
    given, autofill's web domain trusted only from an allowlisted browser, and the autofill request
    kept in the shell under a random token (CRYPTO-INV-029).
17. **The bridge** (`android.md` §9, D290): `addWebMessageListener` for the app's origin and main
    frame only, closed message types per window, and the secrets that pass through the shell.
18. **The hybrid post-quantum construction** (`crypto-spec.md` §2, §13, `backup-format.md` §3,
    D337), the most recent change before the review: an ephemeral X-Wing exchange carried in the
    first two handshake payloads, its shared secret keyed by a symmetric secret (the pairing secret
    of the first payload, or the Master Key's sync PSK subkey) into the `psk` of `Noise_XXpsk3` and
    `Noise_XKpsk3`; `Noise_XKpsk3` in place of `Noise_KK`, where the responder binds the
    initiator's transmitted static key to the picked Device record by comparison; the X-Wing
    recovery keyslot, and the X25519 one kept for envelopes made before D337. Whether the
    combination holds if any one of X25519, ML-KEM and the symmetric secret holds, and whether
    the public claim of D337 says exactly what the construction gives.

## Running it

Node 26.13.0 and pnpm 10.33.0 through corepack (`AGENTS.md`).

```sh
pnpm install --frozen-lockfile
pnpm test                                   # Vitest in every workspace
pnpm test:coverage                          # with the 95% gate on packages/*
pnpm --filter @blindvault/crypto exec vitest run src/record.test.ts   # one file
uv run tests/vectors/generate.py            # regenerates the vectors, independently of the TypeScript
uv run tests/vectors/noise.py               # downloads and checks the official Noise vectors
pnpm test:e2e                               # Playwright, Chromium, Firefox and WebKit
pnpm --filter @blindvault/extension build   # the extension packages, in apps/extension/dist
pnpm --filter @blindvault/android test:kotlin   # the shell's Kotlin unit tests (JDK 21, Android SDK)
pnpm --filter @blindvault/android build     # the unsigned APK (build tools 36.0.0, platform 36)
```

## Reporting a finding

One entry per finding:

- **Severity:** critical (keys or plaintext exposed, or authentication bypassed, under the threat
  model), high, medium, low, or note.
- **Where:** the document and section, or `file:line` at the commit under review.
- **Scenario:** the attacker of `threat-model.md`, what they hold, the steps and the outcome.
- **Suggestion**, if any.

The project records each finding below with its resolution: fixed (with the pull request), accepted
with a reason recorded as a `Dn` decision, or rejected with a reason. The gate item closes when every
finding has one.

## Findings

R-01 to R-11 and the notes N-01 to N-14 come from a pre-review of `27d3fdd` by Claude (Fable 5.2),
asked by the owner. It is not the external review this gate item requires. V-01 was found while
checking those resolutions.

E-, P-, B-, C-, S-, A-, RC- and AND- findings come from a review of `fe017a8` by Claude (Opus 5.5),
asked by the owner. It is not the external review this gate item requires either.

IM-, EX-, UI-, CO- and AN- findings come from a second review, of `f185e9c` (v1.0.0-rc.11), by
Claude (Opus 5.5), asked by the owner (#167). AN- is the Android area of that review, apart from the
AND- findings before it. It is not the external review this gate item requires either.

PQ-, CR-, SY-, XP- and AD- findings come from a fourth review, of `a90a15b` (v1.0.0-rc.13 code), by
Claude (Opus 5.5), asked by the owner (#167), with six reviewers by area and depth on D337 and D338.
It is the review the gate item takes since D339, and it is not independent.

| ID | Severity | Where | Summary | Resolution |
| --- | --- | --- | --- | --- |
| R-01 | medium | `packages/crypto/src/record.ts:300-304`, `packages/vault/src/session.ts:2073-2090` | An Item with a `trashOperationId` of about 1 MiB passed verification, then failed every later merge holding it once it lost a conflict | Fixed: D260 (#215) |
| R-02 | medium | `apps/web/src/App.tsx:47-56` | No lock ran during a creation or a restore: the phrase on screen, or an opened backup that a new local password turns into a vault, stayed without limit | Fixed: D263 (#216) |
| R-03 | medium | `apps/web/src/app/lock-timers.ts:29-53` | Both locks counted only by `setTimeout`, which a frozen page or a suspended device does not run | Fixed: D263 (#216); the timers on real devices are not measured |
| R-04 | low | `packages/vault/src/session.ts:1999-2000`, `packages/sync/src/exchange.ts:57-64` | A retired device forging its record, not retired, under the header of its retirement kept a peer from ever learning of the retirement | Fixed: D261 (#215) |
| R-05 | low | `packages/vault/src/session.ts:1861-1879`, `:1949-1952` | A purged tombstone with a current HLC removed an item's content and history at once, skipping the trash | Fixed: D262 (#215); the variants that look honest are accepted under A5 in `threat-model.md` |
| R-06 | low | `packages/sync/src/transport.ts:77`, `exchange.ts:146-196`, `transfer.ts:87-100` | Unread messages queued without limit: a man-in-the-middle could flood the link while the SAS was shown, and a paired device could declare any `count` | Fixed before authentication: D264 (#217); after it, accepted under A5 in `threat-model.md` |
| R-07 | low | `packages/crypto/src/cbor.ts:47-48` | An array of about 130,000 items overflowed the stack with a `RangeError`, past the `EncodingError` that message decoding refuses | Fixed: the check walks arrays without a spread (#217) |
| R-08 | low | `apps/web/src/app/controller.ts:557`, `:1141` | A Local Config naming another vault pointed the Web Lock and an erase at a database that was not the one opened: the erase reported success and the vault came back | Fixed: a Local Config whose `vaultId` does not name its database is corrupt (#218) |
| R-09 | low | overview §5.6, §6, `threat-model.md` A1 | D121 promised that no Local Config moves between devices of a vault; a whole one opens on another device that unlocks with the same password or a synced passkey | Accepted: D265, a cloned installation as in D87 |
| R-10 | low | `packages/crypto/src/blindpass.ts:67-71`, `apps/web/src/app/controller.ts:796`, `:815` | An authentic `.blindpass` plaintext that is not UTF-8, an Argon2id worker failure and a password with a control character escaped the import, the restore and the export unhandled | Fixed: the first is `not-this-format`; the restore and the export name the others, and a new password with a control character is not acceptable (#218) |
| R-11 | low | `packages/crypto/src/local-config.ts:85-87`, `cbor.ts:91`, `packages/vault/src/session.ts:1502-1512`, `:1685`, `packages/sync/src/transport.ts:96` | Avoidable copies of keys and plaintext were left unwiped or outlived a lock | Fixed: the private key is removed before the copy, the canonical re-encoding is wiped, the export's keyring is wiped by a lock, a lock drops the Local Config state but the preferences and HLC, and a local close wipes unread frames (#218) |
| N-01 | note | `docs/crypto-spec.md` §14, `packages/crypto/src/cbor.test.ts:77` | The spec allowed floats in their shortest form; the decoder refuses an integral one | Spec aligned: D266 |
| N-02 | note | `docs/crypto-spec.md` §6, `apps/web/src/app/strength.ts:57`, `:101` | The spec normalized the password before the strength check; zxcvbn reads it as typed | Spec aligned: D266 |
| N-03 | note | `docs/pairing-protocol.md` §6.4 | A `master-key` behind A's `confirmed` waited unread instead of aborting; CRYPTO-INV-011 held | Spec aligned: D266 |
| N-04 | note | `docs/pairing-protocol.md` §6.3 | A man in the middle can drop the pairing instead of showing different digits on both devices | Spec aligned: D266 |
| N-05 | note | `docs/backup-format.md` §6 | A restore pulls the whole stream before parsing, not envelope by envelope | Spec aligned: D266 |
| N-06 | note | overview D200, `docs/architecture.md` | The role of each CipherState was cited as Noise §5.2; it is in §5 | Spec aligned: D266 |
| N-07 | note | `apps/web/src/ui/ExportPassword.tsx:24-42` | The export password's 10¹⁴ bar is checked by the UI only | Accepted: D266 |
| N-08 | note | `apps/web/src/ui/RestoreVault.tsx:137-139`, `apps/web/src/app/controller.ts:753` | A `.bvault` has no size cap and is read whole into memory | Accepted: D266 |
| N-09 | note | `packages/vault/src/session.ts:1689-1712` | An export does not check that its records restore | Accepted: D266 |
| N-10 | note | `packages/crypto/src/noise/cipher-state.ts:34-38` | A CipherState without a key passed plaintext through; only the transport's wipe flag stood in the way | Fixed: the transport refuses a CipherState without a key (D266) |
| N-11 | note | `packages/vault/src/session.ts` (`#epoch()`) | A holder of the Master Key can push every device to Vault Key epoch 2³² − 1 | Recorded for the rotation design: D266, `crypto-spec.md` §11 |
| N-12 | note | `docs/threat-model.md` | Missing: the unauthenticated STUN list, storage copies after a password change, an old reconnection offer | Documented: D266 |
| N-13 | note | `packages/crypto/src/noise.test.ts:237-239`, `:513-519`, backup vectors | Tests that pass without the check they name, the nonce carry and edited backup headers not covered | Fixed: tests and vectors added (D266) |
| N-14 | note | `packages/sync/src/payload.ts:116-124`, `transfer.ts:59-65`, `apps/web/src/app/controller.ts` (`start()`), `handshake-state.ts:45` | Small items: 0 in a payload list, `known-device` after the Master Key, the first of two vault databases, a token's name | Accepted: D266 |
| V-01 | low | `packages/storage/src/cleanup.ts:105`, `apps/web/src/app/controller.ts` (`start()`) | With a replaced database skipped because another app window held it (D154), startup could open the replaced vault, which the next startup deletes with what was written to it | Fixed: the cleanup lists only the replacement as a vault |
| E-01 | medium | `apps/web/src/extension/host.ts:272`, `apps/web/src/main.tsx:137-139` | Every message the session host took counted as activity, a passkey request any page makes included, so a site could keep the auto-lock from ever firing | Fixed: D305, #293 |
| P-01 | low | `apps/web/src/extension/passkey.ts:157-161` | `excludeCredentials` matched passkeys of any `rpId`, so a site holding a credential ID of another site learned whether the browser had that account | Fixed: D305, #293 |
| P-02 | low | `apps/web/src/ui/Confirm.tsx:178-187`, `:228-237` | Confirm took a click as soon as the window showed, so a page could draw a click onto it | Fixed: D305, #293 |
| P-03 | note | `apps/extension/src/passkey-main.js:248-251` | A call the page aborted left its request pending in the session host, so a later Confirm wrote a passkey the site never registered | Fixed: D305, #293 |
| P-04 | note | `apps/web/src/extension/passkey-host.ts:94-96` | A request pending in a background tab made every other tab's call fail with `NotAllowedError` | Fixed: D305, #293 |
| P-05 | note | `apps/web/src/extension/passkey.ts:84`, `apps/extension/src/background.js:190-196`, `passkey.ts:40-47` | `crossOrigin` without a chain of ancestors, the `sender.url` fallback, an IP address as `rpId`, the extension detectable by a page | Fixed: the fallback and the IP address (D305); accepted: `crossOrigin` and detection (D305), #293 |
| E-03 | note | `apps/web/src/extension/inject.ts:51-58` | Transparent, zero-size fields counted as usable for a fill | Fixed: D305; a field outside the viewport stays usable, #293 |
| B-01 | low | `packages/crypto/src/backup-stream.ts:284-287`, `:319` | The two-pass reader took a `TAG_FINAL` chunk of 65,537 to 65,552 bytes of plaintext, which the rc.1 reader refused: a second encoding of the same payload | Fixed: D306, with vectors from the Python generator, #294 |
| C-01 | low | `packages/crypto/src/record.ts:173-175`, `cbor.ts:85-98`, `backup-stream.ts:34-36`, `packages/backup/src/format.ts:105-107` | CBOR `-0` passed as an unsigned 0, so an envelope's HLC took a second encoding under the same AAD without any key | Fixed: D306, refused in every CBOR value, with vectors, #294 |
| C-02 | note | `libsodium-wrappers-sumo`, `backup-stream.ts:65`, `:291`, `blob.ts:63`, `:92`, `record.ts:395-411` | Copies of keys and plaintext in the WebAssembly heap are freed unwiped; `crypto-spec.md` §1 promised more | Documented: D306, `crypto-spec.md` §1, `limitations.md`, #294 |
| S-01 | low | `packages/sync/src/blobs.ts:122-136`, `exchange.ts:265`, `:273`, `:284` | Two overlapping asks of more than 16,384 missing blobs interleaved their messages, and the honest sync aborted with `protocol-error` at every attempt | Fixed: D307, #295 |
| S-02 | low | `packages/sync/src/blobs.ts:156-161`, `:211-225` | The answering side took an ID asked for again, so a paired peer could make it read and send one blob without bound | Fixed: D307, `protocol-error`, #295 |
| S-03 | note | `apps/web/src/app/pairing.ts:470-475`, `:776-781` | A pairing and a re-admission sent blob units without the check of §6 that `sync-protocol.md` §10.1 asks for | Fixed: D307, #295 |
| S-04 | note | `apps/web/src/app/pairing.ts:574-582` | B in a pairing dropped a blob that did not match without reporting it, which `sync-protocol.md` §10.1 and `pairing-protocol.md` §8 told differently | Spec aligned: D307, #295 |
| A-01 | low | `packages/storage/src/database.ts:370-394`, `packages/vault/src/session.ts:1981-1996`, `:3880-3938` | A held blob that did not match its `blobId` was never repaired, even from a peer holding a good copy, and an export copied it without naming it missing | Fixed: D308, #296 |
| A-02 | note | `packages/vault/src/session.ts:3905-3907`, `:3814-3821`, `:1981` | A blob whose last citation left during a sync survived until the next commit or unlock, and an export carried it | Fixed: D308, #296 |
| AND-1 | note | `ProviderActivity.kt:72`, `:256`, `Provider.kt:184-220` | The shell's `bound` was one flag per request, not tied to the domain of the credential | Fixed: D309, the bound domains against the request's `rpId`, #297 |
| AND-2 | note | `ShellKeystore.kt:4`, `:117-124`, `Bridge.kt:226-227` | "The secret is wiped" said more than the shell does: its base64url `String` survives | Documented: D309, #297 |
| AND-3 | note | `assets/privileged-apps.json`, `ProviderCaller.kt:20-25`, `FillService.kt:86-92` | The privileged allowlist held a debug package and apps that are not browsers, and autofill trusted the `webDomain` of every one of them | Fixed: D309, the debug package left out, autofill trusts browsers only, #297 |
| RC-01 | note (process) | `tests/fresh-restore.test.ts:369-392`, `backup-format.md` §9 | No test restored a `.bvault` exported by a published build: the vectors are rewritten by every run of the generator | Process: D310, `tests/frozen-backups.test.ts`, #298; the file of v1.0.0-rc.4, #300; the file of v1.0.0, after the release (D339), #386 |
| E-02 | low (confirmed) | `apps/web/src/platform/extension-locks.ts:91-101` | The OS lock in the extension relies on `idle` reporting `locked`, which Firefox never does: its `ext-idle.js` (Firefox 161) emits `idle` and `active` only | Accepted: D311, documented in `extension.md` §3.2, §10, `browser-matrix.md` and `limitations.md`, #299 |
| IM-01 | low | `packages/vault/src/import/protonpass.ts:249-258`, `onepassword.ts:189-198`, `mapping.ts:173-188` | An attachment cited by many items was copied once per item, so a zip of 3 KB grew to 300 MiB of plaintext and as much sealed, past the caps of D130 | Fixed: D332, the copies count toward the cap (`too-large`), #359 |
| IM-02 | low | `mapping.ts:96-99`, `protonpass.ts:40-48`, `apps/web/src/app/import.ts:86-88`, `apps/web/src/ui/ImportItems.tsx:73-74` | A U+0085 in a title or 200,000 levels of `sectionFields` threw outside `ImportRejectedError`: the wizard stayed busy and the keys already made were not wiped | Fixed: D332, `\p{White_Space}` trimmed, a depth of 32, any other error `not-this-format`, every key wiped, #359 |
| IM-03 | low | `apps/web/src/app/controller.ts:1137-1138`, `ImportItems.tsx:68-70`, `mapping.ts:252-255` | The keys of a mapped import outlived a lock, a navigation and an item skipped for its size | Fixed: D332, #359 |
| IM-04 | note | `packages/vault/src/item.ts:242`, `import/passkeys.ts:31` | An imported `rpId` was not checked as a host name, so `com` or `a b` counted as imported and was never offered | Fixed: D332, the rule of `rpIdServes`; one that fails is lost as `format`, #359 |
| IM-05 | note | `apps/web/src/app/import.ts:81-90` | The source file's bytes stayed in the heap after the parse | Fixed: D332, wiped once read, #359 |
| EX-01 | low | `apps/extension/src/passkey-main.js:229-282`, `background.js:234-246` | The extension asked for neither focus nor the `publickey-credentials-*` Permissions Policy: a background tab or an ad frame opened the passkey window | Fixed: D333, the service worker asks for the active tab of the focused window, and a frame for the policy (Firefox: the top frame's origin), #360 |
| EX-02 | low (plausible) | `apps/web/src/platform/extension-locks.ts:61-63`, `app/lock-timers.ts:47-55` | The passkey window's focus counted as the browser coming back, so a site reset the hidden-app lock at each request | Fixed: D333, only a `normal` window counts, #360 |
| EX-03 | note | `apps/extension/src/passkey-isolated.js:34-39`, `background.js:285-314` | P-03's fix missed an abort while the session host loaded: a late Confirm wrote or replaced a passkey | Fixed: D333, #360 |
| EX-04 | note | `apps/web/src/ui/Confirm.tsx:117-149`, `apps/web/src/extension/host.ts:75` | "Use another authenticator" and Cancel lacked P-02's delay and counted as activity | Fixed: D333, only an accepted use or save counts as activity; Cancel and "Another authenticator", which keep no delay, never do, #360 |
| EX-05 | note (plausible) | `host.ts:209-211`, `apps/web/src/ui/Popup.tsx:150-158`, `app/clipboard.ts:65-85` | A lock between the popup's `copy` and its `writeText` left the secret in the clipboard with no timer | Fixed: D333, `copy-written` arms the timer, or clears at once when locked, #360 |
| EX-06 | note | `apps/extension/build/sign-crx.sh:36`, `:42`, `:56-72` | The CRX key had to sit in clear, the CRX was checked by a substring of the key, and the work directory stayed | Fixed: D333, the work directory removed on exit, the key file on encrypted media; the check by the pinned key stays (D330), #360 |
| UI-01 | low | `apps/web/src/ui/components.tsx:822-861`, `:127-133`, `:198-206` | The update dialog, now modal, focused "Update and lock" on a phone: a Space typed into the page applied the update without D63's confirmation | Fixed: D334, an unprompted dialog focuses "Not now" and arms its action after P-02's delay; no offer during an import, #361 |
| UI-02 | note | `apps/web/src/ui/Qr.tsx:149`, overview D142, D208 | The QR reader loaded its code and WebAssembly after the first unlock, against D142 | Fixed: D334, loaded and compiled at startup, #361 |
| CO-01 | note | `packages/crypto/src/backup-stream.ts:289`, `tests/vectors/generate.py:1688-1695` | No vector at the exact 65,536-byte boundary of the final chunk | Fixed: D335, vectors added, #362 |
| CO-02 | low (process) | `tests/frozen-backups.test.ts:38-41`, `:63-111`, `:116-122` | The frozen-backup test passed with mutated field values, zeroed blobs and no file at all | Fixed: D335, the files and their SHA-256 pinned, field values and attachments in the manifest, #362 |
| CO-03 | note | `packages/sync/src/blobs.ts:134`, `exchange.ts:265` | A spread of the missing blob IDs overflowed the stack, and a failed ask ended nothing | Fixed: D335, #362 |
| CO-04 | note | `packages/vault/src/session.ts:2111-2127` | A-02 again in a restore: a blob written after its last citation left was not collected | Fixed: D335, #362 |
| CO-05 | note | `packages/crypto/src/index.ts:46` | `handleKdfRequest`, marked internal, was exported by the package API for a test | Fixed: D335, `@blindvault/crypto/testing`, #362 |
| CO-06 | note | `packages/vault/src/session.ts:2610-2618` | The JSDoc of `openPairing` stood above `#checkPeer` | Fixed: D335, #362 |
| AN-1 | note | `Provider.kt:221-226`, `:261-270`, `android.md` §7.4 | AND-1's fix checked the request's `rpId`, not the `authenticatorData` and `clientDataJSON` the window returned | Fixed: D336, the rpIdHash, the type, the challenge and the origin checked, #363 |
| AN-2 | note | `ProviderCaller.kt:25-30`, `ProviderActivity.kt:155-166` | The packages that are not browsers, out of autofill since D309, still set origins for passwords through Credential Manager | Fixed: D336, a password request trusts browsers only, #363 |
| PQ-01 | low | `packages/vault/src/session.ts:1505-1507` | A password reset with the phrase released the X25519 keyslot private key but not the X-Wing keyslot seed of D337, which stayed in the session keyring until the lock | Fixed: #379 |
| CR-01 | low | `packages/crypto/src/xwing.ts:63-69`, `keyslot.ts:101-117`, `apps/web/src/ui/RestoreVault.tsx:185` | A keyslot `kem` with a low-order X25519 part made libsodium throw past `DecryptionError`: the restore rejected without a reason and its form stayed on "Opening…" | Fixed: `wrong-secret`, with vectors from the Python generator; both restore steps settle on an unexpected error, #379 |
| PQ-02 | note | overview §5.1, `threat-model.md`, `README.md`, About | The claim said every handshake mixes X-Wing; the one-message `Noise_Kpsk0` rests on X25519 and the sync PSK | Spec and claim aligned: D340 |
| PQ-03 | note | D337 "Claim", `README.md`, About | The claim's exclusions left out vaults paired before v1.0.0-rc.12, whose Master Key crossed under X25519 alone | Claim aligned: D340, re-founding as the response |
| PQ-04 | note | `packages/crypto/src/noise.ts:466`, `:480`, `apps/web/src/app/pairing.ts:332`, `:413-420` | The pairing secret was never wiped: the handshake's copy, the decoded copy and the flow's drawn one | Fixed: #379 |
| SY-01 | note | `packages/sync/src/sync-handshake.ts:80-96`, `apps/web/src/app/sync.ts:343-356`, `sync-protocol.md` §5, §12 | In `Noise_XKpsk3`, I counted the handshake complete on writing message 3, before R proved `K_syncPsk`: the cap of D264 lifted, the timeout stopped, "connected" shown, and a refusal reported as `closed` | Fixed: D341, I authenticates R at its first channel message, no wire change, #380 |
| XP-01 | note | `apps/extension/src/background.js:432-435`, `:315-321`, `:362-369` | EX-03's fix still lost a cancel that came while the focus was read or the session host looked up: a late Confirm wrote or replaced a passkey | Fixed: the request is registered before any await, #381 |
| AD-01 | note | `Provider.kt:309-320`, `android.md` §7.7, D336 | A `created` result's `attestationObject`, whose `authData` a relying party verifies, was checked only as base64url | Fixed: the one `none` encoding over the checked `authenticatorData`, #382 |
| CR-02 | note | `packages/crypto/src/index.ts:117-119` | The package API exported the raw X-Wing operations, which return a shared secret or take a seed as bytes | Fixed: `@blindvault/crypto/testing`, #379 |
| CR-03 | note | `docs/crypto-spec.md` §5 | The Recovery KEK was the parent of "the next two rows"; three since D337 | Fixed: #379 |
| AD-02 | note (process) | `apps/android/app/build.gradle.kts:53-54`, `Bridge.kt`, `Provider.kt` | The JVM tests ran Maven's `org.json`, the device Android's lenient one, while the headers said the tests ran the code as the app does | Fixed: strict JSON checked before parsing what comes from outside, headers corrected, #382 |
