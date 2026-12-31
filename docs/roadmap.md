# BlindVault — Implementation Roadmap

> Complements `overview.md`, which is the normative reference. `Dn` references point to the decision log (overview, section 21 "Decision log").
> Hobby project, one developer, no deadline: **the phase order and the gates are the commitment, not dates.**

---

## How to execute

- Phases are **sequential**. A phase is done only when every criterion of its gate passes.
- Cryptographic and protocol code is written **tests first**, including negative tests and test vectors.
- Every protocol is specified in `docs/` **before** it is implemented.
- Any change that contradicts `overview.md` requires updating the overview first and recording a new `Dn` decision.
- If a Phase 0 spike fails, revise the overview before moving on. Do not work around the problem in code.

```
Phase 0 Foundations and spikes ──► Gate 0
Phase 1 Crypto and local vault ──► Gate A
Phase 2 Backup and recovery ──► Gate B
Phase 3 PWA and integrity ──► PWA Gate
Phase 4 Pairing ──► Gate C
Phase 5 Synchronization ──► Gate D
Phase 6 Deployment on Cloudflare Pages ──► Deploy Gate
Phase 7 User experience ──► UX Gate
Phase 7b Essential UX ──► Essential UX Gate
Phase 8 Import and final review ──► Security Gate
Phase 9 Attachments ──► Attachments Gate
Phase 10 Extension and Android ──► Extension and Android Gate
Phase 11 New UX ──► New UX Gate
Release ──► Release Gate ──► v1.0
Phase 12 Automatic sync ──► Automatic Sync Gate
Phase 13 Recovery and everyday use ──► Everyday Use Gate
```

---

## Phase 0 — Foundations and risk spikes

**Goal:** a ready repository, and no remaining technical unknowns that could change the product.

### Repository and CI

- [x] Monorepo with workspaces: `apps/web`, `packages/{crypto,vault,storage,sync,backup}`, `docs/`, `tests/`
- [x] TypeScript in strict mode, ESLint, Prettier
- [x] Vitest configured per package
- [x] Playwright with projects for Chromium, Firefox and WebKit
- [x] CI: lint, typecheck and tests on every push
- [x] Pinned Node version (`.nvmrc` or `engines`) and committed lockfile
- [x] Lint rule preventing `packages/crypto` from importing other packages or React
- [x] `AGENTS.md` at the root pointing to `docs/overview.md` and `docs/roadmap.md`, with the actual commands filled in and the real BlindPass path set
- [x] Use the same package manager as BlindPass (unless there is a documented reason not to)
- [x] `LICENSE` file (MIT)

### BlindPass inventory

- [x] List BlindPass packages and modules (crypto, domain, utilities, tests), read-only
- [x] For each, decide: reuse as is, reuse with changes, or do not reuse, and record the decision in `docs/architecture.md`
- [x] Note every difference between BlindPass crypto and the overview (primitives, AAD, key hierarchy, serialization); the overview wins
- [x] Identify BlindPass test vectors and tests that can be carried over

### Documentation

- [x] Copy `overview.md` and `roadmap.md` into `docs/` (original spec merged into the overview)
- [x] `docs/crypto-spec.md`: key hierarchy, Master Key subkeys (D23), envelopes, AAD (D8, D21), Recovery KEK (D2), Argon2id parameters (D9)
- [x] `docs/security-invariants.md`: CRYPTO-INV-001 to 023, each mapped to the test that covers it (filled in across phases)
- [x] `docs/threat-model.md`: threats, out of scope, TOFU (D5)
- [x] Specification of the binary layout for AAD and transcripts (D10), with test vectors

### Dependency selection

- [x] Noise implementation on top of libsodium: evaluate maintenance, track record, and whether it passes the official test vectors (D1)
- [x] CBOR library with a deterministic mode and a strict decoder (D10)
- [x] Record the justification for each dependency in `docs/architecture.md`

### Spikes (throwaway code, outside `packages/`)

- [x] **Signal-less pairing:** two tabs, then two phones (iOS Safari and Chromium Android) establish a DataChannel by exchanging only the compact QR payloads (D4)
    - [x] Measure the actual payload size in bytes and the resulting QR
    - [x] Test mDNS (`.local`) candidates on the same Wi-Fi network, with and without camera permission on each side, including LAN-only mode, and revise D136 with the result (D161)
    - [x] Test with STUN across different networks (Wi-Fi + 4G)
    - [x] Test camera QR scanning in the installed PWA on iOS and Android
- [x] **Argon2id on mobile:** measure time and memory at 64 MiB and above, in Safari iOS and Chromium Android, using libsodium's WASM build (D9)
    - [x] Measure whether Argon2id at libsodium's `SENSITIVE` limits (1 GiB) runs on each browser of the matrix, for `.blindpass` import, and revise D126 with the result (runs everywhere, D126 stands)
