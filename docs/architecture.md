# BlindVault — Architecture

> Complements `overview.md`, which is normative. This document records how the repository is
> built, which dependencies it uses and why, and what is reused from BlindPass.

## Repository

pnpm workspaces: `apps/web`, `packages/{crypto,vault,storage,sync,backup}` and `tests`. Packages are
named `@blindvault/*`, ESM only, and source-only: each `exports` points at `src/index.ts`, and Vite
and Vitest consume the TypeScript directly. There is no package build step. `tsc -b` type-checks
every project through the references in the root `tsconfig.json`.

**Package boundaries** are enforced twice:

- ESLint `no-restricted-imports` on `packages/crypto/**` rejects `@blindvault/*`, `react` and
  `react-dom` (covered by `tests/boundaries.test.ts`).
- Every package is a composite TypeScript project with `include: ["src", ...]` and no project
  references unless it declares a dependency, so `tsc -b` rejects a relative import that leaves the
  package (TS6059/TS6307).

## Phase 1 structure

- **Vault session (D163).** `packages/vault` holds the unlocked session: key handles, the HLC, the
  in-memory decrypted state and every domain operation. It writes through a `RecordStore` interface
  it defines; `packages/storage` implements it, and `apps/web` only wires them together. `vault`
  depends on `crypto`; `storage` depends on the encrypted record types from `crypto`.
- **Record store (D163).** `RecordStore` has two calls: `records()`, read once at unlock, and
  `commit()`, which applies records put, records deleted (only pruned and purged Item Versions) and
  the whole new Local Config in one transaction. Every commit re-seals the Local Config encrypted
  part around the current HLC state (D62). The session runs one operation at a time, builds its
  writes from the held state, and applies them in memory only once the commit succeeds; an
  operation that changes nothing commits nothing. A lock aborts the operation in progress. A
  commit also carries the blobs of new attachments (`putBlobs`), and `blobIds()` and
  `deleteBlobs()` serve blob collection (D278); `blob()` reads one blob and `putBlob()` writes a
  received one in its own transaction, for the blob phase.
- **Unlock.** The KEK opens the Master Key wrap (any failure is one `UnlockRejectedError`), the
  Master Key's subkey opens the encrypted part (a failure is a corrupt Local Config), and every
  record is verified as on receipt (`crypto-spec.md` §9.5). A record that fails, an invalid Folder
  or Device value (D59), or a record stored under another key than its header's is kept aside as
  corrupt: never shown, never written.
- **Maintenance.** The automatic purge and the history cut run at unlock and every hour while
  unlocked, against an injectable clock; they issue no HLC, so they run while the vault is
  read-only (D73, D94). A failed pass changes nothing and is retried at the next one.
- **Blob collection (D278, `attachments.md` §5).** Inside the operation queue, after every commit
  of records and once at unlock after the Item Versions are verified (D277), the session deletes
  every held blob that no held Item or Item Version cites. Each Item Version's summary keeps the
  `blobId`s it cites, read from the raw content so an item read-only for newer content keeps its
  blobs. Collection does nothing before the D277 pass or while an Item or Item Version is kept
  aside as corrupt, and a failure leaves the blobs for the next one. An item's new blobs must be
  ones its content cites, and go in the commit of the item.
- **Blob phase (D278, D279, `sync-protocol.md` §10.1).** `packages/sync/src/blobs.ts` holds one
  `BlobPhase` per session, the same in a sync, a pairing and a re-admission: it asks for what a
  `BlobStore` says it lacks, each ID once per session, in `blobs-want` messages of 16,384 IDs at
  most; answers each ID asked for, in order, after the `check` of §6, with the held blob in chunks
  of 1 MiB once its length and hash check out, deleting it and answering `blob-missing` otherwise;
  and receives one blob at a time, aborting on anything out of the order of §10.1 and writing it
  only whole and matching its `blobId`, or reporting it. Units and transfers leave through one
  `Outbox`, so their messages never interleave. `liveSession` asks once live and after each
  merged transfer; `sendVault`, `ReceivedVault.commit` and `readmit` run the admission's phase
  (`admissionBlobs`) after `committed`, and a phase cut short keeps the committed records and the
  blobs written. The blob messages share one schema (`blob-messages.ts`) between the pairing and
  the sync codecs. `memoryBlobStore` is the in-memory store of the protocol tests, alongside
  `memoryPair`. The vault's side is `VaultSession.blobGrant()`, which each sync, pairing and
  re-admission grant carries as `blobs`: `lacking()` runs in the operation queue once the Item
  Versions are verified (D277) and lists every `blobId` a held Item or Item Version cites that
  storage does not hold; `read`, `write` and `discard` go to storage, each in its own transaction,
  outside the queue, since a collection meanwhile deletes only a blob it read as held and no
  record cites; `citing()` names the Items behind a `blobId`. The app's `vaultBlobs`
  (`apps/web/src/app/blobs.ts`) adapts it to a `BlobStore`: a sync shows a rejected blob with the
  rejected records, one per citing Item, and runs the check of §6 before each blob leaves; a
  re-admission adds it to its rejected records; B's pairing reads the grant only once it has
  committed, and reports nothing, the blob staying lacked until the next sync.
- **Device identity bytes.** The encrypted part of Local Config holds the identity's private key,
  so `packages/crypto` seals and opens that part (`sealLocalConfigPart`, `openLocalConfigPart`):
  `packages/vault` never reads the private key as bytes, and the opened plaintext is wiped.
- **Envelopes in `crypto`.** The record envelope codec and the verification steps of
  `crypto-spec.md` §9.5 live in `packages/crypto`, since its tests reproduce the vectors.
- **Recovery Phrase at creation (Phase 2, D179).** `VaultController.newRecoveryPhrase` generates
  the phrase into a keyring of its own and hands the UI the words once; the controller keeps only
  the entropy handle, which a lock or a new phrase wipes. `create` makes that keyring the new
  session's, and `VaultSession.create` derives the recovery keys, seals the Recovery Envelope in
  the founding commit and releases the entropy, `K_envelope` and the keyslot private key at once,
  keeping only the public key in the envelope's metadata. The words are a string, which cannot be
  wiped: the creation screen drops them from its state once they are confirmed.
- **Check Recovery Phrase (Phase 2, D180).** The session keeps each Recovery Envelope's stored
  bytes with its metadata. `VaultSession.checkRecoveryPhrase` parses the typed words into a
  keyring of its own, wiped before it returns, and `checkRecoveryEnvelope` in `crypto` derives the
  recovery keys, opens `mk` and compares `K_vaultKeyWrap` of the Master Key it opens with the
  session's, since the session holds no Master Key. Settings empties the field once the words are
  checked.
- **Backup payload in `crypto` (Phase 2).** The `.bvault` payload holds the Master Key's bytes, so
  `packages/crypto` builds and reads the stream and payload of `backup-format.md` §5 and §6
  (`BackupStreamWriter`, `scanBackupStream`, `readBackupStream`), as it does the Local Config
  encrypted part. The file format around it, header and keyslots (§2, §3, §7), lives in
  `packages/backup`, which depends on `crypto` only. `meta` and the envelopes are decoded only once
  the first pass authenticated the whole stream, and every plaintext byte read is wiped as it is
  consumed. The keyslots seal and open the file key in `crypto` too (`sealKeyTo`,
  `openSealedKey`, `wrapKey`); the export password KEK comes from the Argon2id worker at the fixed
  export parameters (`derivePasswordKek`) and lives in a keyring of its own, wiped once the file key
  is wrapped or unwrapped.
- **Backup payload in parts (Phase 9, D278).** Format version 2 is written and read without holding
  the payload whole. `BackupStreamWriter.begin`, `add` and `end` write `meta`, each envelope and
  then each blob, and return each chunk as it closes; the chunk being filled, which holds `meta`
  and its Master Key, is wiped at `end` or `wipe`. The first pass, `scanBackupStream`, pulls a file
  by ranges through a `BackupSource`, checks the payload's structure as it goes, hashes each blob,
  and keeps only the `blobId`s and a BLAKE2b-256 of the payload up to the last envelope; a stream
  that fails to authenticate still wins over a payload of the wrong shape. The second pass,
  `readBackupStream`, reads the file again, refuses one of another size or whose envelopes differ
  from the first pass, gives the Master Key to the caller's keyring, and hands the blobs one at a
  time through a reader that holds only the stream's state. Version 1 is read by both passes and is
  no longer written.
- **Backup file in parts (Phase 9, D278).** `packages/backup` writes version 2 and reads versions 1
  and 2. `sealBackup` returns the file as parts, the header then each chunk as it closes, and calls
  each blob's read only when its turn comes, so at most one blob is held. `parseBackup` reads the
  header from a `BackupSource` (`bytesSource` for a file already in memory) and leaves the stream
  there; `openBackup` runs both passes, a stream that fails or changes being `corrupt` and a payload
  of the wrong shape `malformed`, and returns the `blobId`s and a blob reader whose failure is
  `corrupt` too. `restoreWithPhrase` and `restoreWithPassword` are asynchronous and hand both to the
  caller in `ValidatedBackup` for step 11.
- **Backup blobs in the vault and the app (Phase 9, D278, D279).** `VaultSession.exportBackup`
  runs in the operation queue, so it starts after the Item Version pass and no collection deletes a
  blob meanwhile; it hands `sealBackup` a read of each held blob from storage, returns the file as
  `parts`, and names in `missing` the Items citing a blob not held. `apps/web` makes one `Blob` of
  the parts for the download. A restore reads the picked `File` by ranges through `fileSource`,
  never whole; a file that can no longer be read is `corrupt`. Step 11 is
  `VaultSession.restoreBlobs`, which the controller calls once the records of a fresh restore or a
  merge committed: it writes each cited blob storage lacks with `putBlob`, in its own transaction,
  drops the others, stops at a read that fails, and names the Items citing a blob neither held nor
  in the file. A fresh restore runs it once the vault is open, so a lock locks it as any session,
  and "Vault ready" shows the result; a merge shows it with its own. The secretstream state the
  blob reader holds is not wiped, as libsodium-wrappers exposes no way to, like the blob stream's.
- **Attachments for the UI (Phase 9, D278).** `sealAttachment` seals a picked file under a new
  key, sets its name and media type as stored (`attachments.md` §3) and wipes the plaintext,
  refusing an empty file or one above 10 MiB; its value and blob go to `createItem` or `updateItem`,
  which copy the `blobId` and `key` into the content, so the caller wipes its own key once the item
  is written. `VaultSession.holdsBlob` tells whether an attachment waits for a sync, and
  `VaultSession.openAttachment` reads a blob from storage and decrypts it for a download,
  `undefined` when not held and `AttachmentCorruptError` when it does not open with its field;
  the caller wipes the plaintext. Both read outside the operation queue and throw
  `VaultLockedError` once the vault locks during the read.
- **Attachments in the app (Phase 9, D278).** The editor keeps a picked `File` in the draft,
  checked by `checkPick` (`app/attachments.ts`) for its size and `navigator.storage.estimate()`;
  `sealFiles` (`app/item-draft.ts`) reads and seals it only on Save, and the editor wipes the keys
  once the write settles. `saveAttachment` downloads an opened attachment as an
  `application/octet-stream` `Blob` under `downloadName`, revokes the object URL after the click and
  wipes the plaintext. The sync flow counts the blobs its blob phase wrote, exposed as
  `VaultController.syncBlobs`: an attachment shown without its blob checks `holdsBlob` again each
  time it changes.
- **Backup export (Phase 2, D181).** `packages/vault` depends on `packages/backup`, which depends
  on `crypto` only: `VaultSession.exportBackup` opens the Master Key wrap with the KEK the caller
  derived again, verifies every stored record as `load` does, and builds the file with the backup
  keyslots and `sealBackup`, all in a keyring of its own, wiped before it returns. The session's
  operation queue takes an asynchronous build for it, since the export password KEK comes from the
  Argon2id worker; a lock during that build rejects with `VaultLockedError` and commits nothing.
  `apps/web` derives the Device KEK, or asks the passkey for the PRF KEK, and hands the file to the
  browser as a download; it never holds the Master Key.
- **Restore validation (Phase 2).** `packages/backup` runs `backup-format.md` §8 steps 3 to 8 in
  `restoreWithPhrase` and `restoreWithPassword`: the keyslot, the stream, the verification of
  every record with the Vault Keys the payload's Master Key unwraps, and the Recovery Envelope
  checks. Every key it uses lives in a keyring of its own, wiped before it returns; only the
  Master Key goes to the caller's keyring, and only on success. It writes nothing: applying the
  records, including the domain checks of D59, belongs to the fresh restore in `packages/vault`.
- **Fresh restore (Phase 2, D33).** `VaultSession.restore` takes a validated backup, reads its
  records with the same `load` as unlock, so a record that fails the content checks of D59
  rejects the whole restore (D61, D64), and writes every envelope as it came with a new Local
  Config in one commit. The device gets a new identity and `localConfigId`, writes no Device
  record (D30), keeps the default preferences, records no backup date (§13.4, a backup of this
  device) and takes the restored envelope's `phraseId` as the last seen. Its HLC starts at the
  clock and receives every restored HLC, so records beyond the bound stay read-only while the vault
  is writable (D39, D109). `apps/web` reads the file with `<input type="file">`, keeps it and then
  the validated backup in memory, and asks for the local password last, as creation does; the
  commit opens the database lazily under the installation guard and the vault lock, and a lock
  before it wipes the backup's Master Key and writes nothing (D104). It records every restored
  `deviceId` as seen, and every retired one as seen as retired, without a notice (D53).
- **Forgotten password reset (Phase 2, D173, D184).** `VaultSession.resetPassword` takes the
  Local Config, the phrase's entropy and the new Device KEK: it opens the held Recovery Envelope's
  `mk` with `openRecoveryEnvelope`, proves the Master Key by opening the encrypted part of Local
  Config, reads every record with the same `load` as unlock, and commits only the new Master Key
  wrap, keeping the PRF wrap. It rejects with `PasswordResetRejectedError` (`no-envelope`,
  `wrong-phrase`, `master-key-mismatch`) and wipes its keyring. `apps/web` offers "Forgot the
  password?" on the unlock screen: the phrase, then the new password, checked for strength (D71);
  a lock during the derivation writes nothing (D104).
- **Replacing the vault by a backup (Phase 2, D89, D153, D183).** The unlock screen offers it
  without unlocking: the same steps as a fresh restore, the erase warning, and a confirmation
  checkbox before the commit. `VaultController.restore(password, { replace: true })` runs in the
  app window that holds the vault's Web Lock (D154), under the installation guard. A backup of
  another vault commits a database of its own, whose Local Config records the replaced `vaultId`
  (`RestoreOptions.replacesVaultId`, D96); the controller then deletes the old database and calls
  `VaultSession.forgetReplacedVault`, and a failure there is left to the startup cleanup. A backup
  of the same vault commits in the existing database with `StorageCommit.clear`, which empties
  both object stores in the transaction that writes the new ones. A lock before the commit leaves
  the old vault intact and locked. The old vault's passkey is then forgotten through
  `signalUnknownCredential`, or the shell says to delete it by hand (D120).
