# AGENTS.md

BlindVault is a local-first, end-to-end encrypted personal vault that runs entirely in the browser as a PWA. There is no data server: data lives only on the user's devices and in encrypted `.bvault` backups, and devices sync peer-to-peer over WebRTC.

This is a security-critical project. Correctness and safety come before speed or feature count.

## Source of truth

Read these before making non-trivial changes:

- `docs/overview.md`: **normative** design (architecture, cryptography, protocols, invariants, UI security, onboarding, testing, decision log in section 21). It prevails over any other document.
  Don't record the decision range or any counter here or in the overview header: the log in
  section 21 is the only place that knows the last `Dn`.
- `docs/roadmap.md`: phases, tasks and gates. Work on the current phase only.
- `docs/security-invariants.md`, `docs/crypto-spec.md`, `docs/pairing-protocol.md`, `docs/sync-protocol.md`, `docs/backup-format.md`, `docs/build.md`, `docs/threat-model.md`: detailed specs, created as the roadmap progresses.
- `GLOSSARY.md`: canonical domain terms. Use them in code, docs and UI copy.

If a task would contradict `docs/overview.md`, stop and explain the conflict instead of implementing it. Design changes are made by updating the overview and recording a new `Dn` decision first.

## BlindPass reference

BlindVault is derived from BlindPass. The BlindPass source code is available locally at:

```
../blindpass   (/Users/allisson/Projects/blindpass)
```

Rules for using it:

- Treat it as a **read-only reference**. Never modify files in the BlindPass directory.
- Never import from it at runtime or link it as a workspace dependency. Reused code is **copied** into the matching BlindVault package.
- Reuse is decided per module and recorded in `docs/architecture.md` (see the BlindPass inventory task in Phase 0). Copied code must be adapted to the overview: if BlindPass differs on a primitive, AAD layout, key hierarchy or serialization, the overview wins and the difference is noted.
- Copied cryptographic code gets the same tests and review as new code. It is not trusted just because it already existed.
- Do not copy the server application, API schema, PostgreSQL, Redis, Docker or Terraform code.
- BlindPass's own export is not imported (D328). The BlindPass import parsers for other password managers are copied and adapted under D124 and D125.

## Current phase

None. Phase 13 — Recovery and everyday use (D361) passed its Everyday Use Gate with v1.5.0; its
screens stay frozen in `docs/prototypes/phase-13/`. The candidates in the roadmap's "Next"
(D370) have no phase yet; one starts when the roadmap gives it its tasks and gate. Update this line when a gate passes or a phase starts.

## Repository layout

```
apps/web/            PWA, UI (mobile/tablet/desktop layouts), service worker, onboarding (no direct crypto)
apps/extension/      browser extension: manifests, its service worker, the package around apps/web's build
apps/android/        Android app: the Kotlin shell, the Gradle project, the APK around apps/web's build
packages/crypto/     libsodium wrappers, key hierarchy, AEAD, AAD serialization, copied Noise state machine
packages/vault/      domain model: items, fields, templates, versions, tombstones
packages/storage/    IndexedDB schema, encrypted record persistence, migrations
packages/sync/       pairing, Noise handshakes over the transport, WebRTC, QR, sync protocol, HLC, merge
packages/backup/     .bvault format, keyslots, export/restore
docs/                specs and decisions
tests/               cross-package, protocol and recovery tests
```

Package boundaries:

- `packages/crypto` has no UI code and imports no other workspace package.
- `packages/vault` never touches IndexedDB or the network.
- `packages/storage` only accepts already-encrypted record types and Local Config (D82).
- `packages/sync` talks to a transport abstraction so protocol tests run without WebRTC.

## Commands

Node `26.13.0` LTS (`.nvmrc`) and pnpm `10.33.0` (`packageManager`, through corepack: `corepack enable pnpm`).
`minimumReleaseAge` in `pnpm-workspace.yaml` refuses versions published less than 14 days ago, and
`.npmrc` saves exact versions.