- [x] **WebAuthn PRF:** verify real support across the browser matrix
- [x] **Safari storage:** measure whether IndexedDB survives several days without use in a Safari tab and in the installed app, on iOS and macOS, and revise D55 with the result (run ended after day 1: no result could relax D55, which now rests on WebKit's documentation, D160)
    - [x] Confirm that the installed app does not share storage with the Safari tab, on iOS and macOS, and revise D103 with the result
    - [x] Check whether the installed app can pair with a Safari tab on the same iPhone, and revise D110 with the result
    - [x] Record which system UIs (file picker, WebAuthn prompt, camera and other permission prompts) report the app as hidden, per browser in the matrix, and revise D105 with the result (none reported hidden, D105 stands)
- [x] **Service-worker integrity:** serve a changed `sw.js` and confirm across the browser matrix that its install code runs, when it activates on its own, and that `skipWaiting` with `clients.claim` takes control of an open app window; measure whether the page reliably detects it (`updatefound`) in time to lock the vault (D142); revise D63 with the result (D162; activation without `skipWaiting` not measured)

### Gate 0

- [x] CI green on the empty monorepo
- [x] `crypto-spec.md` reviewed and consistent with the overview
- [x] Pairing spike result recorded: **go**, or **no-go** with D4 revised
- [x] Argon2id 64 MiB floor confirmed viable on iOS, or D9 revised
- [x] Noise and CBOR dependencies chosen and justified

---

## Phase 1 — Cryptography and local vault

**Goal:** a vault that can be created, encrypted, persisted, locked and unlocked on a single device.

**Throwaway vaults.** A Phase 1 vault has no Recovery Envelope: creating one writes the Vault Key,
the creator's Device record (D30) and Local Config, and the Recovery Phrase flow arrives in Phase 2.
Nothing is published before Phase 3 but the preview of D177, whose vaults are just as throwaway,
so Phase 2 owes no migration for these vaults. Until Phase 3,
the app shows a permanent banner saying the preview's vaults and backups are throwaway (D177).

**Order of work.** `packages/crypto` lands in four changes: (1) initialization, layout and AAD,
AEAD and their vectors; (2) the envelope codec, the section 9.5 verification and the negative
vectors; (3) KEKs, the Argon2id worker, the Recovery Phrase, the device identity and PRF; (4) TOTP
and the password generator. Then `docs/record-content.md` vectors, `packages/vault`,
`packages/storage` and `apps/web`.

### `packages/crypto`

- [x] Async libsodium initialization and RNG
- [x] Opaque key handles registered in a keyring that lock wipes; any use after the wipe throws (CRYPTO-INV-010)
- [x] Binary AAD serialization with test vectors (D10)
- [x] AEAD envelope (XChaCha20-Poly1305) with mandatory AAD
- [x] Record envelope codec (strict CBOR, re-encode check) and the `crypto-spec.md` §9.5 verification, reproducing every vector and rejecting every negative one at its `expectedStep`
- [x] Generation of master key, vault key (with `keyEpoch`) and record keys (D18)
- [x] Key wrap and unwrap with AAD (D8)
- [x] Device KEK derivation with Argon2id in a Web Worker and local calibration (D9, D166)
- [x] Recovery KEK generation and derivation with `crypto_kdf`, used only through subkeys (D2); recovery keyslot keypair from a subkey (D16)
- [x] Recovery phrase generation with `@scure/bip39` (encoding only, not wallet usage)
- [x] Device X25519 identity generation; `deviceId` = BLAKE2b-128 of the public key (D19)
- [x] WebAuthn PRF wrapping (optional, detected at runtime), with user verification required and assertions without it rejected (D75); the browser calls and the runtime detection are the `apps/web` PRF unlock task
- [x] Record content padded with `sodium_pad` to 256-byte blocks before encryption; invalid padding rejected after authentication (D92)
- [x] Record size cap of 1 MiB of plaintext content: larger writes refused, oversized ciphertext rejected before decryption (D129); item cap leaving room for an Item Version of a trashed state (D139, D143); a received Item or Item Version above the item cap rejected after decryption (D144)
- [x] TOTP codes with WebCrypto HMAC (SHA1, SHA256, SHA512), `otpauth://` parser copied from BlindPass, RFC 6238 test vectors (D127)
- [x] Password generator: random characters or BIP39-English passphrase via `randombytes_uniform`, entropy shown, nothing persisted, defaults 20 characters or 6 words and minimums 12 or 4 (D128), characters drawn from the union of the selected sets (D138)

### `packages/vault`

- [x] `docs/record-content.md` vectors: item, folder, device and Local Config content added to `tests/vectors/generate.py` (D165)
- [x] HLC: issue, compare, receive rule and HLC state (D19, D62, D109, D163); CRYPTO-INV-020
- [x] Vault session over a `RecordStore` interface: keys, HLC, decrypted state loaded at unlock, domain operations (D163)
- [x] Content validators: unknown or invalid content makes an Item or Item Version read-only; Folder and Device keep unknown keys and fail verification on an invalid known value (D52, D59, D165)
- [x] Item Version on every edit, move, trash and restore; 20 kept per item; saving unchanged content writes nothing (D6, D165)
- [x] Automatic purge 30 days after the tombstone's HLC, at unlock and periodically while unlocked, with an injectable clock (D7, D27, D94)
- [x] Item model with typed fields (list in overview, section 6 "Data model")
- [x] Factory templates as versioned code definitions; items store `templateId` and `templateVersion` (D20)
- [x] Folder record with encrypted name and `parentId` (D14)
- [x] Item `folderId` (optional; absent = vault root); tags inside the encrypted content
- [x] Tree derivation at read time: cycle rule, orphan rule, alphabetical order (D14)
- [x] Folder deletion sends the subtree and its items to the trash with one `trashOperationId`; restore from the trash brings back exactly those records (D14)
- [x] Record header (`recordFormatVersion, recordType, recordId, hlc, deleted, keyEpoch`) for every record type (D18, D32)
- [x] Tombstone and version representation; deterministic keyed `versionId` (D6)

### `packages/storage`

- [x] Versioned IndexedDB schema with migrations: `records` keyed by `[recordType, recordId]` and `localConfig` (D158, `architecture.md`)
- [x] Local Config format version; an unknown version refuses unlock (D164)
- [x] API that only accepts encrypted records (distinct TypeScript type)
- [x] Local Config persistence (KEK salt, parameters, wrapped master key); everything not needed for unlock encrypted under the Local Config subkey (D58, CRYPTO-INV-019); every local wrap bound to `vaultId` and `localConfigId` (D121, CRYPTO-INV-023)
- [x] `navigator.storage.persist()` and `estimate()`
- [x] Single active app window through an exclusive Web Lock, with take-over (D51)
- [x] IndexedDB database and Web Lock named by `vaultId`, Local Config in that database (D79, D82)
- [x] A database counts as a vault only once its Local Config is committed; startup deletes databases without one, and a database replaced by another committed one (D89)

### `apps/web` (minimal)

- [x] Layout system: mobile, tablet and desktop shells selected by viewport width, sharing one domain layer (D15)
- [x] In-memory navigation with no router and no vault identifier in the URL or history (D167)
- [x] UI copy in `en` and `pt-BR`; template role names localized (D165)
- [x] Create vault, local password with zxcvbn at score 4 (D71), unlock, lock; Phase 1 banner (no Recovery Phrase)
- [x] Change the local password, requiring the current one (D168)
- [x] WebAuthn PRF unlock: setup in settings with the synced-passkey notice (D84), unlock, assertion without user verification rejected (D75)
- [x] Item CRUD with templates
- [x] Duplicate item: new item in the same folder with the current content, a localized " (copy)" title suffix (D169), a new ID and no history; the item-history view states that old values stay until the original is trashed and purged (D135); blocked for an item from a newer app version, not offered in the trash (D140)
- [x] Records in the trash allow only restore from the trash and purge; restoring a version of a trashed state drops `trashOperationId` (D143)
- [x] Folder tree: create, rename, move, delete; move items between folders and the root
- [x] Secret fields masked by default
- [x] Search over decrypted state in memory only, never over `secret`, TOTP or seed-phrase values, index cleared on lock (D132)
- [x] TOTP field: TOTP secret masked, current code shown, copy with clipboard clear (D127)
- [x] Configurable auto-lock that clears state and keys on lock

### Gate A

- [x] Encrypt/decrypt tests for every record type
- [x] Tampered ciphertext, invalid tag, swapped AAD and wrong `keyEpoch` are rejected
- [x] A record with an unknown or edited `recordFormatVersion` is rejected (D32)
- [x] An edited header (`hlc`, `deleted`), a forged tombstone and older ciphertext replayed under a newer `hlc` are rejected (D21)
- [x] Test that substituting one item's ciphertext for another's fails
- [x] Wrong password fails without leaking information
- [x] Inspecting IndexedDB after use finds no plaintext content or keys (CRYPTO-INV-001, 003)
- [x] After locking, no cryptographic operation works without a new unlock (CRYPTO-INV-010)
- [x] Logs contain no keys or secrets (CRYPTO-INV-005)
- [x] Changing the local password re-wraps the master key without changing records
- [x] Playwright runs the core flows (unlock, CRUD, lock) at mobile, tablet and desktop widths
- [x] Tree tests: an item is never shown in two places; cycles and orphans are resolved by the D14 rules (property tests over random trees)
- [x] Folder names and `parentId` never appear in cleartext metadata
- [x] Content tests: each rule of `record-content.md` §2 makes an item read-only; a Folder or Device record keeps unknown keys through rename, move and trash
- [x] PRF unlock rejects an assertion without user verification, in Playwright with Chromium's virtual authenticator (CRYPTO-INV-021)
- [x] Load test: unlock with 2,000 items × 20 versions; time recorded in `architecture.md`

---

## Phase 2 — Backup and recovery

**Goal:** recover the vault from a file, even after losing all local storage.

### Tasks

- [x] `docs/backup-format.md`: magic, version, parameters (fixed export `opslimit` and accepted Argon2id range, D78), keyslots and payload (D3)
- [x] `packages/backup`: `.bvault` serialization with secretstream
- [x] Recovery phrase keyslot (mandatory) and export password keyslot via Argon2id (optional); export password strength check at an estimated 10^14 guesses, with a generated 6-word passphrase offered (D134) and warning that it yields the Master Key (D36)
- [x] Recovery Envelope record with recovery keyslot public key and `phraseId` (D2, D16)
- [x] Recovery keyslot as `crypto_box_seal` of the file key, created without the phrase (D16)
- [x] "Check Recovery Phrase" while unlocked
- [x] Export and restore with version and integrity validation
- [x] Fresh restore, committed in one storage transaction (D33); records beyond the future-clock bound are accepted and read-only until within the bound (D39)
- [x] Restore with merge into an existing vault (LWW by HLC; reused later by sync), only when `vaultId` matches (D13)
- [x] Restoring a different vault requires explicitly replacing the local one, after a warning; the new database commits before the old one is deleted (D89)
- [x] Forgotten local password recovery via recovery phrase
- [x] Recovery phrase regeneration replaces the envelope; UI shows it is not yet on other devices, prompts for a new backup, and backups show their `phraseId` (D2, D185)
- [x] Restored device writes no Device record; UI recommends re-admission with a non-retired device and offers to retire devices that no longer exist (D30)
- [x] Re-founding: new keys, phrase and identity, live items and folders re-encrypted, new vault committed to its own database before the old one is deleted (D28, D89); warning that trash and history are emptied, with an offer to restore from the trash first (D72)
- [x] UI: phrase display during onboarding, confirmation it was written down, last backup date, reminder every 30 days (D179, D188)

### Gate B

- [x] Create vault → backup → destroy local storage → restore → all records match
- [x] Restore with the recovery phrase and also with the export password
- [x] Truncated (no final tag, or data after it), tampered or unknown-version `.bvault` is rejected with a clear error (D95); header values shown before a keyslot opens are marked unverified
- [x] Wrong recovery phrase fails without leaking information
- [x] The phrase never appears in IndexedDB, `localStorage` or logs (CRYPTO-INV-006)
- [x] Regenerating the phrase does not change vault contents, and the new phrase restores the new backup
- [x] Backup merge preserves the losing version in history
- [x] Merging a backup with a different `vaultId` is rejected (D13)
- [x] Restore interrupted midway leaves storage untouched (D33)
- [x] A fresh restore of a backup whose HLCs are beyond the future-clock bound keeps every record, read-only until within the bound (D39)
- [x] Re-founding interrupted midway, or locked before its commit, leaves the old vault intact; interrupted after the new database commits, startup keeps only the new vault; afterwards old backups and old devices cannot open or sync with the new vault (D28, D89, D93)

---

## Phase 3 — PWA and application integrity

**Goal:** an installable, offline app with verifiable code and no silent updates.

### Tasks

- [x] PWA manifest and installation (D190)
- [x] Cache-first service worker with a versioned cache (D5, D190)
- [x] Update flow: asset bundles switched by the running service worker only after confirmation, version and manifest hash shown; changed `sw.js` detected and warned, locking the vault synchronously in the `updatefound` handler, with `registration.update()` whenever the app becomes visible (D63, D142, D162); all code and WebAssembly loaded before the first unlock, none afterwards (D142)
- [x] Reproducible build: `SOURCE_DATE_EPOCH`, deterministic Vite output, pinned Node and lockfile (D189, `docs/build.md`)
- [x] CI job that builds twice and compares the asset manifest hash (D189)
- [x] Choose and configure the dedicated custom domain for the official build (D90, D194)
- [x] Version and hash published on GitHub Releases; deployed to GitHub Pages under the dedicated custom domain only (D90, D194)
- [x] Startup warning when served under a sub-path of a `github.io` host (D90)
- [x] Strict CSP by `<meta>` starting from `default-src 'none'`, Trusted Types where supported, unlock refused while framed: the app does not open inside a frame (D83, D91, D193)
- [x] "About" screen with the version and hash of the running build (D192)
- [x] Self-hosting instructions, including the dedicated-origin requirement and that changing origin means backup and restore (D90, D195)
- [x] State UI: locked/unlocked, persistence status, last backup, storage warnings, in all three layouts (D196)
- [x] Layout polish per form factor: drill-down navigation on mobile, drawer on tablet, three panes and keyboard shortcuts on desktop (D15, D197)
- [x] Input adaptation via `pointer`/`hover` media queries (44 px touch targets, D197)
- [x] Full onboarding with three starts (create, pair, restore), making clear that no server can reset the vault; the pair start explains today's path until Phase 4 (D198)

### PWA Gate

- [x] Two builds of the same commit produce the same hash in CI
- [x] App works offline after installation (Playwright offline in Chromium and Firefox; WebKit through the cache test, since its offline emulation fails before the service worker, D190)
- [x] A new deploy does not replace the code without user confirmation (Playwright test, D191)
- [x] The hash shown in the app matches the one published in the release (the release workflow checks the served manifest against the release, and `about.spec.ts` the shown hash against the served manifest, D192, D194)
- [x] Self-hosting tested on another static host (nginx and Caddy in CI, with the configurations of `deploy/`, D195)
- [x] Visual and flow tests pass at all three layout widths, including resizing across breakpoints without losing state (structural checks in `layout.spec.ts`, D197)
- [x] Secrets are masked by default and lock state is visible in every layout (`layout.spec.ts`, D197)

---

## Phase 4 — Pairing

**Goal:** add a second device without trusting a server, resisting MITM.

### Tasks

- [x] `docs/pairing-protocol.md`: messages, prologue, SAS derivation and length, brute-force analysis and commitment in copy/paste mode, versioning (D199)
- [x] Transport abstraction in `packages/sync` (real WebRTC and an in-memory transport for tests)
- [x] QR payload encoding/decoding in base45 and SDP reconstruction (D4)
- [x] `Noise_XX` handshake integration with the defined prologue (D1, D200)
- [x] SAS derivation and confirmation protocol: commitment, nonces, `confirmed`, `abort` and the timeouts of `pairing-protocol.md` §11 (D199, D201)
- [x] SAS display on both devices, with explicit confirmation, and a lock aborting the session (D201, D203)
- [x] Vault key material transferred over the Noise channel only after confirmation (D202)
- [x] New device initialization: local password and KEK before the handshake, display name sent with the acknowledgement, Device record written by A, records and Local Config persisted in one transaction after the first sync, commit acknowledgement (D30, D33)
- [x] Last completed sync per peer in Local Config, shown next to `registeredAt`; a pairing without commit acknowledgement shown as not completed (D34)
- [x] Retire a Device record: irreversible, confirmed, UI stating it is not revocation and pointing to re-founding (D30, D31)
- [x] Pairing only into a device without a vault, or replacing the locked vault from the unlock screen after the erase warning and an explicit confirmation; a failed pairing leaves it intact (D13, D150, D153, D183, D204)
- [x] Erase: the warning, the confirmation naming this device's Device record or saying it cannot while locked, the Web Lock held (§7, D41, D154, D183, D205)
- [x] The pair start of onboarding runs the pairing flow, and "Vault ready" after a pairing recommends a backup; the pairing recommendation after a creation or a restore offers it (§13.3, D198)
- [x] Pairing from an unregistered device writes both Device records; re-admission recommended when other non-retired devices exist (D141)
- [x] Re-admission of an unregistered device: SAS, mutual Master Key confirmation bound to the handshake hash, Device records written by the registered side (initiator if neither is), merge sync, no Master Key transfer (D22, D29, D35, D206, D207)
- [x] Camera QR scanning and copy/paste fallback (D203, D208)
- [x] Pairing session expiration; a lock on either device aborts the pairing (D93, D203)
- [x] LAN-only mode (no STUN): "same network only", per pairing (D203)
- [x] Configurable STUN list (D209)

### Gate C

- [x] Full pairing between two browsers (Playwright) and between iOS and Android (manual, recorded) (the browsers covered by `e2e/pairing.spec.ts` and `e2e/pairing-qr.spec.ts`; iPhone 14 installed app ↔ Galaxy A54 Chrome, QR by camera both ways, v0.3.0, D212)
    - [x] Measure A's wait for `committed` while B verifies and commits a large vault on a phone (D202, D203) (42,003 records from a Mac: 31 s on the iPhone, 70 s on the Galaxy until "Vault ready", A paired both times; the 60-second limit stands, D212)
- [x] Mismatched SAS aborts without transferring anything (CRYPTO-INV-011)
- [x] Replay of an old pairing session fails
- [x] A modified QR payload or SDP makes the handshake or SAS fail
- [x] A wrong identity is rejected
- [x] Pairing interrupted at any step before the commit, including a failed first sync, leaves the new device's storage empty (D33)
- [x] Duplicate pairing and expired sessions handled
- [x] A lock or hidden-app lock on either device aborts the pairing, leaving the joining device's storage empty (D93)
- [x] Pairing into a device that already holds a vault replaces it only after the user confirms; an interruption before the commit leaves it intact (D150, D153)
- [x] An unregistered device is re-admitted; re-admission with a different Master Key aborts before any Device record is written (D22, D29, CRYPTO-INV-014); the sync after it is in Gate D (D211)
- [x] No Device record is written outside vault creation, re-founding or a SAS-confirmed pairing or re-admission (CRYPTO-INV-007)
- [x] Official Noise test vectors pass in CI

---

## Phase 5 — Synchronization

**Goal:** registered devices converge safely without losing data in conflicts.

### Tasks

- [x] `docs/sync-protocol.md`: reconnection payload, messages, summaries, ordering, idempotency, versioning (§3 to §14, D213)
- [x] Transport-agnostic reconnection payload, encrypted to the peer with `Noise_K` (D12, D17, D214)
- [x] Keep payload delivery behind an interface so a mailbox transport (Nostr, MQTT) can be added after v1 without protocol changes (§4.4, D215)
- [x] Manual sync flow: start sync on both devices, exchange the reconnection payload by QR or copy/paste in both directions (§3, D216)
- [x] `Noise_KK` handshake with the registered identities (CRYPTO-INV-008, §5, D217)
- [x] End the session right after `Noise_KK` when the peer's Device record is retired; a retired Device record always beats a non-retired one in merge (D31, CRYPTO-INV-015, §6, D219)
- [x] End an open session when the peer's Device record becomes retired, after sending it that record, or when this device receives its own record as retired (D69, CRYPTO-INV-015, §6, D220)
- [x] Reject records in an unknown `recordFormatVersion` in sync, record it in Local Config, warn at export until cleared; abort a pairing before commit when its first full sync holds one (D68); a live transfer never clears it, a re-admission records it before it aborts, the warning names the peers, each dismissable for a device lost or retired (D115, D227)
- [x] Messages bound to the session (CRYPTO-INV-009, §11, D218)
- [x] HLC `(physicalMs, counter, deviceId)`: monotonic, no ties, canonical serialization, 24-hour future-clock bound (D19, D76); no new HLC issued while the device clock is behind its HLC state, the greatest HLC issued or accepted (D73, D109); the UI says when writing resumes, and offers the ways out (D149, D221)
- [x] Summary exchange and transfer of divergent records only; its own Device record received retired in a transfer ends the session after its commit, and a merged transfer checks the peer's record again (D69, D220); the merge issues no HLC and runs while the vault is read-only for a clock gone back (D73, D109, D221); §7 to §9, D222
- [x] Per-item LWW merge, with the losing version stored in history; a differing Item is sent both ways, so one sync leaves the loser on both devices (D6, D56, §1.3, §8, D223)
- [x] An Item Version is dropped for a purged item only once the whole transfer is merged, so a restore from the trash arriving with its versions keeps them (D137); the merge shared with the backup merge, run once per transfer
- [x] History pruned deterministically to the 20 greatest `(hlc, versionId)` per item (D6); the dropped-loser notice only for a state this device wrote (D70); one sync leaves both devices the same 20, the notice on the sync result
- [x] Tombstones synchronized and kept indefinitely; storage deletes nothing but Item Versions (D27, D224)
- [x] Trash with deterministic, automatic-only purge; no manual purge (D7, D94); the purge date from the tombstone's HLC, the same on both devices, and a tombstone past it purged on arrival, read-only vault included (D73)
- [x] Recovery Envelope synchronization; a device superseded by a concurrent regeneration warns the user, naming the superseded phrase and offering a new backup (D2, D145); the warning on the device whose own envelope lost, a later regeneration after a sync included, and the one-time notice elsewhere (D43, D185); an envelope changed under the held `phraseId` rejected and reported (D44)
- [x] Live push of changes while the DataChannel is open; session ends on close or lock; the session outlives Settings once both committed, with a bar in the vault, and the window opens at the summary (§10, D225)
- [x] Device rename: any Device record, its own included, by plain LWW, from Settings; blocked while the held record is beyond the future-clock bound or the vault is read-only (D74, D118)
- [x] UI: sync state and last successful sync date; only devices with a known Device record are offered as peers; the open sync on its peer's row, and the latest sync, with its time and peer, in This device (D34, D226)

### Gate D

- [x] Identical vaults, one-way and bidirectional changes converge
- [x] Concurrent edits: winner by HLC, loser stored in history
- [x] Delete vs. edit and edit vs. delete follow the rule; a newer edit restores
- [x] A stale device does not resurrect a deleted item
- [x] Concurrent moves creating a cycle produce the same tree on every device (D14)
- [x] Deleting a folder on one device while adding an item to it on another leaves the item visible at the root
- [x] A child received before its parent appears at the root, then moves under the parent when it arrives
- [x] Duplicate, out-of-order and repeated messages are idempotent
- [x] A corrupted record is rejected without affecting the others
- [x] An HLC timestamp beyond the future-clock bound is rejected, then accepted once within the bound (D19)
- [x] A Device rename and a Recovery Phrase regeneration are blocked while the held record is beyond the bound; retirement is not (D74)
- [x] An interrupted connection resumes without inconsistency
- [x] A peer without a registered identity cannot sync
- [x] A device re-admitted in Phase 4 then syncs (D22, D211)
- [x] A retired peer cannot sync, and a forged newer non-retired Device record, even one claiming another device's HLC, never un-retires it (D31, CRYPTO-INV-015)
- [x] A reconnection payload from an old session, or addressed to another device, is rejected
- [x] During a sync session, an edit on one device reaches the other without a new exchange
- [x] Locking the vault on either side ends the sync session
- [x] Simulation with 3 or more devices and injected failures, over the in-memory transport

---

## Phase 6 — Deployment on Cloudflare Pages

**Goal:** the official build is served by Cloudflare Pages at the same dedicated origin, with the security headers that `<meta>` alone cannot set.

### Tasks

- [x] Record the decision in the overview: Cloudflare Pages replaces GitHub Pages as the official host of `https://blindvault.allisson.dev`, the same origin, so no vault moves (D90); amends D90, D194 and D195 (D228)
- [x] Release workflow: the tag's single build uploaded by direct upload (`wrangler pages deploy`), never built by Cloudflare; the GitHub Release and the attestations unchanged, the post-deployment check following the redirect of `/index.html` to `/` (D194, D228); `wrangler` justified in `docs/architecture.md`; the release's attested archive is what goes live, and the check reads its origin from the environment (D230)
- [x] `_headers` generated from `apps/web/build/csp.ts`: the `<meta>` policy with `frame-ancestors 'none'`, `Referrer-Policy`, `X-Content-Type-Options`, `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, and `no-cache` outside `assets/`, with Pages' default `Access-Control-Allow-Origin: *` detached (D195, D228); a unit test requires its policy to be the build's, as for `deploy/`; the asset manifest leaves it out, since Pages does not serve it (D229)
- [x] No fallback to `index.html`: the build ships a `404.html`, so an unknown path answers 404 (D195, D229)
- [x] Zone settings that rewrite responses turned off (Rocket Loader, Email Obfuscation, automatic Web Analytics, minification, Automatic HTTPS Rewrites), recorded in `docs/deployment.md`; Server-Side Excludes stays on, inert (D230)
- [x] The `pages.dev` hostname and preview deployments redirected to the official origin or blocked, so the app is served at one origin only (D90); previews are behind Cloudflare Access, and the `pages.dev` redirect, an account Bulk Redirect without subdomains, came with the DNS move (D230)
- [x] API token with the account permission Cloudflare Pages Edit, the narrowest Cloudflare offers (D228, D230), held as a secret of the GitHub environment `cloudflare-pages`, which allows only `v*` tags
- [x] DNS of `blindvault.allisson.dev` moved to the Pages project; the GitHub Pages deployment and the `github-pages` environment removed

### Deploy Gate

- [x] A release tag deploys to Cloudflare Pages, and the post-deployment check finds the served `asset-manifest.txt` and `sw.js` equal to the release's (v0.5.0)
- [x] The served headers equal `_headers`, `frame-ancestors 'none'` and `Cross-Origin-Opener-Policy` included; on a 404 Pages serves `Cache-Control: no-store`, stricter than `no-cache` (`docs/deployment.md`)
- [x] An unknown path answers 404, not the app
- [x] The `pages.dev` hostname does not serve the app: it answers 301 to the official origin, and previews ask for Cloudflare Access
- [x] An installed copy served by GitHub Pages takes the Cloudflare build only after confirmation, and keeps its vault (D63, D191): v0.4.0 to v0.5.0 on the owner's device
- [x] No push to `main` and no manual run deploys anything: the release runs only on `v*` tags, with no `workflow_dispatch`, the `cloudflare-pages` environment admits only `v*` tags, and the project has no Git integration

---

## Phase 7 — User experience

**Goal:** the app gets its own visual identity and clearer flows, accessible on every layout, without hiding any security decision (section 13.5).

### Tasks

- [x] Record the UX decisions in the overview: design tokens, component set, motion rules (D231, section 13.7)
- [x] Design tokens in Tailwind (color, type, spacing, radius, elevation), light and dark themes; the theme preference stays in `localStorage` (D232)
- [x] Own components replacing the template's (buttons, fields, dialogs, lists, banners, notices), each with its hover, focus, disabled, error and loading states (D233)
- [x] Flow review: onboarding (create, restore, join), item creation and editing, pairing, re-admission and sync; fewer steps only where no security decision is lost, every warning still explicit (section 13.5) (D234)
- [x] Copy review against `GLOSSARY.md`, in every supported language (D235)
- [x] Microinteractions: loading states, transitions and copy feedback, in CSS, none under `prefers-reduced-motion` (D236)
- [x] Accessibility to WCAG 2.2 AA: contrast, visible focus, labels, screen reader and keyboard on every layout (D237)
- [x] Automated accessibility checks with `@axe-core/playwright` on every screen, justified in `docs/architecture.md` (D238)
- [x] Audit of every screen in a real browser (the T3 Code browser preview), at the three layout widths and in both themes: each finding recorded and fixed, or recorded with its reason to stay (D239)

### UX Gate

- [x] axe reports no violation on any screen, in both themes, at the three layout widths (D238, D240)
- [x] Every flow completes with the keyboard alone (`keyboard.spec.ts`, D240), and reads as it should to a screen reader: the accessibility tree of each screen of the main flow (`screen-reader.spec.ts`, D241)
- [x] Every security warning and confirmation is still shown and still asserted by the tests (the exact text in the e2e specs, or in `warnings.test.ts` for what only a forged input or a race reaches)
- [x] Under `prefers-reduced-motion`, no animation runs (`motion.spec.ts` through a held press, a copy and a dialog; the class guard and the busy spinner in `contrast.test.ts`, D236)
- [x] Visual and flow tests pass at the three layout widths, including resizing across breakpoints without losing state (`layout.spec.ts`, D197)

---

## Phase 7b — Essential UX

**Goal:** the list and the item detail carry the information and finish of BlindPass's essentials, within section 13.7, with no new dependency and no security decision hidden (D244). Runs before the Security Gate of Phase 8: the final review checks the UI that ships.

### Tasks

- [x] Record the scope and what stays out (D244), and the list-row invariant (CRYPTO-INV-024)
- [x] HTML prototype of the list, detail, TOTP, editor, feedback and empty states, approved before any code (D244)
- [x] Icons and navigation: more copied Lucide icons, phone footer with icons, "+" and the overflow menu on a phone, type filter, counts per folder and per type (D245)
- [x] List row: avatar (with its six color pairs in the tokens and the contrast test), subtitle from non-secret fields, Copy for the password, grouping by first letter on a phone (D246)
- [x] Item detail: header with avatar and chips, fields in sections inside cards, icon and text on secret buttons, the "…" menu, the seed-phrase grid (D247)
- [x] TOTP ring, stepping once a second with no transition (D248)
- [x] Password strength on item secrets: meter in the editor, Weak badge on the detail, never blocking a save (D249)
- [x] Feedback: toast region, bottom sheet on a phone, empty-vault checklist, error boundary that locks the vault (D250)
- [x] Keyboard: list movement, search to list, Esc, Ctrl/⌘+Enter; generator length slider (D251)
- [x] Release v0.7.0 for another hands-on test
- [x] Settings pages: an index in groups, each row opening its page (D252)
- [x] A wizard for pairing, joining, re-admission and sync: one step at a time, what to do on the other device (D253)
- [x] The same wizard on the other step flows: create, restore, reset the password, regenerate the phrase, re-found, merge, import (D253)
- [x] Release v0.7.1 for another hands-on test
- [x] Capture every v0.7.1 screen and approve an HTML prototype of the layout and presentation changes (`docs/prototypes/phase-7b-layout.html`, D254)
- [x] Notices: the Preview badge, the storage warning on one line with Details, the backup reminder at the top of the list, a neutral lock badge (D254)
- [x] Lists: folders and types as pills opening a bottom sheet on a phone, the toast above the bottom navigation (D254)
- [x] Item detail and editor: the header bar, divided field rows, icon buttons on non-secret fields, the fixed Cancel and Save bar, the generator in a dialog or bottom sheet (D254)
- [x] Show and Hide on every password field, masked again on submit, on a screen change and on lock (D254)
- [x] Settings inside the vault frame on tablet and desktop; Devices with the Pair and Re-admit cards (D254)
- [x] Wizards on a screen of their own: "Next:", Cancel's place, the fixed action on a phone, the file drop area with Continue (D254)
- [x] Type scale and spacing within D231 (D254)
- [x] Release v0.7.2 for another hands-on test

### Essential UX Gate

- [x] axe, `keyboard.spec.ts` and `screen-reader.spec.ts` cover every new screen and control (rich row, "…" menu, toast, bottom sheet, TOTP ring, new shortcuts) at the three widths, in both themes and the three browsers
- [x] Under `prefers-reduced-motion`, the TOTP ring and the toast run no animation (`motion.spec.ts`)
- [x] CRYPTO-INV-024: a negative test puts every field type in an item and finds no `secret`, `totp` or `seed-phrase` value in the row's DOM
- [x] Copying from the row clears the clipboard as copying from the detail does (D54, D151)
- [x] The error boundary locks the vault and clears plaintext state before its failure screen
- [x] Audit of every new screen in a real browser at the three widths and in both themes, as in D239 (D256)
- [x] The owner approves v0.7.2 after a hands-on test
- [x] Release v0.7.3 with the audit's fixes, before Phase 8 (D256)

---

## Phase 8 — Import and final review

**Goal:** Import from BlindPass and other password managers, and security validation of the PWA (D275).

### Tasks

- [x] `docs/blindpass-format.md`: BlindPass export format (plaintext `.json`, encrypted `.blindpass`) (D123)
- [x] Justify `fflate` in `docs/architecture.md` (D125)
- [x] Copy and adapt the BlindPass parsers into `packages/vault`: BlindPass, Chrome, LastPass, Apple Passwords, KeePassXC, Bitwarden, Proton Pass, 1Password, Dashlane (D123)
- [x] `.blindpass` export decryption in `packages/crypto` with BlindPass's fixed Argon2id parameters and `crypto_secretbox` (D125, D126)
- [x] Mapping: TOTP as a field, unknown categories as Secure Notes, secret-looking keys as `secret` fields, dropped attachments named in notes (D124); `otpauth://` URIs as `totp` fields whatever their key, bare base32 values only under TOTP-looking keys (D131, D133)
- [x] Import flow: plaintext-export warning, 100 MB file cap (D130), preview counting items above the item cap (D129, D139), landing folder, one-transaction commit, lock abort, delete-the-file reminder (D123, D125); encrypted Bitwarden and Proton Pass exports rejected with a message to export unencrypted (D146)
- [x] Import tests per format with valid, malformed and oversized input (section 18)
- [x] Publish the spec and protocol docs and request community review (ideally starting in Phase 4)
- [x] Dependency review
- [x] Threat-model review against what was implemented (D243)
- [x] User documentation: limitations (memory zeroization, revocation, TOFU, old backups and old phrase, permanent loss), in `docs/limitations.md`
- [x] Measure LAN-only on real devices when both sides send only mDNS names (copy/paste pairing with no camera, reconnection), and revise D161 with the result (moved from Phase 4, D212, then from Phase 5; not measured, D259)

### Security Gate

- [x] Cryptographic and protocol review: moved to the Release Gate, one external review of the whole app (D276)
- [x] Every invariant in `security-invariants.md` has an associated passing test
- [x] Reproducible build validated on the release candidate
- [x] Browser matrix tested and recorded (without a manual run, D257)
- [x] Recovery scenarios tested:
    - [x] Destroy A, continue with B
    - [x] Destroy A and B, restore `.bvault` with the recovery phrase
    - [x] Forgotten local password, recover with the phrase

---

## Phase 9 — Attachments

**Goal:** Attachments in items, synced and backed up, before the extension and the Android app start from the final formats, with less memory held by an unlocked vault (D273, D275, D277, D278, D279).

### Tasks

- [x] Memory of the unlocked vault (D277): benchmark in `tests/memory/`, measured, budget recorded
- [x] Item Versions verified in the background after unlock and held as summaries, within the budget of D277
- [x] Items held as summaries: not needed, items hold 24 MiB of the 577 MiB of 10,000 items with their versions (D277)
- [x] `docs/attachments.md` (D278, D279), with `record-content.md`, `sync-protocol.md`, `pairing-protocol.md` and `backup-format.md` version 2 updated
- [x] `packages/crypto`: the blob stream
- [x] `packages/vault`: the `attachment` field type
- [x] `packages/storage`: the `blobs` object store
- [x] `packages/vault`: blob collection, on the `blobs` object store
- [x] `packages/sync`: protocol version 2 and the blob phase, in sync, pairing and re-admission (D279)
- [x] `packages/backup`: format version 2, export in parts, restore in two passes
- [x] UI: add, view and download attachments

### Attachments Gate

- [x] A blob that does not match the hash in its field is refused, on sync and on restore
- [x] Two devices end a sync, and a pairing, holding the same blobs, and a blob no record cites is removed
- [x] A `.bvault` with blobs restores them, and a `.bvault` of the previous format version still restores
- [x] `security-invariants.md` and `threat-model.md` updated for attachments (CRYPTO-INV-025, D280)

---

## Phase 10 — Extension and Android

**Goal:** The browser extension, stored passkeys and the Android app, in this order, and the review that releases v1.0 (D267 to D272, D274, D275).

### Tasks

- [x] Spike (D272, D281): WebAuthn interception from the MAIN world up to a signature a site accepts (Chrome, Firefox), the session host's lifetime (offscreen document, Firefox's event page), WebAuthn PRF from an extension origin, libsodium WASM under the MV3 CSP, the unmodified `apps/web` build in the extension and in an Android WebView, WebRTC, storage and the clipboard in both, the Keystore with BiometricPrompt; results recorded as decisions
- [x] `docs/extension.md`, then the extension (Chromium, Firefox) with password autofill and the version lock (D267, D270)
- [x] Stored passkeys in the extension: `passkey` field type, ES256 and EdDSA, flags, history notice (D268)
- [x] `docs/android.md`, then the Android app: WebView shell, Keystore KEK, pairing and sync, reproducible APK off the Play Store, `io.github.allisson.blindvault` registered for Google's developer verification (D269, D270, D271, D274; first signed APK in v1.0.0-rc.3, checked by hand on the A54 in `browser-matrix.md`, D300)
- [x] Passkeys and autofill on Android: credential provider, autofill service, `assetlinks.json` binding (D269; D301 to D304, checked by hand on the A54 in `browser-matrix.md`)
- [x] Review of every screen of the web app in a real browser, as in D239 and D256, the screens Phase 9 and Phase 10 added included (attachments, stored passkeys), at 375, 800 and 1280 px in the light and dark themes; bugs fixed and improvements applied, recorded as a decision (D312)
- [x] Review of every screen of the extension in Chrome and Firefox (the popup, filling, the passkey confirmation window, pairing and unlock), in both themes; bugs fixed and improvements applied, recorded as a decision (D313, Chrome only; the Firefox review skipped)
- [x] Review of every screen of the Android app on the A54 (the shell, the biometric unlock, the credential provider and autofill on other apps and browsers, pairing), in both themes; bugs fixed and improvements applied, recorded as a decision (D314)
- [x] Visual pass over the existing screens from the UX prototypes (D315)