- **Backup merge (Phase 2, D182).** The merge rules of `sync-protocol.md` §1 live in
  `packages/vault`: `merge.ts` holds the pure last-write-wins decisions, and
  `VaultSession.mergeBackup` applies them, so sync calls the same path in Phase 5. The session
  checks the `vaultId` and the Master Key, through `isMasterKeyOf` in `packages/crypto`, then reads
  the backup's records with the same `load` as unlock, under the Vault Keys it holds, and rejects
  the whole merge for a record kept aside, one beyond the bound or one that breaks D42 or D44,
  before computing any write. Conflict losers become Item Versions sealed by this device with
  their own HLC, the history cut runs once over the whole transfer (D137), and one commit writes
  the result with the Local Config. Vault Keys the backup carried for held epochs are released at
  once. `apps/web` opens the file with the same steps as a fresh restore, while unlocked, says a
  backup of another vault is one before the confirmation, and shows the notices of the result
  once; the own-retirement notice (D41) is read from the held Device record.
- **Recovery Phrase regeneration (Phase 2, D185).** `VaultSession.regenerateRecoveryPhrase` takes
  the KEK the caller derived again, as an export does, and the new phrase's entropy: it opens the
  Master Key wrap, derives the recovery keys and seals the new Recovery Envelope in a keyring of its
  own, wiped before it returns, and commits only that envelope with the new `phraseId` as the last
  seen. `regenerationBlock` reports D73, D74, D98 and a vault without an envelope before anything
  is opened; an envelope kept aside as corrupt is replaced. `VaultController` reuses its creation
  phrase slot for the regeneration's entropy, which a lock, a cancel or the commit wipes, and
  shares the re-authentication of the export (`#reauthenticate`). `showingPhrase` tells `App` to
  pause the inactivity timer (`LockTimers.pause`) while the phrase is held (D104). A backup merge
  reports `phraseSuperseded` when it replaces an envelope whose `hlc` carries this device's
  `deviceId` (D145). The UI names a phrase by the first 8 hex digits of its `phraseId`
  (`phraseLabel`), next to its creation date.
- **Restored device and retirement (Phase 2, D30, D41, D119, D186).** `VaultSession.registered`
  says whether the device holds its own Device record; a fresh restore leaves it unregistered.
  `VaultSession.retireDevice` writes the held record retired in one commit, keeping its name, date
  and unknown keys (D59), and adds it to `seenRetiredDevices`; its HLC is above the held record's,
  of now over a record beyond the bound (D74), or `HlcClock.issueRetirement` while the vault is
  read-only (D85). It refuses this device's own record and a retired one
  (`RetirementRefusedError`) and a record not held as a Device (`RecordNotFoundError`). No password
  is asked (D186). `apps/web/src/app/devices.ts` (`devicesOf`) lists the non-retired records, own
  first, counts the retired ones and gives the advice: `readmit` on an unregistered device while
  another non-retired record exists, `only-device` otherwise when no other one exists (D119), which
  the storage-persistence warning will reuse. `VaultController.readmissionNotice` is set by a fresh
  restore with `readmit` advice and cleared by dismiss or lock; Settings › Devices keeps the advice
  while it holds, and retirement asks for a confirmation stating it cannot be undone, is not
  revocation and points to re-founding.
- **Re-founding (Phase 2, D28, D60, D72, D86, D89, D99, D187).** `VaultSession.refound(old, …)`
  takes the options of `create` and `current`, the KEK of the old vault's password or passkey,
  checked by `confirmUser` as a proof only. It shares the founding with `create` (`#found`), reads
  from `old` the Items and Folders that are neither tombstones nor in the trash (`#carried`), and
  writes them in the founding commit under new random IDs and fresh HLCs (`#carry`): a valid record
  has its folder reference rewritten or removed, a read-only item keeps its content map unchanged.
  The Local Config records `replacesVaultId` and keeps the old preferences. Only the Vault Key
  record keeps its `recordId`, which the epoch alone fixes. `rejectedPeers` names the D116 peers.
  `VaultController` holds the proof (`beginRefounding`), the new phrase in its phrase slot
  (`newRefoundingPhrase`, so `showingPhrase` pauses the inactivity lock) and then `refound` runs as
  a creation under the installation guard; after the commit it locks the old session, deletes the
  old database and forgets the old passkey as a replacement does (D96, D120). `afterRefounding`
  shows the next steps. `RefoundVault.tsx` is the Settings flow.
- **Backup reminder (Phase 2, §13.4, D185, D188).** `apps/web/src/app/backup-reminder.ts`
  (`backupReminderOf`) computes from the session's `lastBackupAt` and current Recovery Phrase, and
  the controller's clock, whether a backup is due: `never`, `old-phrase` or `stale` (30 days, fixed
  in v1). A vault without a Recovery Envelope gets none. `VaultController.backupReminder` returns
  it while unlocked; `dismissBackupReminder` hides it for that session until the next lock, so a
  vault that replaces it shows it again, and nothing new is stored. The Notices screen shows it with
  "Make a backup", which opens Settings with `focus: 'backup'` on the navigation screen (D316).
- **Asset manifest and reproducible build (Phase 3, D189).** `apps/web/build/asset-manifest.ts` is
  a Vite plugin, applied to `vite build` only: at `buildStart` it refuses a Node other than
  `.nvmrc`'s, and at `closeBundle` it walks `dist/`, writes `asset-manifest.txt` (`manifestOf`, the
  `shasum -a 256` format in byte order, leaving out itself and `sw.js`) and prints the manifest hash.
  It lives in `apps/web/build/`, outside `src/`, since it runs in Node at build time; the Vitest and
  `tsconfig.node.json` includes cover it. The `reproducible` CI job compares two builds made at
  different paths and in different environments. `docs/build.md` is the spec.
- **Service worker and web app manifest (Phase 3, D190).** `apps/web/public/sw.js` is shipped as
  written: plain JavaScript checked by `tsconfig.sw.json` (`checkJs`, WebWorker lib) and linted with
  the service-worker globals. Its install checks the asset manifest's format and each file's
  SHA-256 before writing `blindvault-<manifest hash>`; the `blindvault-state` cache records the
  `installed` and `active` versions, so a running worker reads only its own. `build/sw.test.ts`
  runs the file in `node:vm` against fake caches and network. `src/app/service-worker.ts` registers
  it from `main.tsx` in the production build, through a second Trusted Types policy that vouches for
  `/sw.js` only. `public/manifest.webmanifest` and the icons, drawn by `build/icons.py` (standard
  library only, deterministic), are listed in the asset manifest like any other file.
- **Update flow (Phase 3, D191).** `sw.js` answers two messages, each on a reply port and one at a
  time: `check` stages the bundle the host serves under `blindvault-<hash>`, checked as at install,
  with the `staged` state entry, and answers its version (`version.txt`, written by
  `build/version.ts`) and manifest hash; `apply` with that hash makes it the active and installed
  cache, and reloads the other windows. `src/app/updates.ts` (`UpdateMonitor`) holds the page side:
  it asks for `check` at startup and on every return to visible, with `registration.update()`,
  applies only when the controller's `updateAllowed` says no flow is in progress (D152), and locks in
  the `updatefound` handler itself. `main.tsx` builds the controller and the monitor before the first
  render and registers the service worker at once. `e2e/update.spec.ts` serves deployments derived
  from `dist` from a host of its own, switched by the test.
- **About screen (Phase 3, D192).** `src/app/build-info.ts` reads `/asset-manifest.txt` once at
  startup (`manifestHash`) and hashes it with `crypto.subtle`, refusing a body that is not a
  manifest, such as the dev server's fallback page. `src/ui/About.tsx` (`AboutBuild`) shows it with
  the version, at the end of Settings and from the footer of every card before unlock. Whether that
  card is open lives in `AboutContext` above the screens, since each status renders its own card.
- **Framed app (Phase 3, D193).** `main.tsx` first asks `framed(window)` (`src/app/frame.ts`,
  `window.self !== window.top`). Inside a frame it renders only `src/ui/Framed.tsx`, a notice with a
  link to the app in its own tab, and builds no controller, Argon2id worker, update monitor or
  service worker registration, and reads no asset manifest.
- **Releases (Phase 3, D194).** `.github/workflows/release.yml` runs on a tag `v<version>`: one
  build, `build/release.ts` (tag against `version.txt`, notes in `docs/releases/<tag>.md`, a
  `## Service worker` section when `sw.js` changed since the previous tag, the release body), the
  attested files, the GitHub Release, the Pages deployment, then a check of the served files
  against the release. It replaces the hand-started preview workflow.
- **Self-hosting (Phase 3, D195).** `deploy/Caddyfile` and `deploy/nginx/blindvault.conf` send
  the CSP of `build/csp.ts` as a header, with `frame-ancestors 'none'`, and the other headers of
  `docs/self-hosting.md`; `build/csp.test.ts` checks both against `build/csp.ts`, which the build
  also uses. `e2e/self-hosting/serve.sh` serves `dist/` with either in Docker, and
  `playwright.self-hosting.config.ts` runs `self-hosting.spec.ts` (excluded from the main suite)
  with the smoke, PWA and About specs against it, in the CI job `self-hosting`.
- **Cloudflare Pages headers and 404 page (Phase 6, D228, D229).** `build/pages.ts` is a Vite
  plugin, applied to `vite build` only, that emits `_headers`: one rule, `/*`, with `HEADER_CSP`
  of `build/csp.ts`, the other headers of `deploy/`, `Cache-Control: no-cache` and the detach of
  Pages' default `Access-Control-Allow-Origin`; `build/pages.test.ts` requires that exact text.
  `asset-manifest.ts` leaves `_headers` out, since Pages does not serve it, and the `reproducible`
  CI job compares it between both builds. `public/404.html` is static, with no script and no style,
  so Pages answers an unknown path with 404 instead of the app.
- **Pages release workflow (Phase 6, D230).** The `deploy` job of `.github/workflows/release.yml`
  downloads the release's archive, runs `gh attestation verify` on it against the release workflow,
  extracts it to `site/` and runs `wrangler pages deploy ../site` from `wrangler/`, where
  `wrangler-action` installs wrangler, so nothing but the archive is uploaded. The `verify` job
  takes the origin from the `deploy` job, which reads and checks the `ORIGIN` variable of the
  `cloudflare-pages` environment, and follows redirects. `docs/deployment.md` records the Cloudflare
  and GitHub setup.
- **State UI (Phase 3, D196).** `src/app/storage-state.ts` holds the rules: Safari by user agent,
  a plain tab by `display-mode: standalone` and `navigator.standalone`, nearly full at 80% of the
  quota, and the warnings in their order. Its `StorageMonitor`, owned by the controller as
  `controller.storage`, keeps the last `storageStatus()` read for the UI, discards an older read
  that answers last, and asks for persistence only through `keep()`, on a click. The controller
  reads again after each automatic request; `src/ui/StorageState.tsx` reads at unlock and on every
  return to visible, shows the first warning below the vault's header and the "This device"
  section of Settings. The Safari warning before unlock, and the alert both use, live in
  `components.tsx`, with the cards. `e2e/storage-state.spec.ts` replaces `navigator.storage`'s
  answers, the user agent and `matchMedia` before the app loads.
- **Layouts (Phase 3, D15, D197).** `src/ui/VaultShell.tsx` renders the folder tree, the item
  list and the item detail at the same places of one tree in every layout, and only styles or hides
  them, so a resize remounts nothing; Settings hides the panes instead of replacing them. On tablet
  the folder tree is a drawer over the list. `src/app/back-button.ts` keeps one history entry, with
  no state and the same URL, while the navigation is deeper than the root (`Navigation.deeper()`),
  and turns `popstate` into `nav.back()`; it is the only `history.pushState` call the lint rule of
  D167 lets through. `src/app/shortcuts.ts` decides when N starts a new item. `TARGET` gives every
  control, and each checkbox or radio label, 44 px on a coarse pointer. `e2e/layout.spec.ts`
  checks the panes, the lock state, masked secrets and no horizontal overflow at 390, 800 and
  1280 px, state kept across both breakpoints, the drawer, the system's back, N, and, in Chromium
  with `isMobile`, every control's height.
- **Shell (Phase 11, D316).** `src/ui/Sidebar.tsx` is the sidebar: the brand, `FolderPane` (All
  items, the trash, the folders), Devices and Settings, the status card and Lock now; always shown
  on a desktop, in Menu's drawer on a tablet. A phone has a header with the lock state and Lock, the
  status line above the lists and a bottom bar of four tabs. Devices (`DevicesScreen` in
  `ui/Settings.tsx`) and Notices are main destinations of `Navigation` (`openMain`), each in place
  of the other and of Settings, over the list they were opened from; `openSettings` still takes
  `devices`, `pair` and `readmit` and opens Devices. `src/ui/Notices.tsx` gathers the notices a
  vault screen showed above its content (the storage warnings, which cannot be dismissed, the backup
  reminder, the clock, the retired device, the check after a restore, the re-founding and the
  leftover passkey) and shows them on the Notices screen; the status card, the tablet's pill and the
  phone's line say how many, with the first one's short line. The shared-origin warning (D90) stays
  a banner on every screen. An asset update opens `UpdateDialog` (`ui/components.tsx`) between
  flows, on every screen; "Not now" calls `UpdateMonitor.postpone()` and `UpdateEntry`, in the status
  card, above a phone's list and in a start card's footer, reopens it (`resume()`), a new offer
  opening it again. The changed service worker (`ui/ChangedWorker.tsx`) and the failure screen
  (`ui/ErrorBoundary.tsx`) take the prototype's card with its mark (`CardMark`).
- **Screens before unlock (Phase 11, D316).** `Card` (`ui/components.tsx`) is a centered card on a
  tablet and a computer and the whole screen on a phone, under the `Brand` (moved there from
  `ui/Sidebar.tsx`); a title that is the app's name stays for screen readers only, so the name shows
  once. Its `hero` goes beside the card on a computer and above it elsewhere: the start screen puts
  there the headline, what having no server means and the two points, and the card holds the three
  starts as option cards (`StartOption`), named by their title and described by their note. The
  other window and the framed app (`ui/Framed.tsx`) show an `app-window` mark, in the accent and in
  the warning tone. The unlock card takes a wrong password as the field's error (`Message`, now
  with its warning icon in every field), the unlock passkey as a secondary button after Unlock, and
  the ways out in one "Can't unlock?" card of rows (`WayOut`) that stays after a wrong password;
  the forgotten-password step counts the words typed without gating Next. `Wizard` heads with "Step N of M:
  name" over unnamed segments, and on a phone its `WizardActions` sit at the foot of the screen,
  their buttons full width; `FileDrop` turns into the chosen file's card with Change. "Vault ready"
  (`ui/Ready.tsx`) lists the steps of `readyAdvice` (after a creation the phrase, done, then backup
  and pair) and, under them, the links of `readyLinks` (passkey or biometric unlock, and the
  import after a creation).