```sh
pnpm install --frozen-lockfile            # install
pnpm --filter @blindvault/web dev         # dev server
pnpm --filter @blindvault/web build       # production build
pnpm --filter @blindvault/extension build # extension packages (apps/extension/dist)
pnpm --filter @blindvault/android build   # unsigned APK (needs JDK 21, ANDROID_HOME with platform 36, build tools 36.0.0)
pnpm --filter @blindvault/android test:kotlin  # the shell's Kotlin unit tests on the JVM
pnpm lint                                 # ESLint (strictTypeChecked + package boundaries)
pnpm typecheck                            # tsc -b over every project
pnpm format:check                         # Prettier (pnpm format to fix)
pnpm test                                 # Vitest in every workspace
pnpm test:coverage                        # same, enforcing 95% coverage on packages/*
pnpm --filter @blindvault/crypto exec vitest run src/foo.test.ts   # a single test file
pnpm test:e2e                             # Playwright: Chromium, Firefox, WebKit (packages/sync, then apps/web)
pnpm --filter @blindvault/extension test:e2e:firefox   # the extension in Firefox via Marionette (AUDIT_FIREFOX = binary)
BLINDVAULT_URL=$(apps/web/e2e/self-hosting/serve.sh nginx) pnpm --filter @blindvault/web test:self-hosting   # deploy/ configs, Docker (also caddy)
pnpm run ci                               # what CI runs, except Playwright
```

First Playwright run: `pnpm --filter @blindvault/web exec playwright install chromium firefox webkit`.

Run one Playwright suite at a time on a development machine, never shards side by side: each worker
keeps its own browsers open, and 6 workers took 10 GB (2026-12-22, 16 GB Mac).
Outside CI, Playwright reuses whatever already listens on ports 4173 and 4174 and then skips its
build. Run `pnpm --filter @blindvault/web build` before `test:e2e`, or it tests the old `dist`.

## Stack

TypeScript (strict), React, Vite, Tailwind, `libsodium-wrappers-sumo`, `@scure/bip39`, zxcvbn, a Noise implementation on libsodium, deterministic CBOR, Vitest, Playwright.

Do not add dependencies without a written justification in `docs/architecture.md`. Security-sensitive dependencies need explicit approval.

## Security rules (non-negotiable)

Never:

- implement custom cryptographic primitives or hand-roll a protocol the overview assigns to Noise;
- replace a specified primitive, protocol or format without explicit approval;
- persist plaintext vault contents, keys or recovery material, including for debugging;
- log keys, secrets, recovery phrases or decrypted item contents;
- add telemetry, analytics or any network call that could carry vault data;
- add a backend or relay server to simplify sync (the signaling relay is the only one: optional, off by default, chosen by the user, never given vault data, see D12 and D348);
- silently change the key hierarchy, AAD layout, record format or `.bvault` format;
- weaken or delete a security check or test to make another test pass;
- transfer any key material before SAS confirmation during pairing.

Always:

- bind every ciphertext to its identity through AAD (`recordFormatVersion || recordType || vaultId || recordId || keyEpoch || hlc || deleted`, D21, D32);
- use canonical serialization: fixed length-prefixed binary for AAD and transcripts, strict deterministic CBOR for records and messages;
- version every format and reject unknown or incompatible versions explicitly;
- clear plaintext state and keys on lock.

## How to work

- Write tests first for cryptographic, protocol, storage and backup code. Every security behavior needs negative tests (tampered ciphertext, wrong AAD, wrong key epoch, replay, malformed input).
- Specify a protocol in `docs/` before implementing it.
- Keep changes small and scoped to one package where possible. Read the package's existing code and boundaries before editing.
- When a task maps to a checkbox in `docs/roadmap.md`, tick it in the same change.
- When a test covers a security invariant, record it in `docs/security-invariants.md`.
- If something in the design looks wrong or underspecified, raise it before writing code.

## Definition of Done (security-sensitive changes)

1. Design documented.
2. Relevant invariant identified.
3. Implementation complete.
4. Negative tests exist.
5. Migration implications understood.
6. Protocol or version changes documented.
7. Existing tests pass.
8. No plaintext secret handling introduced.
9. Threat-model implications reviewed.