### Extension and Android Gate

- [x] Every task above done; the store listing moved to the Release, after Phase 11 (D316)

---

## Phase 11 — New UX

**Goal:** the app, the extension and the Android shell take the UX prototype as faithfully as the security rules allow (D316). Runs before the Release: the external review and the store listings see the UI that ships.

### Tasks

- [x] Record the scope and every departure from the prototype in the overview (D316), amending §13 and the decisions it names
- [x] Freeze the prototype in `docs/prototypes/phase-11/`: a PNG of each artboard in both themes (the reference), the `.dc.html` sources, a `README.md` mapping each artboard to its task
- [x] Draw in the canvas the screens the prototype lacks, approved before their code: trash, folders, first steps; merge, regenerate, re-found and erase wizards; import format and preview; restore steps 2 and 3; replace from unlock; install, update, other-window and error screens; the vault notices; retired list, STUN editor; generator in words mode; attachments, TOTP editing, version restore; toasts and bottom sheets; tablet at 800 px; Android biometric unlock, provider window, About; passkey requests from a cross-origin frame, ended, or with no passkey
- [x] Tokens and fonts: neutrals, accents, radii, heights and shadows in `index.css`; Instrument Sans and IBM Plex Mono self-hosted with their OFL notice, justified in `docs/architecture.md`; `font-src 'self'` in `build/csp.ts`, Caddy, nginx and the extension manifest, the Android CSP test checked; precache and asset manifest; contrast test passing
- [x] Shell: sidebar (items, trash, folders, Devices, Settings, status card with the lock state, live sync, last backup, Lock now, notices in a warning tone); four-tab bottom bar on a phone with the status line above the list; unlocked state always visible, storage warning not dismissable
- [x] Start, unlock and create: three option cards; Can't unlock? kept after a wrong password, no device name while locked; Back to the phrase; the word counter; Vault ready's new order
- [x] Vault and items: desktop list and detail with type chips and labelled Copy on non-secret fields; phone list with pills and sync line; detail, TOTP card, history, template picker with descriptions and import link, editor and generator; secret Show and Copy with text; copy toast per D54; row Copy per D246
- [x] Devices: the main screen with three cards, list, badges, End, More actions, Retire, one-device state; pairing in four steps on both sides, Rename on the holder's last step, Vault received; reconnect and three-step sync; pairing error screens with their action
- [x] Settings: the grouped index with values (Preferences, Security, Data, Risk zone, About), each page, Backup with Merge, the Risk zone page
- [x] Extension, Chrome and Firefox: popup, passkey window, vault tab welcome, version lock, Settings → Passkeys with the shortcut row, same-computer pairing panel; labelled copy and Lock (D313); shortcut copy per D283
- [x] Android: shell, biometric unlock and provider window in the new language on the A54
- [x] Copy: pt-BR and en in `messages.ts`, the glossary's pt-BR terms through the catalogs, e2e specs and `warnings.test.ts`; the facts the prototype gets wrong corrected
- [x] Release v1.0.0-rc.6 for a hands-on test
- [x] Audit every screen at 375, 800 and 1280 px in both themes, the extension in Chrome and Firefox, the Android app on the A54, as in D312–D314: each finding fixed or recorded with its reason to stay (D318, D319, D320)
- [x] Release v1.0.0-rc.7 with the audit's fixes