- **Onboarding (Phase 3, §13.3, D198).** `src/ui/Start.tsx` opens with what having no server
  means, then the three starts; the pair start explains today's path (a backup restored here) until
  Phase 4. On a Safari tab (`safariTab()`) the advice to install first comes before the starts, and
  the `VaultHeld` context gives the Safari warning its text for a device with no vault, and hides it while starting. After a
  creation or a restore the controller holds `ready` until `dismissReady()` or a lock, and
  `src/ui/Ready.tsx` shows "Vault ready" in place of the panes, with the recommendations that
  `src/app/ready.ts` (`readyAdvice`) orders; each action opens Settings at a `SettingsFocus`.
  `e2e/create.ts` `startScreen()` passes the install advice, since Playwright's WebKit is Safari in
  a plain tab, and `openVault()` closes "Vault ready"; `e2e/onboarding.spec.ts` covers the first
  screen, the pair start, "Vault ready" after a creation and the Safari advice.
- **Pairing protocol (Phase 4, §8, D199).** `docs/pairing-protocol.md` specifies the payload
  bytes, the connection rebuilt from them, the `Noise_XX` handshake, the commitment, nonces and
  six-digit SAS, the confirmation on both devices, pairing, re-admission, the framed CBOR messages
  inside the Noise channel, timeouts and versions; `docs/sync-protocol.md` §2 adds the full
  transfer both flows run. `packages/sync` implements them in the next Phase 4 tasks, behind the
  transport abstraction, so the protocol tests run without WebRTC.
- **Transport (Phase 4, `packages/sync`).** `src/transport.ts` defines `Transport`: ordered binary
  messages of at most 65,535 bytes (`MAX_MESSAGE_LENGTH`, one Noise transport message), refused on
  sending and closing the transport on receipt; `send` resolves once taken, `receive` returns the
  next message, and `close` is idempotent. Until `authenticated()` (both SAS confirmations, or the
  sync handshake) a transport holds at most `MAX_UNREAD_BYTES` unread and closes with an error past
  it (D264). After a remote close or an error the messages that
  arrived stay readable, so an `abort` sent just before a close is read; a local close discards
  them. `src/memory.ts` (`memoryPair`) connects two transports in memory, with an `intercept` hook
  that tampers with, drops, duplicates, reorders or injects messages for the Gate C tests, and
  `breakLink`. `src/webrtc.ts` (`dataChannelTransport`) wraps an already open `RTCDataChannel`
  through the structural `DataChannelLike`, accepts only `ArrayBuffer` data, and makes `send` wait
  while more than 1 MiB is buffered, until `bufferedamountlow` at 256 KiB. Its tests run in Node
  against a stand-in channel. An ESLint rule keeps `packages/sync` to `@blindvault/crypto` and away
  from UI code.
- **Noise handshake and channel (Phase 4, D157, D200).** `packages/crypto/src/noise.ts` runs the
  copied state machine: `startNoiseXX` takes the device identity's `PrivateKey` handle, and the
  handshake copies the key into its own state, wiped after `split` or on any failure, after which
  every call throws `NoiseError`; `result` gives the 64-byte handshake hash, the peer's static key and
  a `NoiseTransport`, whose keys a failed decryption or `wipe()` erases. `src/transcripts.ts`
  computes `prologue_XX`. `packages/sync/src/handshake.ts` (`pairingHandshake`) decodes both payloads
  again (role and session), derives the prologue from their bytes and fingerprints, sends the three
  messages with empty payloads (32, 96 and 64 bytes), refuses any payload and the device's own
  static key, and closes the transport on any failure, as `HandshakeError` `closed`, `invalid` or
  `same-identity`; the same-identity refusal comes after the handshake, so it sends `abort`
  (`protocol-error`) through the channel first, while a failure during the handshake only closes
  the transport. `src/channel.ts`
  (`noiseChannel`) is a `Transport` of plaintext messages of at most 65,519 bytes, one Noise
  transport message each; it decrypts as messages arrive, so those before a remote close stay
  readable, and any decryption failure closes it with an error. `e2e/connection.spec.ts` runs the
  handshake and the channel over a real DataChannel in the three browsers.
- **X-Wing (Release, D337).** `packages/crypto/src/xwing.ts` wraps libsodium's
  `crypto_kem_xwing_*`: `generateXWingKeyPair` and `xwingKeyPairFromSeed` keep the 32-byte seed,
  the secret key, as a `PrivateKey` in the keyring; `xwingEncapsulate` returns the ciphertext and
  the 32-byte shared secret, which the caller wipes; `xwingDecapsulate` gives an unrelated secret for
  an altered ciphertext, with no error. A seed, public key or ciphertext of another length, and a
  public key libsodium refuses, throw `EncodingError`. `_enc_deterministic` is called only by
  tests. The package API exports only `generateXWingKeyPair` and the keyslot and handshake
  constructions built on X-Wing: `xwingEncapsulate`, `xwingDecapsulate` and `xwingKeyPairFromSeed`,
  which hand a shared secret or a seed over as bytes, are exported only by
  `@blindvault/crypto/testing` (CR-02). `xwing.test.ts` reproduces the draft's vectors and those of the independent Python X-Wing
  of `tests/vectors/generate.py`.
- **Pairing messages, nonces and SAS (Phase 4, D199, D201).** `packages/crypto/src/transcripts.ts`
  draws the initiator's nonce with its commitment (`pairingNonce`), checks a revealed nonce with
  `sodium_memcmp` (`checkPairingCommitment`) and derives the six-digit SAS (`pairingSas`, a string
  with its leading zeros; grouping it is the UI's). In `packages/sync`, `src/frames.ts` cuts a
  message into canonical frames and `FrameReader` joins them, rejecting any other framing and any
  message over 1,049,194 bytes, and wiping the frames it joined; `src/messages.ts` encodes and
  decodes the messages of §10.2, with `MessageError.reason` `version` or
  `protocol-error`, an unknown abort reason read as `protocol-error`. `src/session.ts`
  (`PairingSession`) carries them over the Noise channel: one reader at a time; a local failure
  sends `abort` and closes, a received `abort` closes, a closed link ends it as `closed`, and every
  later call rejects with the same `PairingError` (`reason`, `by`), also published as `ended`. It
  watches the link, so a close while no stage reads still ends the session, with the reason of an
  `abort` left unread. The session timer (`expiresAt`) and, once `bothConfirmed()`, the 60-second
  wait per frame abort with `expired`. `src/sas.ts`: `exchangeNonces` runs §6.1 (R first; I reveals
  only after; R checks the commitment) and wipes both nonces; `SasStage` reads the peer's
  `confirmed` as soon as it arrives, so anything else before both confirmations, or an `abort`,
  ends the session while the SAS is on screen, and `confirm()` resolves only with both. The
  screens, and a lock aborting with `locked`, come after the transfer (D201, D202).
- **Master Key transfer and full transfer (Phase 4, §8, D202).** `packages/crypto/src/keys.ts`
  hands key bytes out in one place only: `exportTransferKey` copies the Master Key for the
  `master-key` message, and `importTransferKey` copies the received bytes into a keyring and zeroes
  them. `PairingSession` wipes every message's encoding and frames once sent, and the joined bytes
  once decoded; `decodeMessage` returns copies of its byte strings, since the CBOR decoder's are
  views of its input. `packages/sync/src/transfer.ts`: `sendVault` (A) sends `master-key`, waits for
  `received`, runs `admit(name)` and sends `records-begin`, every record and `records-end`, then
  waits for `committed`; `receiveVault` (B) checks the order and the `count` and returns a
  `ReceivedVault` whose `commit(persist)` runs B's commit, then sends `committed`. Sync never sees
  the vault: a callback that throws `TransferRefusal(reason)` aborts with that reason, any other
  error with `protocol-error`. In `packages/vault`, `VaultSession.openPairing` asks for the password
  or passkey again and opens the Master Key into a keyring of the pairing, wiped by `wipe()` or a
  lock; it is refused while read-only, retired or holding a corrupt record (`PairingRefusedError`),
  and an unregistered device gives its own name. Its `PairingGrant` exposes the identity for the
  handshake, `admit` (B's Device record, and A's own under D141, in one commit), `records()` (read
  again and verified, as an export) and `completed` (`lastSyncByPeer`, D34). `VaultSession.join`
  shares `restore`'s body (`#fresh`) with B's identity and the checks of §8 step 5, each a
  `JoinRejectedError` whose reason is the abort reason. `tests/pairing.test.ts` runs the whole
  pairing through IndexedDB, mapping vault errors to abort reasons as the app does (`apps/web/src/app/pairing.ts`, `refusal`).
- **Pairing screens (Phase 4, §8.4, D203).** `apps/web` now depends on `@blindvault/sync`, a
  workspace package, so no new dependency. `src/app/pairing.ts` runs one device's side of one
  session: `Inviting` (A) gathers and shows its payload, takes B's answer, runs the handshake, the
  nonces and the user's answer to the SAS, then `sendVault`; `Joining` (B) takes A's payload,
  shows its answer and receives the vault, whose commit the controller runs. WebRTC sits behind a
  `PairingPort` in `ControllerDeps`, so `controller-pairing.test.ts` pairs two controllers, each
  with its own IndexedDB and Web Locks, over the in-memory transport. A flow ends on a cancel or a
  lock by wiping its secrets at once and sending `abort`; the connection closes only once that
  message is out, within 3 s, since closing it at once dropped the `abort` and the peer saw a
  closed link (found by Playwright, now a unit test). A pasted payload is checked before anything
  else (`PayloadCheck`): role, session, version, "holds a vault", and B's formats and types
  against this version's (D122). The controller adds the `joining` status (B, from its password
  step to its commit, holding the installation guard) and keeps A's stage until it is closed;
  `updateAllowed` is false meanwhile (D152). B's hidden-app lock, with no preference of its own,
  is an effect in `App.tsx` with the default delay. `src/app/devices.ts` adds the last sync and
  the pairing not completed (the record's `hlc` written by this device, no sync with it, D34). The
  Playwright spec `e2e/pairing.spec.ts` runs on a second preview server bound to `127.0.0.1`
  (`playwright.config.ts`), because Playwright's Firefox gathers no candidate on `localhost`, and
  skips WebKit on Linux only.
- **Replace by pairing (Phase 4, `apps/web`, D150, D153, D204).** `beginJoin` takes `replace`
  from the locked status only, keeping the old vault's database, `vaultId`, Web Lock and passkey
  until the commit; the status is `joining` with `replacing`, which the start screen shows inside
  the unlock flow, and any end before the commit goes back to `locked`. `#join` commits as
  `restore(…, {replace})` does: another vault in a database of its own, recording the replaced
  `vaultId` (`JoinOptions.replacesVaultId` in `packages/vault`, refused when it is not another
  vault's ID), then the old database deleted; the same vault in the existing database, cleared in
  the commit's transaction. A take-over by another app window loses the Web Lock, which locks and
  ends the pairing; a window opened during the pairing stays `busy` on the installation guard.
- **Erase (Phase 4, `apps/web`, §7, D205).** `controller.erase()` works from `locked` or
  `unlocked` in the app window holding the vault's Web Lock, and asks for no password. It reads the
  Device record advice first (`eraseAdvice` in `app/devices.ts`: the own record's name, the only
  device, unregistered, or locked), locks, takes the installation guard, checks that the Web Lock
  was not taken over, closes the database and deletes it, then releases both and goes to
  `no-vault`; `busy` and a failed deletion reopen the vault, locked, and the unlock screen says
  why. The vault's passkey is forgotten as after a replacement (D120), and the start screen shows
  the erase notice and the leftover-passkey notice. `takeOver` checks that the database still
  exists and runs the startup again when another app window erased it. The UI is
  `ui/EraseVault.tsx`, in Settings and on the unlock screen.
- **Re-admission, protocol and vault (Phase 4, `packages/{crypto,sync,vault}`, §9, D206).**
  `readmissionMac` and `checkReadmissionMac` in `packages/crypto` compute the key-confirmation MAC
  of crypto-spec.md §13 over `K_readmission`, checked against the existing vectors. `readmit()` in
  `packages/sync` runs §9 from step 2 over a `PairingSession`: the MACs, `devices`, the writes of
  step 4 (`readmissionWrites`, the same answer on both sides), the transfer in both directions at
  once (`sendRecords` and `receiveRecords`, now shared with the pairing transfer), the merge, then
  `committed` both ways; once this side's merge commits, it resolves with `peerCommitted` instead of
  failing. `VaultSession.openReadmission()` gives the vault's side with no password: the MAC, the
  held flags, the step-1 retired check, the writes, the verified records and the merge, which
  rejects and reports a record failing verification, beyond the bound or breaking D42/D44 (looping
  until what is left passes, since a rejected Vault Key takes its epoch's records) and refuses a
  newer record, a duplicate or a retired peer with `JoinRejectedError`.
- **Re-admission screens (Phase 4, `apps/web`, §9, D207).** `Readmitting` in `app/pairing.ts` is
  either side of a re-admission over the same `Flow` as pairing: the initiator shows its text, the
  responder pastes it, each refuses a text from a device with no vault (`peer-no-vault`), and
  `secure()` takes a `checkPeer` run between the handshake and the nonces (§9 step 1). It wires
  `ReadmissionGrant` into `readmit()`, mapping vault errors with `refusal()`, and ends on a
  `readmitted` stage with the merge result and `peerCommitted`. `controller.startReadmission(role)`
  asks for no password and returns the refusals of `openReadmission`; `pairingAnswer` and
  `joinOffer` take the re-admission's texts too, and `pairingFlow` tells the screens which flow runs.
  `ReadmitDevice` in `ui/Pairing.tsx` sits in Settings › Devices above pairing; the result reuses
  `MergeNotices` and lists rejected records. A pairing's A still refuses an answer that holds a vault,
  now pointing to re-admission.
- **Camera QR (Phase 4, `apps/web`, D208).** `app/qr.ts` turns a payload's base45 text into the
  module matrix (`qrcode-generator`, alphanumeric mode, error correction M) and an SVG path;
  `ui/Qr.tsx` draws it (`QrCode`) and scans the other device's (`QrScanner`). `app/qr-reader.ts`
  wraps `zxing-wasm/reader` for QR codes only, and `app/qr-wasm.ts` points it at the WASM file the
  build emits under `assets/` and compiles it at startup, before the first unlock (D142, D334); the library's default
  `locateFile` would fetch it from jsDelivr, which `connect-src` (this origin and `wss:` only, D350) refuses anyway. `app/camera.ts`
  opens the camera and sorts its failures into `denied`, `none` and `failed`. The scanner reads a
  frame every 200 ms, at most 640 pixels wide, hands each text to the same `pairingAnswer` or
  `joinOffer` as a paste, and stops every track on success or unmount. Vitest reads back the drawn
  codes with the WASM loaded `?inline` (`vitest.config.ts` lists `.wasm` as an asset). Playwright
  (`e2e/camera.ts`, `e2e/pairing-qr.spec.ts`) wraps `getUserMedia` to open the browser's fake
  camera, now set in `playwright.config.ts` for Chromium and Firefox, and return a canvas stream
  showing the other page's code. Playwright's WebKit swaps `navigator.mediaDevices` for a new object
  shortly after load, so the wrapper goes through the `Navigator.prototype` getter.
- **STUN list (Phase 4, `apps/web`, D209).** `app/stun-settings.ts` parses `stun:host[:port]`
  URLs (DNS name, IPv4 or bracketed IPv6; no TURN, `stuns:` or query; at most 8 of 255 characters,
  lowercased, duplicates dropped) and keeps the list in `localStorage` under `blindvault.stun`, as a
  JSON array read back only when it is exactly what the app writes; anything else is `unreadable`.
  The controller takes a `stun` dependency (`loadStunSettings` in `main.tsx`) and reads it when each
  pairing starts; `iceServers()` in `app/pairing.ts` gives none on the same network only or for an
  unreadable list. `SameNetwork` in `ui/Pairing.tsx` shows the list with Edit and Restore the
  defaults, names its hosts in the hint, and locks the option on for an unreadable list.
  `e2e/pairing-stun.spec.ts` wraps `RTCPeerConnection` in an init script to read the ICE servers
  each session gets.
- **Navigation after a write (`apps/web`, D210).** `Navigation.follow(from, step)` runs a
  write's closing navigation only while `from`, the screen current when the write started, is still
  current, compared by identity; the item editor (new and edit), Duplicate, Restore this version and
  folder creation use it. `Navigation.opening(screen)` numbers each opening of a screen, and the
  detail pane keys a new item's editor by it, so each New item starts at the template picker.
  `e2e/write-navigation.spec.ts` clicks the write and another navigation in one task, so the second
  lands while the write is pending; the e2e helpers that act right after a Save now wait for the
  saved item. Found as a Firefox flake of `refounding.spec.ts` in CI runs 38582869362 and
  38754562281.
- **Gate C tests (Phase 4, `packages/sync`, `packages/vault`, `tests/`, D211).** No production code
  changes. `src/handshake.test.ts` records a finished handshake and replays it against a new
  session of the same identities, with the old payloads and new ones. `tests/pairing.test.ts`
  wraps each side's channel to keep the plaintext of the messages it sends, beside every frame of
  the link, and looks for the Master Key in both; it reuses A's vault for a second pairing after an
  interrupted one; `mitm()` runs four handshakes over two links, a man in the middle with its own
  keys and A's nonce, and checks that the two devices show different SAS. The audit of the Device
  record writes in `session.ts` is recorded under CRYPTO-INV-007.
- **Large backup for the Gate C manual run (`apps/web`, D202).** `e2e/load-fixture.ts` builds the
  load test's vault once in `build()`; `buildVault` locks it for the load test, and `buildBackup`
  exports it as a `.bvault` opened by an export password. `e2e/large-backup.spec.ts` is opt-in
  (`BV_LARGE_BACKUP`, `BV_EXPORT_PASSWORD`), opens the file again in Node with
  `restoreWithPassword` and writes it, for a restore on the device that holds the vault before it
  pairs with a phone. No new dependency.
- **Sync protocol (Phase 5, `docs/sync-protocol.md` §3 to §14, D213).** Specified before any code.
  The reconnection payload reuses the pairing payload's connection fields and encoders inside one
  `Noise_K` message (`prologue_K` in `crypto-spec.md` §13); the session reuses the connection of
  `src/connection.ts`, the framing and channel of the pairing, and the transfer messages of §2.1,
  adding summaries, `committed` for both sides and `retired`. The merge stays in `packages/vault`
  (D182), which a sync transfer calls as a re-admission does.
- **Reconnection payload (Phase 5, `packages/crypto` and `packages/sync`, D214).** In
  `packages/crypto`, `src/noise.ts` adds `sealNoiseK` and `openNoiseK`, one call each for the single
  `Noise_K` message, wiping the transport keys it splits into, and `src/transcripts.ts` adds
  `reconnectionPrologue`. In `packages/sync`, `src/link-fields.ts` holds the fields and encoders the
  pairing payload and the reconnection payload share, which `src/payload.ts` now uses with its bytes
  unchanged (the pairing vectors pass as they were); `src/reconnect.ts` seals and opens the payload
  of `sync-protocol.md` §4 from base45 text, with `ReconnectionError.reason` `version`,
  `not-from-peer` or `malformed`, and returns `m` for `prologue_KK`. The vectors come from
  `tests/vectors/generate.py`, which gains a `Noise_K` of its own over `hashlib` and PyNaCl, checked
  against the official vectors before it writes them. No new dependency.
- **Payload delivery (Phase 5, `packages/sync`, D215).** `src/delivery.ts` defines
  `PayloadDelivery` (send, receive each payload as an async iterable, close), `manualDelivery()`
  (the text to show, `submit` for the text read or pasted) and `memoryDelivery()`, an in-memory pair
  with `intercept` and `inject` that stands for a mailbox in the protocol tests.
  `receiveReconnection` takes the first payload that opens and reports the others. `src/reconnect.ts`
  now seals to and opens from the bytes `version ‖ m`; `encodeReconnectionText` and
  `decodeReconnectionText` hold the base45 of the manual delivery. No new dependency.
- **Mailbox, the Nostr and MQTT adapters (Phase 12, `packages/sync`, D350, D351, D352).** `src/mailbox.ts`
  defines `Mailbox` (publish, subscribe, close over a 32-byte topic), `memoryRelay()` for the
  protocol tests and `mailboxFilter`, which drops bytes out of bounds or seen in the last 10
  minutes, 1,000 at most. `src/relay-socket.ts` keeps one relay connected on the schedule of
  `sync-protocol.md` §4.5 over an injected `OpenRelaySocket`; `src/websocket.ts` is the browser's
  WebSocket behind it and the one file an ESLint rule lets name `WebSocket`. `src/nostr.ts`
  (`nostrMailbox`) signs each event with a fresh key through `@noble/curves`, the key and the
  auxiliary randomness from libsodium, and the event `id` through `sha256` of `packages/crypto`,
  libsodium's `crypto_hash_sha256`. The unit tests serve the relays through a fake socket; the
  signature is checked against the BIP-340 vectors in `test-vectors/bip340.csv`, from
  `bitcoin/bips`. `src/mqtt.ts` (`mqttMailbox`) writes and reads the few MQTT 3.1.1 packets it
  needs itself (`CONNECT`, `SUBSCRIBE`, `PUBLISH`, `PINGREQ` out; `CONNACK`, `SUBACK`, `PUBLISH`,
  `PINGRESP` in) over the same `relayLink`, with the subprotocol `mqtt`: no MQTT client library.
- **The mesh's vault side (Phase 12, `packages/vault`, D349, D351).** A sync merge reports the
  envelopes it wrote, Item Versions included, as `SyncResult.written`, which the mesh forwards to
  its other live sessions; a record already held writes nothing, so forwarding ends by itself.
  `VaultSession.relayTopic()` gives the vault's relay topic from `K_relayTopic`, and `relay` and
  `setRelay` read and write the `relay` key of Local Config, which came with format version 2
  (`record-content.md` §9, `sync-protocol.md` §4.6).
- **Refused sites (Phase 15, `packages/vault`, D372).** `saveRefused` and `setSaveRefused` read and
  write the `saveRefused` key of Local Config, now written as format version 3 while 1 and 2 are
  still read. A change adds or takes out one origin inside the session's queue, so two at once lose
  none (`record-content.md` §9, `extension.md` §6.5).
- **The mesh router (Phase 12, `packages/sync`, D349).** `src/mesh.ts` sits on a `Mailbox` and
  hands each session a `PayloadDelivery`, so a session runs over the relay as over the manual
  delivery. It tries each payload as an answer under the offers awaiting one, matching their
  `sessionId`, then as an offer under every Device record the caller lists, the retired ones
  included; it keeps one session per peer, settles crossing offers by the smaller `deviceId` and
  publishes the kept offer again (D354), drops its own publications and caps refused payloads at 30
  in a sliding minute. Forwarding, reconnection and ending the sessions belong to the coordinator in
  `apps/web`. `mailboxes` joins the Nostr and MQTT adapters of one Local Config into one `Mailbox`.
- **The mesh coordinator (Phase 12, `apps/web`, D349, D354).** `src/app/mesh.ts` runs one `Syncing`
  per peer over the router's deliveries: the flow takes a `relay` delivery in place of the manual
  one, reports what each merge wrote, and takes what the other sessions wrote as it takes local
  writes. `VaultSession.openMesh()` hands the router this device's keys, the topic and every other
  Device record; each session still opens with `openSync`. The controller runs the mesh exactly
  while the vault is unlocked, the device registered and not retired, the relay on, no manual flow
  running and End not pressed, checked at every status change; its `RelayPort` holds no camera,
  unlike the manual sync's port (D296). No new dependency.
- **Automatic sync screens (Phase 12, `apps/web`, D355).** `src/ui/AutomaticSync.tsx` holds the
  relay page, over Devices as the STUN page is, and the sum of every automatic merge;
  `src/app/relay-settings.ts` reads the two lists, naming each problem with `relayUrlProblem`, which
  `packages/vault` exports beside `relaySettingsValid`. The controller adds up each session's results
  as `Syncing` reports them, so the sum outlives the sessions, and clears it on lock; the bar of
  `src/ui/Notices.tsx` and the Devices rows read `meshSessions`. The Playwright run serves a Nostr
  relay from the test with `routeWebSocket`. No new dependency.
- **Manual sync flow (Phase 5, D216).** `packages/sync/src/connection.ts` has a link level,
  `offerLink` and `answerLink`, over the `LinkFields` both payloads share; `startInitiator` and
  `startResponder` build the pairing payload on it, with its bytes unchanged. `packages/vault`
  opens a sync with `VaultSession.openSync`, which checks §3 and hands out the identity, the vault
  ID and the peer's key and name. In `apps/web`, `src/app/sync.ts` runs one side behind a
  `SyncPort`: it seals the link to the peer, shows it through the manual delivery and takes the
  first code that opens, until the DataChannel is open; the controller holds one flow at a time and
  ends it on a lock. `src/ui/Sync.tsx` is the screen, opened from Settings › Devices, reusing the
  pairing's code and paste components. No new dependency.
- **Sync handshake (Phase 5, D217).** `packages/crypto` adds `startNoiseKK` beside `startNoiseXX`
  and `syncPrologue` beside `pairingPrologue`. `packages/sync/src/sync-handshake.ts` runs
  `Noise_KK` over the open DataChannel from the two payloads' `Noise_K` messages and fingerprints,
  reusing `HandshakeError` (`closed`, `invalid`) and the pairing's `noiseChannel`. `src/app/sync.ts`
  in `apps/web` keeps what each side sealed and opened, runs the handshake before `connected`, and
  reports a failed one as `unverified`. No new dependency.
- **Live sync session (Phase 5, D225).** `liveSession` in `packages/sync/src/exchange.ts` runs
  §10 after the device's `committed`: the peer's `committed`, then its transfers and `retired`,
  and the transfers pushed one at a time. `HlcClock` counts the HLCs it issues, so the vault session
  reports a commit that issued one through `SyncGrant.watch`; a merge or the maintenance pass issues
  none. `src/app/sync.ts` in `apps/web` watches from the summary on, pushes after `committed` and
  adds each live merge's result to the sync's; the controller keeps a live sync when Settings
  closes (`leaveSync`), `cancelPairing` ends only the pairing, and the status card, the tablet's
  pill or the phone's status line shows the live sync (`ui/Notices.tsx`, D316).
  No new dependency.
- **Records in a newer format over a sync (Phase 5, D68, D227).** `VaultSession` adds the peer
  to `rejectedPeers` in Local Config, through the `seen` part of a merge plan, in the commit of a
  sync merge that rejected a record for its format or type, and removes it after one that rejected
  none; `SyncGrant.mergeLive`, which the live session uses, never removes it. A re-admission that
  aborts with `unsupported-format` commits the Local Config alone first. `dismissRejectedPeer`
  removes a peer at the user's word. In `apps/web`, `rejectedPeersOf` names the peers for the
  export warning and `IncompleteBackup` offers the dismissal. No new dependency.
- **Sync state in the UI (Phase 5, D226).** `src/app/devices.ts` in `apps/web` gives `syncs` (a
  sync offered at all), `lastSyncOf` (the latest sync with any peer and its name) and
  `peerSyncState` (`syncing` or `live` from the sync's stage). Settings › Devices shows the state on
  the peer's row, and `DeviceStorage` the latest sync below the last backup, both with the time. No
  new dependency.
- **Device rename (Phase 5, D74, D118).** `VaultSession.renameDevice` writes any Device record,
  this device's own and a retired one included, under an HLC above the held one, keeping its other
  fields and unknown keys (D59); it is blocked while the held record is beyond the future-clock
  bound and while the vault is read-only. Settings › Devices has Rename on each listed row, and the
  name is checked as a folder name is, at 64 code points. No new dependency.
- **A reconnection payload of another session or to another device (Phase 5, §4, §5,
  CRYPTO-INV-008).** No code change: `tests/sync.test.ts` seals the payloads of two vaults in
  IndexedDB with the identities and keys their sync grants hold, and delivers them over the
  in-memory delivery before `Noise_KK` on the in-memory transport. The responder's answer of an
  earlier session is refused (`malformed`) and this session's is taken. The initiator's offer of an
  earlier session, replayed first, opens at the responder, as §4.4 allows; the initiator refuses the
  answer to it, and `Noise_KK` fails on both sides, each binding a different offer. A payload sealed
  to a third device, offer or answer, is refused (`not-from-peer`) and the one sealed to this device
  is taken, while the third device opens it. No new dependency.
- **A retired peer and a forged Device record (Phase 5, D31, D41, D45, CRYPTO-INV-015).** No
  code change: `tests/sync.test.ts` retires one of two devices and tells it, after which neither
  opens a sync with the other. With a third Device record held by both, it seals a newer
  non-retired copy of that record with the vault's keys, as anyone holding the vault could, under an
  `hlc` claiming that device, the device that retired it, or the receiver, and sends it in a sync
  transfer each way: each device keeps its retired copy and still refuses that device. A forged
  copy received before the older retirement loses to it at the next sync. No new dependency.
- **Duplicate, out-of-order and repeated messages (Phase 5, §2.1, §10, §12).** No code change:
  `tests/sync.test.ts` sends a transfer in reverse order, which merges as the plain one; a transfer
  holding one record twice, refused (`protocol-error`, D158) with nothing written; and the records
  of a sync again in a later session, which change nothing. Over the in-memory transport it
  duplicates, holds back past the next one, or replays the first of, each message from one device:
  the session ends, the receiver commits nothing before the last message and all or nothing at it,
  and the next sync converges. No new dependency.
- **Identical vaults, one-way and bidirectional changes (Phase 5, §7 to §9).** No code change:
  `tests/sync.test.ts` syncs two identical vaults, which send no record either way and change
  nothing; one device's changes, which reach the other while its older copy of the edited item,
  sent under D223, changes nothing back; and changes on both, which each reach the other in one
  sync. Each case counts the records added, replaced and stored as versions, compares the tree and
  the records held, and a sync after it sends nothing. No new dependency.
- **Child received before its parent (Phase 5, D14).** No code change: `tests/sync.test.ts` syncs
  a subfolder and an item while holding back their parent folder from the transfer; the receiver
  shows both at the root, and once the next sync brings the parent, both devices show them under
  it. No new dependency.
- **Folder trashed while an item is added to it (Phase 5, D14).** No code change:
  `tests/sync.test.ts` trashes a folder on one device while the other adds an item to it, with the
  trash before or after the item by `hlc`, then syncs. On both devices the folder and its earlier
  item are in the trash and the new item, outside that trash operation, shows at the root; once the
  folder is restored from the trash, both show the new item inside it again. No new dependency.
- **Concurrent moves creating a cycle (Phase 5, D14, D171).** No code change: `tests/sync.test.ts`
  moves A into B on one device and B into A on the other, each allowed where it is written, then
  syncs; both devices show the same tree, the folder of the cycle with the greater `hlc` at the
  root and the other below it with its items, whichever device moved last. A cycle of three folders
  written on two devices breaks the same way. No new dependency.
- **Three-device simulation (Phase 5, Gate D).** No code change: `tests/simulation.test.ts` runs
  three devices of one vault in IndexedDB, with seeded random writes to items and folders (create,
  edit, trash, restore, move) and syncs in random pairs whose link is cut, tampered with or
  delivers a message twice. A sync fails only where a failure was injected, and a final round of
  clean syncs leaves the three with the same records, items and folder tree, after which a sync
  moves nothing. No new dependency.
- **Interrupted connection (Phase 5, §9, §10, §12).** No code change: `tests/sync.test.ts` breaks
  the in-memory link at each message of a sync in either direction, and at each message of a live
  transfer. The receiver of the cut direction commits nothing, the sender all or nothing, and the
  next sync leaves both devices with the same records. No new dependency.
- **Sync after a re-admission (Phase 5, D211).** No code change: `tests/readmission.test.ts`
  re-admits a restored device through `Noise_XX`, the SAS and step 4, then syncs it through
  `Noise_KK`; neither device could open a sync before, and after it both hold the changes of both
  in IndexedDB. No new dependency.
- **Recovery Envelope over a sync (Phase 5, D2, D145).** No code change: the merge shared with the
  backup merge takes an envelope of another `phraseId` by last-write-wins, rejects one changed
  under the held `phraseId` (D44) and reports `phraseChanged` (D43) or `phraseSuperseded` (D145,
  D185), which the `synced` screen shows through `MergeNotices`. `tests/sync.test.ts` covers a
  regeneration reaching the other device, two concurrent ones and a later one after a sync;
  `session.test.ts` the D44 rejection over a sync transfer; `apps/web/e2e/sync.spec.ts` both
  notices on screen. No new dependency.
- **Trash and purge over a sync (Phase 5, D7, D94).** No code change: the merge shared with the
  backup merge purges on arrival a tombstone past its purge date, `purgeAt` comes from the
  tombstone's `hlc`, and the trash offers only restore (D143). `tests/sync.test.ts` covers the same
  purge date on both devices and an item and a folder purged on arrival, `session.test.ts` the
  purge on arrival while read-only for a clock gone back (D73), and `apps/web/e2e/sync.spec.ts` the
  same date on both screens with no way to purge by hand. No new dependency.
- **Tombstones over a sync (Phase 5, D224).** `VaultDatabase.commit` deletes only Item Versions.
  `tests/sync.test.ts` covers a stale edit against a purged tombstone, a trashed folder, a purged
  tombstone never held and a purged against an unpurged copy; `apps/web/e2e/sync.spec.ts` an edit
  older than a trash. No new dependency.
- **History cut over a sync (Phase 5, D6, D70).** No code change: `#transferMerge` cuts history
  over held, received and losing versions, and the `synced` screen shows the D70 notice through
  `MergeNotices`, shared with the backup merge. `tests/sync.test.ts` and `apps/web/e2e/sync.spec.ts`
  cover one sync leaving both devices the same 20 versions, with the notice only on the device that
  wrote the dropped loser. No new dependency.
- **Purged items over a sync (Phase 5, D137).** No code change: `#transferMerge` in
  `packages/vault` cuts history against each item's final copy once the whole transfer is merged,
  and `exchange` merges once per transfer. `tests/sync.test.ts` covers a restore from the trash
  reaching a device whose purge ran, and `session.test.ts` the same over a sync transfer in both
  orders and over a backup merge. No new dependency.
- **Item losers on both devices (Phase 5, D223).** `selectRecords` in
  `packages/sync/src/exchange.ts` sends an Item whose `hlc` or format differs from the peer's,
  older too; the merge is unchanged. `tests/sync.test.ts` runs the real `Noise_KK` and exchange
  between two vaults in IndexedDB. No new dependency.
- **Sync summaries and transfer (Phase 5, D222).** `packages/sync/src/exchange.ts` holds
  `selectRecords` (§8) and `exchange` (§7 to §9), with `SyncRefusal` for its callbacks;
  `ChannelSession` sends one message at a time, `abort` after the message being sent, and
  `SyncSession` gains `exchanging`, `live` and `retire`. `SyncGrant` in `packages/vault` gains
  `summary`, `records` and `merge`, the last on the re-admission merge refactored as
  `#transferMerge`. `src/app/sync.ts` in `apps/web` runs the exchange after `connected` and shows
  `synced` with the merge's result. No new dependency.
- **Device clock gone back (Phase 5, D221).** `apps/web/src/app/clock.ts` holds `clockNoticeOf`,
  when writing resumes and whether D149's ways out apply, and `WritableTimer`, one `setTimeout`
  re-armed in steps past its limit; the controller exposes `clockNotice` and re-renders when the
  timer fires. The HLC itself stays in `packages/vault/src/hlc.ts`. No new dependency.
- **Retirement during the sync session (Phase 5, D220).** `Syncing.recheck()` in
  `apps/web/src/app/sync.ts` runs D219's check again, one check at a time; the controller calls it
  after `retireDevice` and `mergeBackup`. Settings keeps the sync on screen while its peer turns
  retired. No vault change, no new dependency.
- **Retired peer at `Noise_KK` (Phase 5, D219).** `SyncGrant` in `packages/vault` gains
  `peerRetirement`, the peer's retired Device record read again from storage and verified, and
  `mergeOwnRetirement`, which merges a received `retired` only when it is this device's own record,
  retired; both refuse with `SyncRejectedError`. `openSync` takes a purpose, `sync` or
  `retirement`. `src/app/sync.ts` in `apps/web` sends `retired` and `abort` before showing the sync
  as connected, and merges a `retired` it receives; Settings lists the retired devices with
  "Tell {name}". No new dependency.
- **Sync session messages (Phase 5, D218).** `packages/sync/src/message-codec.ts` holds the strict
  codec that `messages.ts` (pairing) and `sync-messages.ts` (sync, §11.1) apply with their own
  schema and abort reasons; `channel-session.ts` holds the session over the Noise channel that
  `PairingSession` and `SyncSession` extend, each with its error. `packages/crypto` exports
  `readHlc` and `hlcValue`, the header's HLC rule, for the summary entries. `src/app/sync.ts` in
  `apps/web` wraps the channel in a `SyncSession` after `Noise_KK`, sends `abort` with `ended` or
  `locked`, and shows the peer's. No new dependency.
- **Pairing payload and connection (Phase 4, `packages/sync`).** `src/base45.ts` is RFC 9285 with
  strict decoding. `src/payload.ts` encodes and decodes the payload v1 of `pairing-protocol.md` §3
  as bytes, with `PayloadError.reason` `version` (the UI asks to update), `malformed`, `wrong-role`
  or `wrong-session`; encoding runs the decoder's checks, so an invalid payload is never shown, and
  the text decoder removes only line breaks and tabs, because the space is a base45 character.
  `src/sdp.ts` reads the payload fields from the gathered local description (UDP host and srflx
  candidates of component 1, srflx first, at most 8) and rebuilds the peer's description from its
  payload. `src/connection.ts` (`startInitiator`, `startResponder`) generates an ECDSA P-256
  certificate per session, stops gathering at `complete`, the first srflx candidate or 10 s, and
  resolves with a `Transport` once the initiator's DataChannel is open; closing the transport waits
  up to 2 s for the channel's own close before closing the connection, because Firefox and WebKit
  otherwise report the close to the peer as an error. The payload's other fields (session ID,
  commitment, "holds a vault", formats) come from the caller. The vectors are in
  `test-vectors/pairing-v3.json`, from `tests/vectors/generate.py`. `connection.ts` needs a
  browser, so it is outside the Vitest coverage and covered by `e2e/connection.spec.ts`: Playwright
  on a page served by Vite from the package source (`playwright.config.ts`, on `127.0.0.1` because
  Playwright's Firefox gathers no candidate on `localhost`), two browser contexts pairing LAN-only by
  the base45 texts in Chromium, Firefox and WebKit, including a fingerprint changed in either
  payload, which never connects. The responder holds a fake camera before it gathers, as the
  scanning device does in QR pairing (D161), so its host candidate is a raw IP address: without
  it, in the Playwright Linux image both sides sent only mDNS names, and WebKit never connected
  while Chromium and Firefox did; the mDNS-only case stays the roadmap's real-device measurement. `@playwright/test` and `vite` are devDependencies of
  `packages/sync` at the versions `apps/web` already uses; the root `test:e2e` runs this suite
  before the app's.
- **Checked password fills (Phase 3).** Playwright's `fill` focuses a field, then types into whatever
  has the focus, without checking. `apps/web/e2e/password.ts` (`fillPassword`) checks the value
  landed and otherwise fails at once, saying whether the field was recreated or the focus moved; it
  never retries, so a screen that drops what was typed still fails. `e2e/fill-password.spec.ts`
  covers both failures. `restore.spec.ts` uses it for its unlocks, where a WebKit run once lost the
  password after Lock without a cause found in 52 repeated runs.
- **Key handles.** Keys never leave `packages/crypto` as bytes: a key is an opaque object whose
  bytes sit in a private field, used only by `crypto` functions. Every handle is registered in a
  keyring; lock wipes them all with `sodium_memzero`, and any later use throws (CRYPTO-INV-005,
  CRYPTO-INV-010).
- **Argon2id worker.** The worker entry lives in `packages/crypto` and loads its own libsodium;
  `apps/web` starts it through Vite's worker import (`import KdfWorker from
  '@blindvault/crypto/kdf.worker?worker'`, bundled as its own module worker) and hands a port to
  `deriveDeviceKek` or `calibrateDeviceKek`, which take any `KdfPort` (tests run the handler
  in-process). One request per port: the password is transferred to the worker and wiped on both
  sides, it returns the Device KEK, and the client terminates the port. Parameters outside the
  accepted range are refused before the worker is asked. Since no code loads after the first unlock
  (D142, D191), `apps/web` starts one worker per window at startup (`SharedKdf` in
  `src/app/kdf.ts`): it serves one request at a time, a terminated port only releases its request,
  and a key that comes back for a released request is zeroed. The strength dictionaries also load
  at startup (`preloadStrength`), and the controller's `start` waits for both.
- **Strength worker (D362).** Password health rates its passwords in a second worker of the window,
  `src/app/strength.worker.ts`, also started at startup and never replaced. Its client
  (`PasswordRater` in `src/app/password-health.ts`) sends one bare string at a time and gets
  `{score, reason}` or `null` back, `reason` a code of a closed list for a weak password (D369);
  `start` waits for it to load, but its failure does not keep the vault closed: the
  page says the passwords could not be checked. Vite bundles a worker apart from the page, so the
  build carries the dictionaries twice (2.2 MB more, before compression). `strength.ts` uses `import
  type`, since an inline `type` keeps the import and would put libsodium in this worker.
- **Load at unlock.** Unlock decrypts every record into memory. An Item Version's `itemId` is
  encrypted, so versions cannot be found per item without decrypting, and search (D132) needs the
  whole state anyway. A load test (2,000 items × 20 versions) checks the cost in Phase 1.
  - **Load test** (`apps/web/e2e/load.spec.ts`, opt-in: `BV_LOAD_TEST=1 pnpm exec playwright
    test e2e/load.spec.ts --workers=1`). `e2e/load-fixture.ts` builds the vault in Node through
    `VaultSession` (2,000 login items, each edited 20 times: 42,002 records with the Vault Key and
    Device records), the Device KEK coming from the Argon2id worker entry run in-process. The
    spec writes it into the browser's IndexedDB and times the Unlock click to the unlocked vault,
    against an empty vault at the same Argon2id parameters (`opslimit` 3, 64 MiB).
  - **Measured** on 2026-10-12, Apple M1, 16 GB, Playwright 1.63.0 browsers, one browser at a
    time, two runs each:

    | Run | Empty vault | 42,002 records, first | After the fixes below |
    | --- | --- | --- | --- |
    | Chromium | 211–232 ms | 9.2–10.3 s | 8.0 s |
    | Firefox | 316–446 ms | 14.4–15.3 s | 11.7–12.5 s |
    | WebKit | 217–233 ms | 61.1–64.5 s | 6.0–6.5 s |
    | Node, records in memory, `VaultSession.unlock` only | | 11.8 s | 5.8–6.2 s |

    Reading the 42,002 records with `getAll` takes 130–210 ms in every browser; libsodium is about
    3% of the time, and the tree and the search index under 15 ms. Two fixes came out of it:
    - `VaultDatabase.records()` read `IDBRequest.result` once per record, which is quadratic in
      WebKit: with 4,202 records it took 535 ms there, and 15 ms once each `result` is read once
      (`database.test.ts` › reads each request’s result once).
    - `encodeCbor` passes `chunkSize: 256` to cbor2, which allocated a 4 KiB writer for each map
      key it sorts. The encoded bytes do not change (the CBOR and record vectors pass).

    What remains is mostly CBOR: the re-encode check of `crypto-spec.md` §14 on the envelope and
    the content, and `itemContentLength` encoding the item again for the cap (§9.5 step 9). No
    unlock target is set.
- **IndexedDB layout.** Database `blindvault-<vaultId>` (D79) with three object stores: `records`,
  keyed by `[recordType, recordId]` (D158) with no other index; `localConfig`, holding the one
  Local Config value (`record-content.md` §9), written in one transaction with `records` (D82);
  and `blobs`, keyed by `blobId` (32 bytes), each value an attachment's blob as written
  (`attachments.md` §4), added by schema version 2 with no data migration.
- **Storage (`packages/storage`).** It imports only `@blindvault/crypto` (ESLint, covered by
  `tests/boundaries.test.ts`) and never parses records or Local Config. `vaultId` in names is
  lowercase hex, and the vault's Web Lock has its database's name.
  - **Sealed records only.** A record is accepted as `EncryptedRecord`, whose `RecordEnvelope`
    type only `encodeEnvelope` (and so every `seal*` function) produces; `VaultSession`'s
    `StoredRecord` is the same type. A commit also decodes each envelope (steps 1 to 5 of
    `crypto-spec.md` §9.5, nothing decrypted) and refuses one whose header is not its key, before
    any write. Each value is copied before it is written, since IndexedDB stores a view's whole
    underlying buffer.
  - **Blobs (D278).** A blob is accepted only with a 32-byte `blobId`, a length of 42 to
    10,488,521 bytes and a BLAKE2b-256 equal to its `blobId`, checked before any write; storage
    never decrypts one. A new attachment's blob goes in the commit of its item (`putBlobs`); a
    received one in its own transaction (`putBlob`), not written again when held. `deleteBlobs`
    serves collection, and `clear` clears the blobs too.
  - **Deletes (D224).** A commit refuses a delete of anything but an Item Version, before any
    write, so no tombstone is ever removed (CRYPTO-INV-013); `clear` replaces the whole vault
    (D153). `MemoryStore` in `packages/vault` applies the same rule.
  - **Commits.** One `readwrite` transaction with `durability: 'strict'`; a request that throws
    aborts it, so nothing queued before it commits. On `versionchange` (erase or upgrade in another
    app window) the connection closes instead of blocking it, and later calls throw
    `StorageClosedError`.
  - **Schema.** `MIGRATIONS[n]` moves version `n` to `n + 1` inside the `versionchange`
    transaction. A database at a higher version than this app knows is refused
    (`UnsupportedSchemaError`), never opened, rewritten or deleted.
  - **Web Locks.** Requests are `ifAvailable`, or `steal` for take-over, so no app window waits
    behind another; a held lock reports a take-over through `lost`, and the app then locks the
    vault (D51). The installation guard is `blindvault-installation` (D97, D108).
  - **Startup cleanup (D89, D96, D154).** Run under the installation guard: deletes every
    `blindvault-<vaultId>` database without Local Config, then each committed database another
    committed one names in `replacesVaultId`, only if its Web Lock is free, and finally clears that
    `replacesVaultId` once the replaced database is gone, read and rewritten in one transaction.
    `apps/web` passes the reader of `replacesVaultId` from `packages/vault`.
  - **Persistence.** `requestPersistence()` and `storageStatus()` wrap `persist()`,
    `persisted()` and `estimate()`, reporting `null` where the browser gives nothing.
- **App window lifecycle (`apps/web/src/app/controller.ts`).** One `VaultController` per app
  window wires `packages/vault` to `packages/storage` and implements no cryptography. At start it
  runs the cleanup under the installation guard, then holds the vault's Web Lock or shows the
  take-over screen (D51); a lost lock locks the vault. Creation holds the installation guard until
  its one commit; every lock bumps an epoch, and a creation or unlock started before it is aborted
  with nothing persisted (D104). The Device record name is "<browser> on <system>" from the user
  agent, which never chooses the layout (D15).
- **Locks while unlocked.** `LockTimers` runs the inactivity lock (user input restarts it) and the
  hidden-app lock (`visibilitychange`, 0 locks at once) independently, from the vault's
  preferences (D54, D151). Ctrl/⌘ + Shift + L locks. Navigation resets to the vault root on lock.
- **Navigation (D167).** An in-memory screen stack: a list (all items, a folder or the trash),
  then at most one detail (an item, its editor, a new item) or Settings; no router. ESLint forbids `history.pushState`,
  `history.replaceState` and writing `location.hash`, `search`, `assign` and `replace` in
  `apps/web/src` (covered by `tests/boundaries.test.ts`); Playwright checks the URL and history
  length after the flows.
- **Layouts (D15).** `useLayout` reads two width media queries (640 and 1024 px); the three shells
  place the same panes and hold no vault or security logic.
- **Password strength (D71).** zxcvbn-ts with the common, English and Portuguese dictionaries,
  loaded on first use; feedback in the UI language; score 4 required before create or change.
- **Item editor (`apps/web/src/app/item-draft.ts`).** The editor holds a draft of text as typed
  and converts it to the session's `ItemInput` with the rules of `record-content.md` §3–§4,
  reported per field; the session checks the content again when it writes. Empty fields are not
  written, title and labels are trimmed, single-line values other than secrets are trimmed, a seed
  phrase is normalized (`normalizeSeedPhrase`) and a bad BIP39 checksum is shown, not refused.
  Editing loads the item's fields in order, then the template roles it lacks, empty, so saving
  untouched content writes nothing (D165). A TOTP field takes an `otpauth://` URI or a bare TOTP
  secret in a masked input, parsed by `parseOtpauthUri` or `parseTotpSecret` into the stored map;
  the URI is not kept, and an empty input keeps the stored value. Panes read the session again
  after each write; the session is the only state.
- **Folders (D14, D171).** The folder pane and the move targets come from the tree the session
  derives, so orphans and cycles show as on every device. A folder's move targets leave out its
  displayed subtree; the session still refuses a cycle or a target in the trash. A folder list
  shows its subfolders, then its items; a new item starts in the folder shown. Trashing or
  restoring a subtree that holds read-only records is refused as a whole, and the UI lists those
  records and why (overview §6). The trash lists folders with Restore only (D143).
- **Duplicate and history (D135, D140, D156, D169).** `VaultSession.duplicateItem` writes the
  current content under a new ID and a fresh HLC, with no history, its title followed by the
  localized suffix the UI passes; it goes in the folder where the tree shows the original, the
  vault root for an orphan. It refuses content from a newer app version, an item in the trash, and
  a title or item the suffix takes past its cap, writing nothing; an item beyond the future-clock
  bound is copied. The history view lists the Item Versions newest first, secrets masked, each
  restorable as a new edit, and says that old values stay until the original is trashed and
  purged, and how to remove them; neither Duplicate nor History is offered in the trash.
- **Passkey unlock (§5.5, D75, D84, D120, D172, `apps/web/src/app/passkey.ts`).** The only
  WebAuthn calls: `create` and `get` with `userVerification: "required"` and the PRF evaluated at
  the PRF input, a random challenge (no server checks it), a random user ID and no attestation.
  Support is detected from `getClientCapabilities()` where the browser has it, otherwise by the
  ceremony. Each ceremony runs first in the click, while its user activation lasts; then the
  controller reads the UV flag and derives the PRF KEK in `@blindvault/crypto` and, at setup,
  checks the local password, and `VaultSession.setPasskey` wraps the Master Key with
  `purpose ‖ vaultId ‖ localConfigId`. A PRF output only at a later get is fetched with a second
  prompt. The setup says what then protects a lost device, and for a backup-eligible credential
  that the vault depends on its platform account. A credential that ends up wrapping nothing, after
  a wrong password, a lock or a failure, and a removed one are signalled with
  `signalUnknownCredential` where the browser has it; otherwise the UI says to delete it by hand.
  Playwright drives it with Chromium's virtual authenticator, which never returns an assertion
  without UV when UV is required, so the test clears the UV flag of a real assertion to stand for a
  client that does not honor it.
- **Search (D132, `apps/web/src/app/search.ts`).** An in-memory index built from the derived tree
  while a query runs: titles, tags, the folder names on the item's path, notes and the values of
  every field type but `secret`, `totp` and `seed-phrase`. Text and query are NFKD, without marks,
  lowercase; every term must match. It covers items not in the trash, across folders. The index
  is cleared whenever no search runs and when the shell unmounts on lock; the query is React state
  only, never in `localStorage`, the URL or the history. Ctrl/⌘ + K focuses it.
- **Secrets in the UI (overview §13.2).** Secret, seed-phrase and TOTP-secret values show a
  fixed-length mask until the user reveals them, in every layout; the detail pane is keyed by
  item, so a reveal never carries to another item. In the editor a masked secret is a password
  input, which cannot hold line breaks: a multi-line secret shows the mask until revealed, so
  masking never alters it. Only `http` and `https` URLs get an open link (D83). A TOTP field
  shows its current code unmasked, recomputed with `totpCode` at each time step, and its TOTP
  secret masked (D127).
- **Clipboard (D54, D127, D151, `apps/web/src/app/clipboard.ts`).** A secret, seed phrase, TOTP
  secret or TOTP code is copied only from its Copy button, without being revealed. One guard per
  app window schedules the clear after `clipboardClearSeconds`, refusing a value outside 10–120;
  a newer copy restarts it. Browsers refuse a clipboard write from a page in the background, so a
  timeout that passes without focus clears on the next focus, and a lock clears at once or on the
  next focus the same way. The clear writes an empty string, and a refused clear is dropped: the
  UI says clearing is not guaranteed.
- **Password generator (D128).** The editor's generator calls `generatePassword` or
  `generatePassphrase` from `packages/crypto` and puts the value straight into the field; its
  settings (mode, length, sets, words) are the only thing kept, in `localStorage` under
  `blindvault.generator`, read back with every invalid value replaced by its default.
- **i18n.** UI copy in `en` and `pt-BR` from Phase 1; template role names are localized, so a
  field without a label reads in the viewer's language (D165).

## Dependencies

Every dependency is listed here with its justification. Versions are pinned exactly in
`package.json` and resolved only once they are at least 14 days old (`minimumReleaseAge`). No
dependency may run install scripts (`onlyBuiltDependencies: []`).

### Development tooling

| Dependency | Where | Justification |
| --- | --- | --- |
| `typescript` 6.0 | root | Strict typing (stack). Held on 6.0 because `typescript-eslint` 8 supports `<6.1`. |
| `eslint`, `@eslint/js`, `typescript-eslint`, `globals` | root | Linting with type information (`strictTypeChecked`) and the package-boundary rule. |
| `prettier` | root | Formatting. Markdown is excluded so the normative docs keep their hand formatting. |
| `@types/node` 26 | root, `apps/web` | Types for config files and tests running in Node. Matches the pinned Node major. |
| `vitest`, `@vitest/coverage-v8` | each package, `tests`, `apps/web` (`vitest` only) | Unit tests (stack) and the 95% coverage gate on `packages/*`. |
| `@playwright/test` | `apps/web` | End-to-end tests on Chromium, Firefox and WebKit (stack). |
| `@axe-core/playwright` 4.14.0 | `apps/web` | Runs axe-core, Deque's rule engine for WCAG, inside Playwright pages: `e2e/axe.spec.ts` checks every screen against WCAG 2.2 A and AA in both themes and at the three layout widths (D238). Writing those rules by hand would mean reimplementing contrast, name and ARIA computations axe already tests across browsers. Brings `axe-core` 4.14.0 (MPL-2.0); its only peer is `playwright-core`, already here. No install scripts. Test only, never bundled. Phase 7. |
| `vite`, `@vitejs/plugin-react` | `apps/web` | Build and dev server (stack). |
| `tailwindcss`, `@tailwindcss/vite` | `apps/web` | Styling (stack). |
| `@types/react`, `@types/react-dom` | `apps/web` | Types for React. |
| `fake-indexeddb` 6.2.5 | `packages/storage`, `tests`, `apps/web` | An in-memory IndexedDB for Vitest in Node, which has none; the storage tests and the vault-over-IndexedDB test run on it, and Playwright covers real browsers. No runtime dependencies, no install scripts. Test only, never bundled. Phase 1. |
| `kyber-py` 1.2.0 (Python, MIT or Apache-2.0) | `tests/vectors/generate.py`, through `uv` inline metadata | ML-KEM-768 for the independent X-Wing of the vector generator (`crypto-spec.md` §15, D337), with X25519 from PyNaCl and SHA3-256 and SHAKE256 from `hashlib`: the X-Wing vectors are then not computed by the libsodium they test. Pure Python, no dependencies; it reproduced the pinned libsodium's X-Wing key pair, deterministic encapsulation and shared secret byte for byte when D337 was decided, through its `_keygen_internal` and `_encaps_internal`, the FIPS 203 internal functions that take fixed seeds. Released 2025-12-17. Test only, never bundled. |

### CI and release

Every GitHub Action is pinned to a commit, with its version in a comment, and every Docker image to a digest.

| Dependency | Where | Justification |
| --- | --- | --- |
| `actions/setup-java` v6.2.0 | `.github/workflows/ci.yml`, job `android`; `.github/workflows/release.yml` | Installs Temurin 21.0.13+9, the exact JDK of `android.md` §2; the runner's own JDK changes with its image. GitHub's own action. Phase 10. |
| `actions/attest-build-provenance` v4.2.2 | `.github/workflows/release.yml` | Signs the release files with a build provenance attestation (Sigstore, through GitHub), the signing of overview §12 (D194). Anyone can check a file with `gh attestation verify`, with no key of the project to distribute. Phase 3. |
| `apksigcopier` 1.1.1 | `apps/android/build/sign.sh`, the APK check of `docs/build.md` | Copies the published APK signature onto a locally built unsigned APK, so a rebuild compares bytes with the signed release (D270), the tool F-Droid's reproducible builds use. GPL-3.0-or-later, Python, run on the maintainer's or a verifier's machine and never bundled or run in CI; the latest release (2023-02-08). It calls `apksigner` from build tools 36.0.0, which also signs (`sign.sh`) and, with `aapt2` and `zipalign`, builds the registration APK (`registration-apk.sh`). Phase 10. |
| `cloudflare/wrangler-action` v4.1.3, `wrangler` 4.152.0 | `.github/workflows/release.yml`, job `deploy` | Uploads the release's archive to Cloudflare Pages by direct upload (D228, D230), Cloudflare's own action and CLI. The action is pinned by commit; it installs the exact `wranglerVersion` with npm, without a lockfile, in a directory that is not uploaded, and `WRANGLER_SEND_METRICS=false` turns off wrangler's usage data. It holds the Pages token only in that job, under the `cloudflare-pages` environment. Phase 6. |
| `nginx` 1.30.5 (Alpine image) | `apps/web/e2e/self-hosting/serve.sh`, CI job `self-hosting` | Serves the build with `deploy/nginx/blindvault.conf` for the self-hosting test (D195). Pinned by digest; the stable line. Test only. Phase 3. |
| Firefox 162.0 (Mozilla's Linux build) | `.github/workflows/ci.yml`, job `extension-firefox` | Runs the extension's popup and session host in Firefox through Marionette (`apps/extension/e2e/firefox`, D346): Playwright's own Firefox cannot open a `moz-extension:` page. Downloaded from `ftp.mozilla.org`, its SHA-256 pinned from the release's `SHA256SUMS` and checked before it is unpacked. No driver binary: the tests speak Marionette themselves (`e2e/audit/lib/firefox.ts`). Test only. |
| `caddy` 2.11.4 (Alpine image) | `apps/web/e2e/self-hosting/serve.sh`, CI job `self-hosting` | Serves the build with `deploy/Caddyfile` for the self-hosting test (D195). Pinned by digest. Test only. Phase 3. |

### Runtime

| Dependency | Where | Justification |
| --- | --- | --- |
| `react`, `react-dom` | `apps/web` | UI (stack). |
| `libsodium-wrappers-sumo` 0.8.4 | `packages/crypto` | Every primitive of `crypto-spec.md` §2 (stack, §5.1). The sumo build is needed for `crypto_pwhash` and `crypto_kdf`. Same line as BlindPass. Phase 1. |
| `cbor2` 2.3.0 | `packages/crypto` | Deterministic CBOR with a strict decoder (D10), chosen at Gate 0 (below). Phase 1. |
| `@scure/bip39` 2.4.0 | `packages/crypto`, `packages/vault` | BIP39 encoding of the Recovery Phrase (D2), the passphrase word list (D128) and seed-phrase word checks (stack). Encoding only: its PBKDF2 seed is never used, and its entropy comes from libsodium's RNG, never from its own generator. Its one dependency, `@noble/hashes` 2.4.0, supplies the SHA-256 of the checksum. Same line as BlindPass. Phase 1. |
| `@zxcvbn-ts/core` 3.0.4, `@zxcvbn-ts/language-common` 3.0.4, `-language-en` 3.0.2, `-language-pt-br` 3.0.2 | `apps/web` | Local password strength at score 4 (D71) and the export password guess estimate (D134). Phase 1. |
| `qrcode-generator` 2.0.4 | `apps/web` | Draws the pairing and re-admission QR codes (D208): MIT, no dependencies, gives the module matrix, so React draws the SVG without injected markup. Chosen in the Phase 0 spike. Phase 4. |
| `zxing-wasm` 3.1.4 | `apps/web` | Reads the other device's QR code from the camera (D208): MIT, ZXing-C++ in WASM, the reader alone (953,527 bytes of WASM, 416 kB gzipped in the build, loaded and compiled at startup, before the first unlock (D142, D334), from the app's origin). Read every code in the Phase 0 spike on Safari, which has no `BarcodeDetector`. Its dependencies are types only (`@types/emscripten`, `type-fest`). 3.1.5 was under 14 days old. Phase 4. |
| `fflate` 0.8.3 | `packages/vault` | Reads the zip imports, 1Password `.1pux` and Dashlane `.zip` (D123, D125): MIT, no dependencies, no install scripts, pure JavaScript with no WASM; the import uses only its unzip code. The browser has no zip reader (`DecompressionStream` inflates a stream, not an archive), and writing one means parsing a central directory from an untrusted file by hand. Same library as BlindPass (`^0.8.2`); 0.8.3 (2026-05-16) fixes a buffer over-read in Zip64 extra fields. **Use `unzipSync` only.** It inflates each entry into a buffer of the size its header declares, so the output can never exceed that size: checked on 2026-11-10 with a 50 MB entry declared as 10 bytes, which came out as 10 bytes. The 100 MB and 10,000-entry caps (D130) are therefore enforced in its `filter` on `originalSize` and the entry count, before anything is inflated. The async `unzip` treats large entries' size as a hint and can grow past it, and BlindPass's `filter` sums `size`, the compressed size: neither is copied. Phase 8. |
| `@noble/curves` 2.4.0 | `packages/sync` | Schnorr signatures over secp256k1 (BIP-340), which every Nostr event carries (D348) and libsodium does not offer. Security-sensitive, explicitly approved on 2026-12-19 (D350). MIT, by the author of `@scure/bip39`; its one dependency, `@noble/hashes` 2.4.0, is already in the tree through it. Used only by the Nostr adapter, only to sign: each event gets a fresh key, and BIP-340 its auxiliary randomness, from libsodium's RNG, never from its own generator, and no signature is ever checked, since a relay is not trusted and authentication comes only from `Noise_XKpsk3`. Nothing of the vault is signed: the event carries the topic and an opaque payload. 2.5.0 and 2.5.1 were under 14 days old. Phase 12. |

Copied, not depended on: the icons in `apps/web/src/ui/icons/`, from `lucide-static` 1.61.0
(ISC; some, as `lock` and `plus`, derive from Feather, MIT), both notices in `icons/LICENSE` (D233).

Copied, not depended on: the fonts in `apps/web/src/fonts/` (D316), six `woff2` files taken from the
npm packages `@fontsource-variable/instrument-sans` 5.3.0 and `@fontsource/ibm-plex-mono` 5.3.0 (the
subsets Google Fonts serves), both under the SIL Open Font License 1.1, both notices in
`fonts/LICENSE`. Instrument Sans as one variable face (weights 400 to 700) and IBM Plex Mono at 500
and 600, the faces the prototype loads, each in the latin and latin-ext subsets; a character outside
them falls back to the system font. The files are committed, not fetched at build time: Vite hashes
them into `assets/`, `asset-manifest.txt` lists them, so the service worker precaches them and the
reproducible build covers them, and `font-src 'self'` lets no font come from anywhere else. No
package is added: a font package would bring only these files and its CSS, which `index.css`
declares itself.

### Review before v1.0 (Phase 8, 2026-11-11)

Every dependency of every workspace package was checked against the tables above, with
`pnpm audit`, `pnpm outdated -r`, `pnpm licenses list --prod` and the registry's publish dates.

- **Runtime tree.** 20 packages reach the app: the 12 direct runtime dependencies above (the four
  `@zxcvbn-ts` packages count as four) and 8 of theirs, `libsodium-sumo`, `@noble/hashes`,
  `@cto.af/wtf8`, `scheduler`, `fastest-levenshtein` (of `@zxcvbn-ts/core`), and
  `@types/emscripten`, `type-fest` and `tagged-tag` (types of `zxing-wasm`, nothing bundled). Licenses:
  17 MIT, 2 ISC, 1 MIT or CC0-1.0. `pnpm audit --prod` reports no known vulnerability. Nothing runs
  install scripts.
- **Tooling advisories, fixed.** `vite` 8.3.1 (GHSA-587h-7wmj-h5pm, high, and five more of the dev
  server and `launch-editor`), `vitest` 5.0.2 through `@vitest/mocker` (GHSA-qxg6-89mg-rqv8,
  GHSA-xp26-3454-mjgp) and `source-map-js` 1.2.1 through `@tailwindcss/vite`
  (GHSA-68fv-2mgg-jv7q, high) are updated to `vite` 8.3.5, `vitest` and `@vitest/coverage-v8`
  5.0.5 and `source-map-js` 1.2.2, each over 14 days old. They concern the dev server, the test
  runner and source maps at build time; none of them ships in the app.
- **Tooling advisory, accepted.** `minimatch` 10.2.6 through `eslint` (GHSA-g3hv-75wg-m249,
  moderate): a denial of service from crafted glob patterns. ESLint only matches the repository's
  own patterns, and the fix is `minimatch` 11, outside the range `eslint` 10.13.0 declares. It goes
  when `eslint` takes it.
- **Runtime updates, not taken.** `react` and `react-dom` 19.3.1, `zxing-wasm` 3.1.6 and `cbor2`
  2.4.1 fix no advisory; `cbor2` is the record serializer, so a change to it needs its own review
  against D10 and the CBOR vectors. `@zxcvbn-ts` 4 changes the strength estimate that D71 and D134
  set thresholds on. `typescript` stays on 6.0, as above. Each is a change of its own, with the
  tests of what it touches.

Each is pinned to an exact version at least 14 days old when its phase adds it. Runtime
cryptographic, serialization and protocol dependencies of later phases are added with their phase.
The ones already chosen are below.

### Android app (Phase 10, chosen, D290)

Chosen with `docs/android.md`; each lands in `apps/android` with the code, at a version at least 14
days old then, Maven artifacts checked by hand against the same rule and recorded with their SHA-256
in Gradle's dependency verification (`apps/android/gradle/verification-metadata.xml`). The shell
landed with the Gradle wrapper, the Android Gradle Plugin, `androidx.webkit`, JUnit and `org.json`;
`androidx.credentials` landed with the credential provider. What the APK carries is listed below the
table; the build's own closure (the plugin's hundreds of artifacts) is pinned only by that file, by
SHA-256, and not listed by hand. `aapt2` is one artifact per operating system: the file has Gradle's
hash of the macOS one and hand-made hashes, from Google Maven, of the Linux one CI uses and the
Windows one.

| Dependency | Justification |
| --- | --- |
| Gradle wrapper 9.8.2, with `distributionSha256Sum` | Builds the APK; the wrapper pins Gradle and checks its download. Used in the Phase 10 spike. |
| Android Gradle Plugin 9.5.1 | Google's build of an APK; compiles Kotlin itself (Kotlin 2.2.10), with no separate Kotlin plugin. Used in the spike. |
| `androidx.webkit` 1.18.0 | `WebViewAssetLoader`, which serves the `apps/web` build on an `https:` origin, and `addWebMessageListener`, the origin-checked bridge (`android.md` §3, §9). The platform has neither. Used in the spike. |
| `androidx.credentials` 1.6.0 (2026-04-08) | The credential provider's request and response types and `CallingAppInfo.getOrigin(allowlist)`, the check of a privileged browser (`android.md` §7.3). The platform API alone carries passkeys as untyped bundles whose keys are this library's conventions, so the provider would copy them, and the origin check, by hand. Security-sensitive: approved by the maintainer for D290. `credentials-play-services-auth` is not used. |
| JUnit 4.13.2 | The Kotlin unit tests on the JVM (`android.md` §13). Test only, never in the APK. |
| `org.json:json` 20260814 (2026-08-14) | The reference `org.json`, for the Kotlin unit tests: Android's `org.json`, on which the bridge's validation runs in the app, is a stub on the JVM. The alternatives were Robolectric, much larger, or a JSON parser written by hand. A known difference: the reference refuses a duplicate key where Android's keeps the last, which matters nothing here, since the window's `JSON.stringify` writes none. Test only, never in the APK. |
| Temurin JDK 21.0.13+9 (2026-10-20) | Runs Gradle and the compilers (`android.md` §2); the same exact version in CI (`actions/setup-java`) and on the maintainer's Mac, so a rebuild can match CI's APK. |
| Android SDK platform 36, build tools 36.0.0 | `compileSdk` and `buildToolsVersion` (`android.md` §2). Installed by `sdkmanager`, which checks each package's hash against Google's repository; CI installs exactly these. |

**In the APK**, `releaseRuntimeClasspath`: `androidx.webkit` 1.18.0 (2026-10-21) and `androidx.credentials`
1.6.0 (2026-04-08), and what they bring: `androidx.annotation` 1.8.1 (with `annotation-jvm`) and
`annotation-experimental` 1.4.1; `androidx.core` and `core-ktx` 1.15.0; `androidx.collection` 1.4.2 (with
`collection-jvm`); `androidx.biometric` 1.1.0, which `androidx.credentials` needs, and with it
`androidx.appcompat` and `appcompat-resources` 1.2.0, `androidx.activity` 1.1.0 and `androidx.fragment`
1.2.5 (the shell's code uses the platform's BiometricPrompt, not this library);
`androidx.lifecycle` `lifecycle-common`, `lifecycle-runtime`, `lifecycle-livedata`,
`lifecycle-livedata-core`, `lifecycle-viewmodel` and `lifecycle-viewmodel-savedstate` 2.6.2;
`androidx.arch.core` `core-common` and `core-runtime` 2.2.0; `androidx.savedstate` 1.2.1;
`androidx.concurrent:concurrent-futures` 1.1.0; `androidx.profileinstaller` 1.3.0,
`androidx.startup:startup-runtime` 1.1.1 and `androidx.tracing` 1.2.0; `androidx.versionedparcelable`
1.1.1; the view libraries `androidx.cursoradapter`, `customview`, `drawerlayout`, `interpolator`,
`loader`, `vectordrawable`, `vectordrawable-animated` and `viewpager` (1.0.0 to 1.1.0, from 2019 to
2020); `com.google.guava:listenablefuture` 1.0 and `org.jspecify:jspecify` 1.0.0; the Kotlin standard
library 2.2.10 (2025-08-13), which the plugin's Kotlin adds, `kotlinx-coroutines-core`,
`kotlinx-coroutines-core-jvm`, `kotlinx-coroutines-android` and `kotlinx-coroutines-bom` 1.9.0
(2024-09-13), and `org.jetbrains:annotations` 23.0.0. All but `androidx.webkit` and `androidx.credentials`
date from 2025 or before. None is added by hand but those two; each other comes with one of them or
with Kotlin.

The BiometricPrompt and the Keystore are the platform's (API 30 and up), not `androidx.biometric`,
which only `androidx.credentials` uses. Its `USE_FINGERPRINT` permission, `androidx.startup`'s
`InitializationProvider` and `profileinstaller`'s `ProfileInstallReceiver` are removed from the merged
manifest, which keeps the permissions and components of `android.md` §3 and §7 (D302). No Capacitor
(D282).

### Phase 0 spikes (`spikes/`, throwaway, deleted)

The spike workspace was deleted after Phase 0 (last version at commit `3f29c12`). What follows
records how it was built.

`libsodium-wrappers-sumo`, `qrcode-generator`, `barcode-detector` and `zxing-wasm` (its WASM served
from the same origin, never a CDN) are dependencies of the throwaway spike workspace only, outside
lint and CI, and are deleted with it after Gate 0. They become product dependencies only when a
phase adds them here with a justification; the spike measures the QR pair the product would use
(`docs/spikes/README.md`). Phase 4 added `qrcode-generator` and `zxing-wasm`, not `barcode-detector`
(D208).

### Phase 10 spike (`spikes/`, throwaway, D281, deleted)

The spike workspace was deleted after its results were recorded (D282; last version at commit
`5551ffd`). What follows records how it was built.

The spike workspace came back for the Phase 10 spike and was deleted after its last result, as
after Phase 0. Its dependencies are of the throwaway workspace only, outside lint and CI, each
pinned to an exact version at least 14 days old when the spike code lands, Maven artifacts checked
by hand against the same rule:

- `spikes/extension/`: Vite, already in the workspace, builds the MV3 extension and embeds the
  `apps/web` build unmodified; no other dependency.
- `spikes/android/`: the Gradle wrapper 9.8.2 with `distributionSha256Sum`, and the Android Gradle
  Plugin 9.5.1, which compiles Kotlin itself (Kotlin 2.2.10), to build the debug APK;
  `androidx.webkit` 1.18.0 for `WebViewAssetLoader`, which serves the `apps/web` build from the APK
  on an `https:` origin, and for the origin-checked message bridge. The BiometricPrompt that guards
  the Keystore key is the platform's (API 30 and up), not `androidx.biometric`, whose only stable
  release dates from 2021. No Capacitor (D281).

None becomes a product dependency unless a later task adds it here with a justification.

### Chosen for later phases (Phase 0 selection, Gate 0)

**Noise: copied `noise-protocol` state machine, no runtime dependency (D1, D157).** Evaluated on
2026-10-09:

| Candidate | Outcome |
| --- | --- |
| `noise-protocol` 3.0.2 (emilbayes, ISC) | **Chosen as the source to copy.** Every pattern, including XX and KK, in `25519_ChaChaPoly_BLAKE2b`; primitives injectable through `createHandshake`; prologue and handshake hash exposed. Reproduces the cacophony XX and KK vectors, handshake hash included (first vector per protocol name checked in the evaluation). Unmaintained since 2023, labelled beta, depends on `sodium-universal` and Node `Buffer`: hence copied and rebound to `libsodium-wrappers-sumo` instead of depended on. |
| `noise-handshake` 4.2.0 (holepunchto) | Maintained and matches cacophony XX, but has no KK, and hash and AEAD are hardwired to `sodium-universal`. Adding KK would be a change to protocol code. |
| `salty-crypto` 1.0.0-rc.4 | Clean TS API and ships noise-c/snow vectors, but only BLAKE2s, release candidate, very low usage. |
| `@libp2p/noise` | XX only, SHA-256 hardcoded, coupled to libp2p. |
| `noise-c.wasm` | Archived since 2021. |

Conditions: the copied files keep the ISC notice; the handshake logic is not modified; CI runs the
cacophony and snow vectors for both protocol names; a later maintained library that passes the
same vectors may replace the copy.

**Noise copy as built (Phase 4, D200).** `packages/crypto/src/noise/` holds `noise-protocol` 3.0.2
(tag `v3.0.2`, `4a05d0b`) and the `hmac-blake2b` 2.0.2 it uses, both ISC, with both notices in
`noise/LICENSE`. Ported to TypeScript file by file, same functions and order of operations. Deviations,
listed again in each file's header: `libsodium-wrappers-sumo` instead of `sodium-universal` (its
functions return new arrays, copied into the caller's buffer and wiped; `crypto_generichash_batch`
becomes init, update, final); `Uint8Array` buffers wiped with `memzero` instead of `sodium_malloc`
and `sodium_free`; a local `assert` instead of `nanoassert`, and `required` where the original let a
null key fail with a TypeError; arrays copied with spread instead of `clone`; no `keygen`,
`seedKeygen` or `generateSeedKeypair`; `bindNoise(dh)` takes the DH so the vectors fix the ephemeral
keys. **One logic fix:** `split` assigns the CipherStates by role, `c1` always the initiator's
sending key (Noise §5); the original assigned them by who wrote and who read the last message,
which swaps them in even-length patterns such as KK. Its own tests only checked that both sides
agree, and the Phase 0 check reached only the handshake messages and hash; the cacophony and snow
KK transport messages fail without the fix. `src/noise-copy.test.ts` checks what the vectors do not
reach against Node's HMAC-BLAKE2b and BLAKE2b and the spec's REKEY. No dependency is added.
**One addition (D337):** the `psk` modifier of the Noise specification (revision 34, §9), which the
original lacks, with the patterns `XXpsk3`, `XKpsk3` and `Kpsk0`: a `psk` token calling
`MixKeyAndHash(psk)`, every `e` token followed by `MixKey(e.public_key)` in those patterns, and
`setPsk`, which takes the 32-byte `psk` once, before the message holding the token, keeps its own
copy and wipes it in `destroy`. A message holding the token without a `psk`, a second `psk`, a `psk`
of another length or a `psk` on a pattern without the token fails the handshake. Gated by the
cacophony `Noise_XXpsk3`, `Noise_XKpsk3` and `Noise_Kpsk0` vectors, played with the `psk` given at
the start and, for the two `psk3` patterns, just before message 3, as the app gives it.

**CBOR: `cbor2` with a strict decoder plus a re-encode check (D10).** Evaluated on 2026-10-09 by
decoding malformed inputs:

| Candidate | Outcome |
| --- | --- |
| `cbor2` 2.x (hildjj, MIT, one small dependency `@cto.af/wtf8`, ~14 KB gzip) | **Chosen.** The only candidate whose decoder enforces all of RFC 8949 §4.2: shortest integers and lengths, definite lengths, bytewise-sorted unique map keys, preferred floats. Options: `cde`, `rejectDuplicateKeys`, `rejectLongFloats`, `rejectUndefined`, `rejectSimple`, `ignoreGlobalTags` with no tags; encoding with `cde`. |
| `cborg` 6.x | Strict on integers, lengths, indefinite length and duplicates, but cannot reject unsorted keys or long floats on decode. |
| `@ipld/dag-cbor` | DAG-CBOR, not §4.2: float64 only, length-first key order, no order check. |
| `cbor-x`, `microcbor`, `@levischuck/tiny-cbor` | Lax decoders or no key-order check. |

As a second barrier against a decoder regression, every decode re-encodes the value with the
deterministic encoder and requires byte equality with the input.

No published security audit was found for any candidate in either category.

## BlindPass inventory

BlindPass (`../blindpass`, v0.11.0) was read on 2026-10-09; nothing there was modified. Reused code
is copied, adapted to the overview, and gets the same tests and review as new code.

### Reuse decisions

| BlindPass module | Decision | Notes |
| --- | --- | --- |
| `packages/crypto/src/lib/sodium.ts` (loader) | Reuse with changes | Same build, `libsodium-wrappers-sumo` 0.8.x. |
| `packages/crypto/src/lib/symmetric.ts` (secretbox) | Do not reuse for vault data | Only the `crypto_secretbox_open_easy` call was copied, for `.blindpass` import (D126), and removed with it (D328). Vault data uses XChaCha20-Poly1305 with AAD. |
| `packages/crypto/src/lib/kdf.ts`, `apps/web/src/workers/kdf.worker.ts` | Reuse with changes | Argon2id in a worker. Add device calibration to about 1 s with a 64 MiB floor (D9); `SENSITIVE` limits only for `.blindpass` import (D126), removed with it (D328). |
| `packages/crypto/src/lib/asymmetric.ts` (sealed box) | Reuse with changes | Add `crypto_box_seed_keypair` for the recovery keyslot (D16). |
| `packages/crypto/src/keys/recovery.ts` | Reuse BIP39 generation only | BlindPass uses the raw entropy as the wrapping key; BlindVault derives the Recovery KEK with `crypto_kdf` and subkeys (D2). |
| `packages/crypto/src/lib/verification.ts` (BIP39 fingerprint) | Do not reuse | The SAS comes from the Noise handshake hash (D1). |
| `packages/crypto/src/lib/totp.ts` (`otpauth`) | Do not reuse | Own RFC 6238 implementation over WebCrypto HMAC (D127), tested with the RFC 6238 vectors; `otpauth` only as a dev-time cross-check. |
| `packages/vault` item schemas (Zod) | Do not reuse | BlindPass has fixed keys per item type; BlindVault has typed fields with roles (D165, `record-content.md`). Content is checked by hand-written validators, not Zod, because unknown keys must be detected and kept byte for byte (D52, D59), which is the central rule. The BlindPass schemas are a reference for field lists only. |
| `packages/vault/src/item/cryptoWallet/bip39.ts` | Reuse with changes, Phase 1 | Word-list and checksum helpers for the seed-phrase field; a bad checksum warns instead of refusing (`record-content.md` §4). |
| `apps/web/src/lib/totp.ts` (`parseOtpauthUri`) | Reuse with changes, Phase 1 | The `otpauth://` parser (D127), moved to `packages/crypto`, writing defaults explicitly. The lenient import parser (`apps/web/src/lib/import/totp.ts`) is not copied: it turns an unknown algorithm into SHA1 and a bare value into a secret unchecked, so the import mapping uses `parseOtpauthUri` and `parseTotpSecret`, and a value they refuse stays a `secret` field (D131, D133). |
| `packages/vault/src/export` (`.json`, `.blindpass`) | Reuse decoding only, Phase 8 | BlindPass input format (D123), documented in `docs/blindpass-format.md`. Copied as `packages/vault/src/import/blindpass.ts`: the Zod schema becomes shape checks (types and discriminators), leaving value rules to the D124 mapping; a TOTP item becomes an `otpauth://` URI of its parameters under a `TOTP` category. Removed with `blindpass-format.md` (D328). |
| `apps/web/src/lib/import/parsers/*` (Chrome, LastPass, Bitwarden, Apple Keychain, KeePassXC, Proton Pass, 1Password, Dashlane) | Reuse with changes, Phase 8 | D124, D125. Copied into `packages/vault/src/import/` with `csv.ts`. Each parser reads its file into a `SourceItem` (template or source category, the source's keys and values, notes, folder path, tags, attachment names), and one mapping applies D124 to every format, where BlindPass built its fixed item types in each parser and split TOTPs into separate items. CSV changes: a header without the columns the format needs refuses the file instead of skipping every row; a LastPass secure note is kept as a note instead of skipped; LastPass `grouping` and KeePassXC `Group` become the folder path instead of being dropped; a nameless login takes its URL host as title in every CSV format. Bitwarden and Proton Pass changes: an encrypted export (Bitwarden `"encrypted": true`, a Proton Pass PGP message) is refused with its own reason (D146) instead of failing as malformed JSON; Bitwarden folders and Proton Pass vaults become the folder path instead of being dropped; every source key no reader takes (identity keys, Proton Pass content and section fields, extra URLs) is kept as a field instead of being dropped, and a hidden field is marked hidden; a Proton Pass alias is kept under its category, with its address, instead of skipped; a nameless or partial item is no longer coerced or skipped, since the mapping decides. 1Password and Dashlane changes: the zip is read with `unzipSync` and the caps of D130 on declared sizes (see `fflate` above), a cap refusing the file as `too-large`; a 1Password login field is read as the plain string the export writes, where BlindPass expected a value object and lost it, its numeric month-year and date values are read, and vaults become the folder path; a Dashlane credential's `category` becomes the folder path, a Dashlane payment with no card number (a bank account) is kept under its type instead of skipped, and every column or field no reader takes is kept instead of dropped; the recovery-phrase guess that turned any 1Password item into a crypto wallet is not copied, since the mapping decides (D124); a 1Password passport, driver's license or social security number, and a Dashlane passport, license, social security number or ID card, is a Document of that kind instead of a Secure Note (D242). Proton Pass's zip export is read too: its `data.json`, and its encrypted `data.pgp` is refused (D146). |
| `apps/web/src/lib/import/customFields.ts` (`isSecretKey`) | Reuse with changes, Phase 8 | Its secret-looking key patterns are copied into `packages/vault/src/import/mapping.ts`; a key that matches becomes a `secret` field instead of being dropped (D124), and a TOTP-looking key counts as secret-looking too (D131). `harvestCustomFields` is not copied: each parser keeps every source key. |
| `apps/web/src/lib/biometric/*` (WebAuthn PRF) | Reuse with changes | Add the UV flag check (D75), the BE flag notice (D84) and AAD on the local wrap (D121). |
| `apps/web/src/lib/vaultCache.ts` (raw IndexedDB) | Do not reuse | Different schema (D79, D82). The raw IndexedDB API without a wrapper library is kept as the approach. |
| `@zxcvbn-ts/core` and language packs | Reuse | D71 and D134 need the guess estimate, which it exposes. |
| PWA setup (`vite-plugin-pwa` generateSW, autoUpdate, `skipWaiting`, `clientsClaim`) | Do not reuse | Contradicts D63 and D142. |
| UI stack (TanStack Router and Query, shadcn/Base UI) | Base UI only | No router: navigation state lives in memory, so no vault identifier reaches the URL or history (D167). No TanStack Query, which manages server state BlindVault does not have. State is read with `useSyncExternalStore` over the vault session, with no state library. |
| Server, API schema, PostgreSQL, Redis, Docker, Terraform | Do not reuse | Excluded by `AGENTS.md`. |

### Differences between BlindPass crypto and the overview (the overview wins)

| Topic | BlindPass | BlindVault |
| --- | --- | --- |
| AEAD | `crypto_secretbox` (XSalsa20-Poly1305), no AAD anywhere | XChaCha20-Poly1305 with AAD binding every record (D8, D21) |
| Key derivation | No `crypto_kdf`; the master key wraps keys directly | Master Key used only through `crypto_kdf` subkeys (D23) |
| Hierarchy | password → KEK → master key → (X25519 private key, recovery mnemonic, vault key) → item keys | password → Device KEK → Master Key → Vault Key per `keyEpoch` → record key per record (§5.2) |
| Recovery | 32-byte BIP39 entropy used directly as the secretbox key; mnemonic stored encrypted and a verifier sent to the server | Entropy → `crypto_kdf` → Recovery KEK → envelope and keyslot subkeys; phrase never stored (D2, D16) |
| Argon2id | `SENSITIVE` limits (1 GiB) everywhere | Calibrated to about 1 s with a 64 MiB floor (D9) |
| Serialization | `JSON.stringify`, base64 in JSON | Deterministic CBOR for records, length-prefixed binary for AAD and transcripts (D10) |
| Padding | None | `sodium_pad` to 256-byte blocks (D92) |
| Device identity | X25519 key pair for vault sharing, fingerprint as BIP39 words | Noise static key, `deviceId = BLAKE2b-128(public key)` (D19) |
| PRF wrap | Secretbox of the master key, no AAD | AEAD with `purpose ‖ vaultId ‖ localConfigId` (D121), UV required (D75) |

### Tests and vectors to carry over

- BIP39 vectors and negative cases (`packages/vault/src/item/cryptoWallet/bip39.test.ts`).
- Negative patterns: wrong key, wrong key pair, wrong mnemonic, tampered ciphertext, unknown type
  and version (`packages/crypto`, `packages/vault/src/__tests__`, `export.test.ts`).
- Import parser fixtures and tests (`apps/web/src/lib/import/__tests__/`), Phase 8.
- BlindPass has no known-answer vectors for libsodium primitives and no tamper tests at the
  primitive level; BlindVault writes these new.