### New UX Gate

- [x] axe reports no violation on any screen in both themes at the three widths, the extension and the Android shell included
- [x] `keyboard.spec.ts`, `screen-reader.spec.ts`, `motion.spec.ts` and `layout.spec.ts` cover every new screen and control (sidebar, status card, bottom bar, Devices, pairing error screens)
- [x] Every security warning and confirmation still shown and asserted (exact text in the e2e specs or `warnings.test.ts`); the unlocked state visible on every vault screen; the storage warning not dismissable
- [x] CRYPTO-INV-024 and clipboard clearing (D54, D151) still asserted on the new rows and toasts
- [x] No request leaves for a font; the reproducible build covers the font files
- [x] The owner approves rc.6 after a hands-on test and rc.7 after the audit

---

## Release — v1.0

### Tasks

- [x] The extension in the Chrome Web Store and listed on AMO (D270): a hosted privacy policy (nothing collected, the vault local and encrypted, STUN sees the IP), a 128×128 icon in the manifest, store screenshots of the new popup and the passkey confirmation window, the listing texts (single purpose, each permission's justification, data-use disclosures, reviewer notes on `<all_urls>` and the MAIN-world script), AMO's source package with build instructions for Node 26.13 and pnpm through corepack, and the publisher accounts with 2FA and the Web Store's trader declaration; after the first upload, the served CRX and XPI checked against `asset-manifest.txt` (`extension.md` §8), and decisions on how that check treats a rewritten `manifest.json` and on the Web Store's verified CRX uploads. Prepared in D330: `PRIVACY.md`, the 128×128 icon, the images in `docs/store/`, the texts in `docs/store-listing.md`, verified uploads decided and `sign-crx.sh`; the publisher accounts created, with 2FA and the trader declaration; the CRX key generated offline and its public key pinned in `apps/extension/build/crx-public-key.pem`; done for v1.0.0: the uploads, the opt-in with that public key (the Package tab's verified-upload key, read on 2026-12-12, is the pinned file byte for byte), and the served packages checked (D343, D344)
- [x] Import of attachments and passkeys (D321), each source only after a real export of a test account is its fixture: Bitwarden passkeys, Proton Pass passkeys (D324, ahead of its attachments, which Proton Free does not have), Bitwarden attachments, 1Password Documents and its other attachments (D325), Proton Pass attachments from its public export code, with no Pass Plus account (D327); what is not imported named in the notes and counted in the preview by reason; CRYPTO-INV-030 tested
- [x] Release v1.0.0-rc.8 with the import of D321, before the external review
- [x] BlindPass import removed (D328): the source, its `.json` and `.blindpass` parsers, the `.blindpass` decryption and `crypto_secretbox` in `packages/crypto`, the `SENSITIVE` Argon2id operation of the KDF worker, the passphrase step and its messages, and `blindpass-format.md`; the overview, `crypto-spec.md`, `threat-model.md`, `security-invariants.md`, `review-brief.md`, `architecture.md`, `AGENTS.md`, `GLOSSARY.md` and the README updated, the history kept
- [x] Release v1.0.0-rc.9 without the BlindPass import (D328), before the external review
- [x] README rewritten from the plain-language explainer: what BlindVault is and how it works (no data server, encryption before storage, the key chain, pairing with the six digits, a full copy on every device, recovery with the 24 words), the features, the building blocks, and more screenshots of the current app, retaken by `readme-screenshots.spec.ts` with Devices, Settings, Backup, the import's preview and the tablet layout
- [x] New app icon (D329): the header's shield and check on zinc-900, drawn by `icons.py` into the web and extension icons and by the Android adaptive icon
- [x] Release v1.0.0-rc.10 with the new app icon (D329) and the rewritten README, before the external review
- [x] Release v1.0.0-rc.11 with the compact popup of the extension (D331) and its store listings prepared (D330), before the external review
- [x] Hybrid post-quantum key exchange decided (D337), before the external review
- [x] D337 specified: `crypto-spec.md` (X-Wing, the `psk` derivations and labels, the sync PSK and keyslot subkeys, the new keyslot), `pairing-protocol.md` version 3, `sync-protocol.md` version 3 (`Noise_XKpsk3`, `Noise_Kpsk0`), `backup-format.md` (keyslot and format version 3), `threat-model.md`, `security-invariants.md` (CRYPTO-INV-031, 032), the test-only Python dependency in `architecture.md`, and `GLOSSARY.md`
- [x] The `psk` token in the copied Noise, gated by the cacophony vectors of `Noise_XXpsk3`, `Noise_XKpsk3` and `Noise_Kpsk0` and by `tests/vectors/noise.py`
- [x] X-Wing in `packages/crypto`, gated by its specification's vectors and an independent Python implementation, with negative tests (altered ciphertext, wrong public key, wrong sizes)
- [x] Pairing and re-admission at version 3, sync and reconnection at version 3, with no fallback to version 2
- [x] The X-Wing recovery keyslot in a new `.bvault` format version: new envelopes with an X-Wing key, Check Recovery Phrase for both kinds, Settings recommending a regeneration for an envelope from before D337, the frozen backups of earlier versions still restoring (D310)
- [x] The claim of D337 in the README, the About screen and the store listings, with what it does not cover
- [x] Release v1.0.0-rc.12 with D337, before the external review
- [x] A notice in the extension when the vault holds passkeys and Settings › Passkeys is off, with a button that opens the switch (`extension.md` §7.1: off by default, so a site's passkey request goes to the browser with no sign of BlindVault): where it lives, whether it can be dismissed and its copy in en and pt-BR decided in a new decision first; the permission still requested only on the switch's click, and the switch still off by default. Decided in D338: in the vault's notices, with "Not now" until the next lock, and one line in the passkey's card
- [x] Release v1.0.0-rc.13 with the notice of D338, before the external review
- [x] v1.0 without waiting for an independent review: decided in D339 (issue #167 stays open for one after v1)
- [x] Fourth internal review of the whole app at v1.0.0-rc.13 (#167, D339): findings PQ-01 to AD-02 resolved and recorded in `review-brief.md`; the post-quantum claim's exclusions of D340 in the README, the About screen and the store listings
- [x] v1.0.0 no longer a preview, decided in D342: a vault and its backups open in every later release, and the Preview badge and its note removed
- [x] Release v1.0.0

### Release Gate → v1.0

- [x] Cryptographic and protocol review of the whole app (the PWA, attachments, the extension, stored passkeys and the Android app) complete, findings resolved: internal, at v1.0.0-rc.13, not independent (D276, D339)
- [x] Every invariant in `security-invariants.md` has an associated passing test, the new ones included
- [x] Reproducible build validated on the release candidate for the PWA, the extension and the APK (v1.0.0-rc.4, `build.md`)
- [x] `threat-model.md`: the planned entries of attachments, the extension and Android reviewed against what was implemented

### After the v1.0.0 release

- [x] A `.bvault` exported by the published v1.0.0 app frozen in `tests/fixtures/backups`, with its manifest, restored by `tests/frozen-backups.test.ts` with the phrase and the export password (D310); one of v1.0.0-rc.4 too. Out of the Release Gate, since it needs the published v1.0.0 (D339)

---

## Phase 12 — Automatic sync

**Goal:** devices that have the vault open at the same time sync with each other through a relay the user chooses, with no code exchanged by hand (D12, D348, D349). Off by default, no official instance; ships in a v1.x release under the compatibility of D342.

### Tasks

- [x] How the CSP's `connect-src 'self'` lets the app reach the relays the user configures, in Caddy, nginx, `_headers` and the extension, decided in a new decision first (D348, D350)
- [x] `@noble/curves` (secp256k1 Schnorr, for Nostr) justified in `docs/architecture.md` and explicitly approved as a security-sensitive dependency (D348, D350)
- [x] `sync-protocol.md`: the mailbox interface and each adapter's wire format (the Nostr event and its tags, the MQTT topic), the relay settings in Local Config and their format version (D164), before any code (D351)
- [x] `K_relayTopic` (`bvmaster`, ID 6) and the relay topic in `packages/crypto`, with a vector in `crypto-v1.json` (`crypto-spec.md` §5, D349)
- [x] Mailbox interface in `packages/sync`, with an in-memory mailbox for the protocol tests (D215)
- [x] Nostr adapter: ephemeral events to several relays at once, only events received after `EOSE`, a fresh key per event (D348)
- [x] MQTT adapter: 3.1.1 over WSS, QoS 0, no retain (D348)
- [x] The mesh: one sync session per peer at once, offers on coming online, crossing offers kept by the smaller `deviceId`, trial decryption under every held Device record with the cap on refused payloads, forwarding of what a merge wrote, reconnection after a closed channel; a manual sync, a pairing or a re-admission ending every automatic session (§3, §4.4, §10, §12, D349)
- [x] UI: the relay page in Settings (relays, the switch, off by default), the bar naming every connected peer with End, the sync result adding up every session; copy in en and pt-BR with the glossary's terms (Automatic sync, Relay, Peer) (D355)
- [x] `threat-model.md`: the relay entry (the fixed topic linking a vault's traffic, a flood, a relay that drops, delays or replays), and `security-invariants.md` for any invariant the mesh adds
- [x] Review of the new screens in the PWA, the extension in Chrome and Firefox, and the Android app on the A54, in both themes, as in D312–D314 (D356)
- [x] Release v1.3.0 with automatic sync

### Automatic Sync Gate

- [x] A PWA, the extension and the Android app open at the same time converge with no code exchanged by hand
- [x] Every test named in D349 passes, the three-context Playwright run in Chromium, Firefox and WebKit included
- [x] With the relay off, no request leaves for any relay
- [x] Only the topic and opaque payloads reach a relay: no vault data, key or identity in the clear
- [x] A relay that drops, delays, replays, injects or floods only delays sync, never authenticates a device or changes a record
- [x] The reproducible build covers the new dependency

---

## Phase 13 — Recovery and everyday use

**Goal:** the user knows what is left if this device is lost, finds the passwords worth changing, reaches the items they use most, and reads Devices at a glance, within the identity of D316 and with no format change (D361). Ships in a v1.x release under the compatibility of D342.

### Tasks

- [x] Record the scope and what stays out in the overview (D361), amending D244, and the terms in `GLOSSARY.md`: Favorite, Password health, Repeated password, Recovery
- [x] Approve the 18 screens of the Design canvas "BlindVault: UX da Phase 13", in both themes, and freeze them in `docs/prototypes/phase-13/` as in Phase 11: a PNG of each artboard in both themes, the `.dc.html` sources and a `README.md` mapping each artboard to its task
- [x] Measure the strength estimate over a large vault on a phone, before the Password health screen fixes how it shows progress
  - Measured on a Galaxy A54 (Android 16, Chrome 159) over 1,000 synthetic passwords (40% word and year, 50% random of 20 characters, 10% passphrases), the dictionaries set once: 20 s, 20 ms each on average. Headless Chromium on an Apple M1 takes 7 s. The screen needs progress.
  - `estimator` sets the dictionaries again on every call: 32 ms each on the phone, more than the estimate itself. A pass over the vault sets them once.
  - One long password blocks its thread: 0.2 s on the phone for 64 random characters, 2.5 to 2.7 s for 256. Yielding between passwords is not enough to keep the UI responsive.
  - Rating only the first 12 or 16 characters is rejected: it missed 103 and 111 of 266 weak passwords made of a repeated word.
- [x] Favorites: the reserved tag `★` in `record-content.md`, the star on the detail, the section and the filter in the list, the popup's order; bulk tag actions and the tag editor keep it (D361)
- [x] Sort by name or by last change, the choice kept in `localStorage`
- [x] Recovery: the screen, its three headlines, and its ways in from the status card, the phone's status line and Settings › Data
- [x] Password health: the screen in Settings › Security, its worker with the progress it reports (D362), and the Repeated badge on the detail
- [x] Devices: the list first, Pair as the one primary action, the automatic sync card, Re-admit below
- [x] Copy in en and pt-BR with the glossary's terms; section 13 of the overview amended with each screen
- [x] The negative tests of CRYPTO-INV-035 (D362), and any other new invariant in `security-invariants.md`
- [x] Audit of every new or changed screen at 375, 800 and 1280 px in both themes, the extension in Chrome and Firefox, and the Android app, as in D312–D314 (D364)
- [x] README screenshots retaken, without the Preview badge removed in D342
- [x] Release v1.4.0 for a hands-on test
- [x] Record the frame of the canvas, and what stays different from it, in the overview (D365) and in the prototype's `README.md`
- [x] Contact sheets of the three audits fail when a run or an artboard is missing (D365)
- [x] The canvas's frame on desktop and tablet: titles, margins, sidebar, list column, tablet header (D365)
- [x] The canvas's frame on a phone: no bar over the title, Lock fixed, the bottom bar on every screen but a wizard and the item editor (D365)
- [x] Audit again in both themes, the extension in Chrome and Firefox, and the A54, each difference from an artboard fixed or recorded (D365, D366)
- [x] README screenshots retaken, then release v1.4.1 for a hands-on test
- [x] Compare the canvas again, in Portuguese at every width, each difference fixed or recorded (D368)
- [x] What the hands-on test of v1.4.1 on the A54 found: the phone's tabs clear of the screen's edge (D367). README screenshots retaken, then release v1.4.2
- [x] The canvas prevails (D369): its measures, light edges on buttons with text, and a test that measures the shared components against its CSS
- [x] The canvas's list, item detail and avatars (D369)
- [x] The canvas's texts, Settings and Devices (D369)
- [x] The canvas's popup, and a weak password's reason, with CRYPTO-INV-035 and its negative tests (D369)
- [x] Audit in both themes, the extension in Chrome and Firefox, and the A54; the prototype's `README.md` left with the exceptions alone; README screenshots retaken, then release v1.5.0

### Everyday Use Gate

- [x] axe, `keyboard.spec.ts`, `screen-reader.spec.ts` and `layout.spec.ts` cover every new screen and control, in both themes at the three widths
- [x] No format changes: the frozen backups still restore, and v1.3.1 opens and edits an item marked as a favorite, keeping the mark
  - Run by hand on 2026-12-23 with the published builds, in Chromium: a backup of v1.5.0 with a favorite restored in v1.3.1, its title edited and exported there, then restored in v1.5.0, still a favorite with its other tag. v1.3.1 shows the mark as the tag `★`.
- [x] The Password health result is never written to storage, is gone after a lock and causes no network request; no password appears in the screen's DOM
- [x] Recovery never states what the app cannot verify: a test for each headline, a backup for an earlier phrase included
- [x] Every security warning and confirmation still shown and asserted (exact text in the e2e specs or `warnings.test.ts`)
- [x] CRYPTO-INV-024 and clipboard clearing (D54, D151) still asserted on the changed rows and the popup
- [x] The owner approves the release after a hands-on test: v1.5.0, on 2026-12-23

---

## Phase 14 — Fill more

**Goal:** the user fills one-time codes, cards and identities, in the extension and the Android app, on their own gesture, with the rules of password filling intact and no format change (D371). Ships in v1.6.0 under the compatibility of D342.

### Tasks

- [x] Record the scope, the rules and what stays out in the overview (D371), CRYPTO-INV-036, `extension.md` §6.4, `android.md` §8, `threat-model.md` A9, and the term Fill in `GLOSSARY.md`
- [x] Spike on the A54: the hints, attributes and domains Chrome gives the autofill service for a code, a card, an identity and a card in a cross-origin frame, recorded in `android.md` §8 with no value kept
- [x] One-time codes in the extension, tests first, with their negative tests
- [x] One-time codes in the Android app, tests first, with their negative tests
- [x] Cards in the extension, with the confirmation, tests first, with their negative tests
- [x] Cards in the Android app, with the confirmation, tests first, with their negative tests
- [x] Identities in the extension, tests first, with their negative tests
- [x] Identities in the Android app, tests first, with their negative tests
- [x] Store listing, its permission texts, `PRIVACY.md` and `README.md` say what is filled
- [x] Audit of the new screens in both themes: the popup's in Chrome and Firefox, the Android window's on the A54
- [x] Release v1.6.0

### Filling Gate

- [x] CRYPTO-INV-036 has its negative tests, and CRYPTO-INV-026 and CRYPTO-INV-029 cover codes: another origin, an invisible field, `http:`, a field with no declaration, a navigation before the write, and the PIN
- [x] No format changes: the frozen backups still restore
- [x] axe, the keyboard and the screen reader (the accessibility tree, D241) cover the popup's and the Android window's new states, in both themes
- [x] The extension still ships with no required host permission
- [x] The owner approves the release after a hands-on test in Chrome, Firefox and the A54, on at least one real site for each type, with no purchase completed: v1.6.0, on 2026-12-24

---

## Phase 15 — Save logins

**Goal:** the extension and the Android app offer to save a new login or a changed password, never without the user's confirmation, with no change to the record, backup or protocol formats (D372). Ships in v1.7.0 under the compatibility of D342.

### Tasks

- [x] Record the scope, the rules and what stays out in the overview (D372), CRYPTO-INV-037, `extension.md` §6.5, `android.md` §8, `record-content.md` §9, `threat-model.md` A9 and A10, and the new terms in `GLOSSARY.md`
- [x] Measure in Chrome and Firefox whether the popup opens with no click after a form is sent, and whether it takes the keys typed on the next page: it does both, so it closes on the first letter or digit typed, and the icon's mark alone remains where the browser refuses it (D373, `browser-matrix.md`)
- [x] Spike on the A54: what Chrome hands `onSaveRequest` for a sign-up, a sign-in, a changed password and a sign-in in two steps, recorded in `android.md` §8 with no value kept: every case but the user name of a sign-in in two steps, so nothing leaves the phase
- [x] "Save this login" in the popup, tests first, with their negative tests
- [x] The access to sites shared by passkeys and the automatic offer: each has its own switch, and the permission goes only when both are off, tests first
- [x] Local Config version 3 with the refused sites, tests first, with version 1 and 2 still read
- [x] The automatic offer in the extension, with its switch and its script, tests first, with their negative tests
- [x] Saving in the Android app, tests first, with their negative tests
- [x] Store listing, its permission texts and data disclosures, `PRIVACY.md` and `README.md` say what is read and when
- [x] Audit of the new screens in both themes: the popup's and the settings' in Chrome and Firefox, the Android window's on the A54
- [x] The automatic offer for a changed password whose form comes back empty (D379), found by the test of D378, tests first, with their negative tests
- [x] Release v1.7.0

### Saving Gate

- [x] CRYPTO-INV-037 has its negative tests: another origin, a frame of another origin, `http:`, a locked vault, an offer declined, a lock with an offer open, and a message forged by the page
- [x] Nothing is written to the vault without the user's confirmation, and no typed value reaches storage or a log before it
- [x] No record, backup or protocol format changes: the frozen backups still restore
- [x] The extension still ships with no required host permission, and with the automatic offer off it reads a page only on the user's gesture
- [x] axe, the keyboard and the screen reader (the accessibility tree, D241) cover the new states, in both themes
- [x] The owner approves the release after a hands-on test in Chrome, Firefox and the A54, with a new login and a changed password on at least one real site, or on a real application run locally (D378): v1.7.0, on 2026-12-31

---

## Next

Candidates for a phase, in order of preference (D370). None is a commitment: one becomes a phase only when it gets its tasks and its gate here. Their design, where one is fixed, and what is not planned are in the overview, section 20 "Planned and out-of-scope work".

1. **Credential Exchange:** the Android app receives logins and passkeys straight from another manager, the only way 1Password exports passkeys (D326).
   - Before it starts: a spike on the A54.
2. **Remove a lost device by changing the keys:** device revocation and Master Key rotation as one piece of work, so that a lost device no longer means re-founding the vault (D28), pairing every device again and losing the history.
   - Before it starts: its design, and the external review below reassessed.
3. **Backup to a chosen folder:** the app writes the `.bvault` to a folder the user picks, which Drive, Dropbox or another client may already sync. Where the browser has no such API, the download stays.
   - Before it starts: which browsers keep the permission between sessions, measured.
4. **Secrets out of memory:** an unlocked vault keeps only the open item's secrets decrypted (D277).
   - Before it starts: a measurement, since search, Password health and filling read the items in memory.

**External review**, outside the order: BlindVault has had no independent security review (D339). Issue #167 stays open for one, with `review-brief.md` as its guide.
