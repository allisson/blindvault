# BlindVault — Browser extension

> Normative for the browser extension; `overview.md` prevails on design. Implements D267, D268,
> D270, D282, D283, D284, D285, D286, D287, D288 and D289. Measurements behind it are in `docs/spikes/extension.md`.
> Terms follow `GLOSSARY.md` (session host, fill, matching item, passkey, unlock passkey).

## 1. Model

The extension is a full installation of BlindVault, not a client of an open PWA (D267). It has its
own origin (`chrome-extension://<id>`, `moz-extension://<uuid>`), vault database, Local Config and
Device record, and joins the vault by pairing like any device. It cannot read the PWA's storage,
and the PWA cannot read its storage (D90).

| Part | Where | Holds keys | Role |
| --- | --- | --- | --- |
| Session host | an extension tab, pinned, running the whole `apps/web` app | yes, while unlocked | unlocks, holds the vault, answers the RPC, fills, signs |
| Popup | `popup.html`, a second entry of the `apps/web` build | never | lists matching items, asks for a fill or a copy, starts a new item in the session host (D345), locks, opens the session host |
| Confirmation window | `confirm.html`, a third entry of the build, opened as a `popup`-type window | never | the user's click on every passkey use, the locked-vault notice |
| Service worker | `apps/extension` | never | relays commands and passkey requests to the session host; holds no state |
| MAIN-world script | `apps/extension`, registered only while passkeys are on | never | replaces `navigator.credentials.create/get` in the page |
| Isolated content script | `apps/extension`, registered only while passkeys are on | never | carries a passkey request from the MAIN-world script to the service worker |
| Save script | `apps/extension`, registered only while the automatic offer is on (§6.5, D372) | never | in an isolated world, reads a login when the user sends its form and hands it to the service worker |

Chrome's offscreen document is used only to clear the clipboard (§6.3); it never holds a key or a
secret (D283).

## 2. Package and build

`apps/extension` holds the manifests, the service worker, the content scripts and the build that
embeds `apps/web`'s output. `apps/web` stays the only UI: the popup and the confirmation window are
entries of its build, and platform differences sit behind its ports (D267).

**Ports.** The `apps/web` code takes from a platform port what differs in the extension:

- the service worker and its update flow (D63, D190, D191) are web only; the extension registers
  none, its code coming from the package (D282);
- the update prompt is the version lock of §8;
- the clipboard clear is the one of §6.3;
- the lock triggers are those of §3.2;
- the first screen adds the extension's onboarding text (§9).

The build picks the platform: `vite build --mode extension` builds the extension's, any other mode
the web's, and the mode is replaced at build time, so each build carries only its own code. The
ports live in `apps/web/src/platform/`, the extension's included: the session host is an
`apps/web` page, and it calls the `chrome.*` and `browser.*` APIs through interfaces of the
project's own, with no type package.

**Manifests.** One per browser, Manifest V3, generated from one source:

| Key | Chrome | Firefox |
| --- | --- | --- |
| `permissions` | `activeTab`, `scripting`, `idle`, `clipboardWrite`, `offscreen`, `unlimitedStorage` | `activeTab`, `scripting`, `idle`, `clipboardWrite` |
| `optional_host_permissions` | `<all_urls>` | `<all_urls>` |
| `background` | `service_worker` | `scripts` (event page) |
| `content_security_policy.extension_pages` | `script-src 'self' 'wasm-unsafe-eval'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'` (`font-src`: the self-hosted fonts, D316) | same |
| `commands` | `fill`: `Ctrl+Shift+L`, `Command+Shift+L` on macOS | same |
| ID | fixed by the Web Store key | `browser_specific_settings.gecko.id` = `blindvault@allisson.github.io`, fixed, so storage survives updates |
| Minimum | `minimum_chrome_version` `127` | `strict_min_version` `149.0` (§10) |
| Data collection | — | `data_collection_permissions.required` `["none"]` |

`apps/extension/build/manifest.ts` writes both. The `version` key holds the numbers of the package
version, since browsers take no pre-release; Chrome's `version_name` keeps the full version. A
pre-release build is for testing, loaded unpacked, and goes to no store, since the release that
follows has the same numbers.

`unlimitedStorage` exempts the extension's IndexedDB from eviction, since Chrome refuses
`navigator.storage.persist()` in an extension (D282); Firefox grants `persist()`. The app's own
`<meta>` CSP and Trusted Types policy (D83, D177) stay as they are.

**Build.** `pnpm --filter @blindvault/extension build` makes one archive per browser,
reproducibly: entries sorted by path, fixed timestamps and permissions, as D189 asks of the web
build. Each archive carries an `asset-manifest.txt` listing every file of the package with its
SHA-256, `manifest.json` included and the manifest itself excluded (D285).

- `vite build --mode extension` writes `apps/web/dist-extension`: no `public/` (its `sw.js`,
  `404.html` and web manifest are the web's), no `_headers`, the page without its links to the web
  manifest and the Apple icon, and the four icons the extension uses (the SVG, and the 128, 192 and 512 PNGs, D330).
- `vite build --mode extension` has three entries, `index.html` (the session host), `popup.html`
  and `confirm.html`.
- `apps/extension/build/package.ts` adds the browser's `manifest.json`, `background.js`, the
  content scripts `passkey-main.js` and `passkey-isolated.js` (§7.1) and, on Chrome, `offscreen.html`
  and `offscreen.js` (§6.3), writes the package's `asset-manifest.txt`
  with the web build's format and code, and prints its hash per browser. It writes
  `dist/<browser>/`, to load unpacked, and `dist/blindvault-<browser>-<version>.zip`.
- The archive is written by `apps/extension/build/zip.ts`: files only, in byte order of their UTF-8
  paths, stored without compression so its bytes depend on no zlib version, each dated
  1980-01-01 00:00 with mode 0644.
- CI builds both archives twice, as the web build (`docs/build.md`), and compares them byte for
  byte. The release publishes
both archives and both manifest hashes; `docs/build.md` describes how to check a store's package
(§8.2).

## 3. Session host and locking

### 3.1 Session host

- The session host is an extension tab showing `index.html`. The popup opens it pinned when no
  session host exists, or focuses it when one does.
- It unlocks as any app window does: local password on both browsers, unlock passkey on Chrome
  only, with the extension ID as `rpId` (D282). Firefox refuses WebAuthn on a `moz-extension:` page,
  so the Firefox extension unlocks by password only; the unlock-passkey settings are absent there.
- Only one app window opens the vault, as on the web (`GLOSSARY.md`, app window). A second
  extension tab shows the existing notice. It answers no message, and neither does a tab still
  starting, which may turn out to be that second tab: the session host answers alone.
- Closing the session host locks the vault: its keys leave memory with the page.
- The session host is the only place where the vault is managed (items, settings, pairing, sync,
  backup); the popup does none of this. Its "+" only asks the session host to open a new item
  (`new-item`, §4, D345); the item is written there, never in the popup.

### 3.2 Locks (D284)

| Lock | Extension | Web, as before |
| --- | --- | --- |
| Auto-lock | 1 to 60 min without activity; activity is an interaction with the session host, the popup, a fill, a login saved from the popup (§6.5, D372) or an accepted choice in the confirmation window that uses or saves a passkey, never browsing, never a passkey request a page makes or a window loading its details (D305), and never Cancel or "Another authenticator" in a window a site opened (D333) | 1 to 60 min (D151) |
| Hidden-app lock | the browser as a whole without focus (`windows.onFocusChanged` reports `WINDOW_ID_NONE`) for the set time, immediately to 15 min; only the focus of a `normal` window ends it, never that of the confirmation window, which a site's request opens with the focus (D333) | the page hidden (D54, D151) |
| Operating-system lock | at once, when `idle.onStateChanged` reports `locked`; Firefox's `idle` never reports it, so in Firefox there is none and the auto-lock and the hidden-app lock remain (D311) | — |
| Manual | the popup's Lock button, or the session host's | the app's |

A lock follows D93 and D263: it aborts every operation in progress and clears the popup and any
open confirmation window. The browser regaining focus before the hidden-app time ends resets that
timer.

## 4. RPC between the extension's pages and the session host

- **Transport.** `runtime.sendMessage` and `runtime.connect` within the extension.
- **Format.** JSON objects `{v: 1, type, id, ...}`, with `type` from a closed list per direction and
  every key validated by type and range on receipt. An unknown `v`, `type` or key is refused with an
  error answer, never acted on.
- **Senders.** The session host acts on a message only when `sender.id === runtime.id` and
  `sender.url` is a page of the extension's own origin (`popup.html`, `confirm.html`) or its service
  worker. A message from a content script carries a web page's URL as `sender.url` and is ignored.
  Each type is taken only from the page the table gives as its sender; another page of the
  extension gets an error answer (D287).
- **No secret to the popup** beyond what the user asked to see or copy: the match list carries
  titles, user names, item IDs and a card's last four digits, never a password, a code, a whole card
  number, a CVV or a PIN.

| From | `type` | Answer |
| --- | --- | --- |
| popup | `status` | locked or unlocked, read-only, passkeys on or off |
| popup | `matches` `{tabId}` | the host of that tab's page, with no path or query (D369), the matching items of its top frame (§5), each with the URL that matched, and, when that page declares fields for them, the cards and identities (§6.4, D371), whether the page holds a typed password the vault can take (§6.5, D372), or `page` when the page cannot match or the browser gives no URL (D287) |
| popup | `card-ask` `{tabId, itemId}` | the page's host, the number's last four digits and a random token for one fill, or the errors of `fill` (§6.4, D371) |
| popup | `fill` `{tabId, itemId, token?}` | done, with the names of the declared fields whose value did not fit (§6.4), or `locked`, `not-found`, `page`, `no-match`, `no-field`, `no-target` (no field to fill) or `moved` (§6, D287) |
| popup | `search` `{query}` | at most 50 Login, Card and Identity items outside the trash whose title, or a login's user name or URL, holds every term, cards and identities only for a query with a term: title, item ID, and the user name or the card's last four digits (D286, D371) |
| popup | `copy` `{itemId, field}` | the value, for the popup to write to the clipboard (§6.3) |
| popup | `copy-written` | done; carries nothing: the popup wrote the copy, and the clear's timer starts again, or the clear runs at once when the vault locked in between (§6.3, D333) |
| popup, confirmation window, service worker | `lock` | done |
| popup, confirmation window | `open-host` | answered by the service worker: the session host focused or created (D286) |
| popup | `new-item` `{tabId}` | done: the session host focused on a new item, the tab's origin kept for a Login (§5.1); or `locked`, `read-only` (D345) |
| popup | `save-read` `{tabId}` | the offer made from that tab's fields (§6.5), or `locked`, `read-only`, `page`, `no-login` (nothing to save), `unclear` (which password is the new one), `saved` (already in the vault), `moved` or `not-found` (the page went elsewhere, or the popup closed, while it was read) (D372) |
| popup | `save-offer` `{tabId}` | the automatic offer pending for that tab, or none, and whether `save-mark` opened this popup, told once (§6.5, D372, D373) |
| popup | `save-reveal` `{token}` | the offer's password, on the user's click (D372) |
| popup | `save-confirm` `{token, userName, itemId?}` | done, a new login without `itemId`; or `locked`, `read-only`, `not-found` (D372) |
| popup | `save-refuse` `{token, never}` | done; `never`, for the automatic offer alone, adds the site to the refused list (D372), or `full` when the list takes no more |
| service worker | `save-arm` `{tabId, frameId, origin, topOrigin}` | whether the frame may read a login at its next send (§6.5, D372) |
| service worker | `save-sent` `{tabId, frameId, origin, topOrigin, userName?, password}` | done, whatever becomes of it, so the page's frame learns nothing (D372) |
| session host, to the service worker | `save-mark` `{tabId, on, open}` | the icon's mark, and whether the popup opened, tried only when `open` and with that tab the active one of the focused window (D372) |
| service worker | `command-fill` `{tabId}` | `filled`, or `popup`: the service worker opens the popup (§6.2) |
| session host, to the service worker | `clipboard-clear` | done; carries nothing (§6.3) |
| session host, to the popup | `locked` | none; the popup closes (§3.2) |
| service worker | `passkey-create`, `passkey-get` | accepted at once; the result follows in `passkey-answer` (§7.7, D289) |
| service worker | `passkey-cancel` `{request, tabId, frameId}` | done; the page aborted its call, and the pending request of that frame ends (§7.7, D305) |
| session host, to the service worker | `passkey-answer` | none; the service worker hands the result to the page's frame (§7.7) |
| confirmation window | `confirm-details`, `confirm-choice` | §7.4, §7.7 |

The popup sends `tabId` only; the session host reads the tab's URL itself with `tabs.get`, which the
`activeTab` grant of the user's gesture allows, and trusts no URL or origin a message carries.

## 5. Matching items (D283)

### 5.1 Page origin

A page can match only when its origin is `https:` with a host, or `http://localhost` (any port). A
page on `http:`, `file:`, a data or blob URL, an extension page or an opaque origin never matches.

### 5.2 Item URL

Each `url` field of a Login item, in order:

1. The value is trimmed. With no scheme (no `://` and not a `scheme:` URL), `https://` is
   prepended.
2. It is parsed with the URL Standard (`new URL`). A value that does not parse, or whose scheme is
   not `https:` (or `http:` with host `localhost`), is skipped.
3. Hosts compare in their ASCII (punycode) form, as `URL` returns them, lowercase.

### 5.3 Rule

- **Exact origin** (the field has no `match` key): the item matches when the field's scheme, host
  and port equal the page's. `https://example.com` matches `https://example.com:443/login`, not
  `https://www.example.com` nor `https://example.com:8443`.
- **Whole domain** (`match: "domain"`): the item matches when the field's registrable domain equals
  the page's, both on `https:`. `https://example.com` with the flag matches
  `https://login.example.com`. A host that is an IP address or a public suffix has no registrable
  domain and falls back to the exact origin.
- An item matches when any of its `url` fields matches. A trashed item never matches.

### 5.4 The `match` key

`match` is an optional key of the field map, valid only on a `url` field with the value `domain`
(`record-content.md` §4). The item editor offers it as a per-field switch, "Match the whole
domain", off by default. An older app reads an item with the key as newer content, read-only
(`record-content.md` §2 rule 3).

### 5.5 Public Suffix List

`packages/vault/src/psl/public_suffix_list.ts` holds the list pinned at a commit of
`publicsuffix/list`: the upstream `public_suffix_list.dat` byte for byte inside a `String.raw`
template, so the package also loads outside Vite, with a test checking its SHA-256 against the one
the directory's `README.md` names with the commit and its date. A parser of the project's own
reads it into a lookup table at the first lookup and applies the list's algorithm: the longest
matching rule, wildcard rules, exception rules, and the implicit `*` rule. It is tested against the
list's own `tests/test_psl.txt`. Both the ICANN and private sections apply. Updating the list is a
reviewed change, never a fetch at run time.

## 6. Filling

### 6.1 From the popup

1. The popup opens on the user's click, which grants `activeTab` for that tab.
2. It asks `matches` with the active tab's `tabId`. The session host reads `tabs.get(tabId).url`
   and computes the top frame's origin; on a page that cannot match (§5.1) the popup says why.
3. The popup, 380 px wide, names the page's host and lists the matching items: title and user name,
   with Fill and the copy buttons, above
   the Login items that do not match, the favorites first (D361). A search box finds any Login item
   and, once something is typed, any card (§6.4), listed with the copy buttons only: filling stays limited to matching items (D287). The copy buttons are icons on the
   item's line, in a column per field (D331): two sheets for the user name, a key for the password
   and a clock for the code (D369).
4. On a click on an item, the popup sends `fill`.
5. The session host runs `scripting.executeScript({target: {tabId, allFrames: true}, func:
   probe})` in the isolated world. `probe` returns `location.origin`, whether the frame has a
   usable password field, whether it has a usable field declared `one-time-code` or for a card (D371),
   whether any of them has the focus, and whether the focus is on a text, email, telephone or number field. The browser injects only into frames whose origin `activeTab` grants,
   the top frame's.
6. The target frame is the one whose password field has the focus, else the top frame when it has a
   usable password field, else the first same-origin frame that has one in the order the browser
   lists them, else, in the same order, one with a field declared `one-time-code` (D371), else, for a
   page that asks the user name or the code alone, the frame whose text, email, telephone or number
   field has the focus (D287). A frame whose origin differs from the top frame's is
   never a target. No target: the popup says the page has no field the login can fill.
7. The session host runs `scripting.executeScript({target: {tabId, frameIds: [frameId]}, func:
   fill, args: [expectedOrigin, username, password]})`, in the isolated world. `fill` returns
   without writing unless `location.origin === expectedOrigin`, which covers a navigation between
   the probe and the fill. It writes the item's password into the password field and its user name
   into the user name's field, each when the item has one, through the native value setter, then
   dispatches `input` and `change` on each. It never submits a form, clicks a button or presses a
   key. The fields (D287):
   - a usable field has a rendered box of some width and height, and is not `visibility: hidden`,
     disabled or read-only, nor fully transparent (`opacity: 0`), it or an ancestor across open
     shadow roots; a field outside the viewport stays usable, since a sign-in form below the fold
     is filled (D305); open shadow roots are searched, closed ones cannot be;
   - the password field is the focused one, else the first usable one whose `autocomplete` is not
     `new-password`, so a sign-up page has none;
   - the code's field is the focused one with `autocomplete="one-time-code"`, else the first usable
     one with it. With none, and no usable password field in any frame of the top frame's origin, it
     is the focused field when it declares digits: a `maxlength` equal to the code's length, or, with
     no `maxlength`, `type="number"` or `inputmode="numeric"`, unless the item's user name is itself
     made of digits and their punctuation, such as a CPF, which such a field may ask for. A field
     declared `username` or `email`, or of type `email`, is never the code's (D371);
   - a field declared `one-time-code`, or for a card (`cc-*`), never takes the password or the user
     name, whatever its type, and one for a card never takes the code: a security code's field is
     often of type `password` (D371);
   - a code longer than the field's `maxlength` is not written, so a page with one box per digit gets
     none: the popup copies it;
   - the user name's field is the one with `autocomplete="username"`, else the last text, email or
     telephone field before the password field, within the password field's form when it has one;
     with no password field, it is the focused text, email or telephone field, unless that is the
     code's, and the password is not written.
8. The popup closes. The fill counts as activity for auto-lock.

The values travel only from the session host to the injected function in the extension's isolated
world, through the browser. The page's own scripts can read a field once it is filled, as with any
typed password; that is the purpose of filling.

### 6.2 Keyboard shortcut

The `fill` command reaches the service worker with the tab, which grants `activeTab`. The service
worker sends `command-fill` `{tabId}` to the session host:

- no session host, or the vault locked: the service worker opens the popup (`action.openPopup`),
  which shows the locked state;
- exactly one matching item: the session host fills it as in §6.1 steps 5 to 7 and answers
  `filled`;
- none, several, or a fill that wrote nothing: the session host answers `popup`, and the service
  worker opens the popup, which lists the tab's matching items. Any other answer, or none, opens it
  too.

The browser takes the key before the page. On the session host's own tab the command sends `lock`
instead, so the app's lock shortcut (D197) keeps its meaning there (D286).

### 6.3 Copying and the clipboard

The popup copies a user name, a password, the current TOTP code, or a field of a card or an identity
(§6.4) with `navigator.clipboard
.writeText`, since the popup has the focus; the `copy` answer starts the clear's timer in the
session host, and `copy-written`, sent once the write succeeded, starts it again from the write;
when the vault locked between the answer and the write, the lock's clear came first, and
`copy-written` clears at once (D333). A popup that closes on the lock between its write and
`copy-written` leaves the copy without a clear, the residue D333 accepts. The clear after the set
time (D54, D151) is timed by the session host, for the
popup's copies and its own, and done by a context that can write to the clipboard without the
focus, as measured (D282): the session host sends `clipboard-clear` to the service worker, which on
Chrome creates an offscreen document with reason `CLIPBOARD`, writing an empty string through
`execCommand('copy')`, and closes it, and on Firefox writes `writeText('')` itself. That context
receives no secret. Both rely on `clipboardWrite` (D286). A lock clears the clipboard the same way
when the session host can still send the request; closing the session host may leave it, and the
UI states, as on the web, that clearing is not guaranteed.

### 6.4 Codes, cards and identities (D371)

**Codes.** A fill of a matching login (§6.1) writes the user name, the password and the current code of
the item's first TOTP field, each where the page has its field. A frame with a declared code field is a
target as one with a password field is, after it in step 6's order. The code is computed when the fill
starts and never waits for the next one. The shortcut (§6.2) fills it too.

**Which pages.** A card or an identity matches no URL. It may be filled on any page of §5.1, into the
same frames as a login: never one whose origin differs from the top frame's.

**Which fields.** Only a usable field (§6.1) whose `autocomplete` names the value, as its last token or
before `webauthn`; `section-*`, `shipping`, `billing`, `home`, `work` and `mobile` before it are
ignored. Nothing is guessed from a name, an ID or a label.

| Item | Role | `autocomplete` |
| --- | --- | --- |
| Card | `number` | `cc-number` |
| Card | `cardholder` | `cc-name` |
| Card | `expiry` | `cc-exp`, `cc-exp-month`, `cc-exp-year` |
| Card | `cvv` | `cc-csc` |
| Card | `pin` | never |
| Identity | `firstName`, `lastName` | `given-name`, `family-name`; both, with a space, in `name` |
| Identity | `email` | `email` |
| Identity | `phone` | `tel` |
| Identity | `birthDate` | `bday` |
| Identity | `address` | `street-address`; `address-line1` when the address is a single line |

Each value goes into one field: the focused one, else the first in the focused field's form, else the
first of the frame.

**Values.** Adapted only to what the field declares:

- the card's number and CVV are written as digits, without spaces or hyphens;
- `cc-exp` takes `MM/YY`, or `MM/YYYY` when its `placeholder` ends in four year letters or, with no
  year letters there, its `maxlength` is 7, or `YYYY-MM` when its declared type is `month`, also where
  the browser shows that type as text; `cc-exp-month` takes two digits;
  `cc-exp-year` takes four, or two when its `maxlength` is 2;
- `bday` takes `YYYY-MM-DD`; the phone is written as the vault holds it; `name` takes the one of the two
  names the identity has when it lacks the other;
- an address of several lines goes only into a `<textarea>` declared `street-address`: a single-line
  field, or `address-line1`, is left empty and named, since the browser would run its lines together;
- a `<select>` takes the one option whose value or text equals the value, a month or a year compared as
  a number, and a year by its last two digits when the option has two;
- a value longer than the field's `maxlength`, or with no such option, is not written. The popup names
  the fields left empty, under the search box, scrolled into view and in a status a screen reader
  announces, as it does with the reason of a refused fill.

**Popup.** `matches` probes the page (§6.1 step 5). When it declares a field of the table, the popup
lists the vault's cards or identities below the matching logins, the favorites first. The search box
finds them on any page, by their title alone, once something is typed; with nothing typed the popup
lists the logins. Each has copy buttons for its fields, except the PIN, which only the app shows; a
card's expiry is copied as `MM/YY`.
A card shows its number's last four digits, none when it has fewer than 12.

**Confirmation.** Fill on an identity fills it, in one step, only while the tab is still on the origin the
last `matches` answered for, the site the popup shows: otherwise it answers `moved`. The session host
keeps that tab and origin until a lock, another `matches`, or the popup closes, and refuses an identity
with none. Fill on a card asks `card-ask`, and the popup shows the
page's host and the last four digits, with Fill and Cancel. The session host keeps the tab, the item and
the origin it answered with under the token, for one fill, dropped at a lock, at another `card-ask`, at
a fill that does not name them, and when the popup closes, which it sees by a connection
(`runtime.connect`) the popup holds and sends nothing on.
A `fill` of a card without its token is refused, and one whose tab now has another origin answers
`moved`. The step has no setting that turns it off.

### 6.5 Saving a login (D372)

Measured before its code (D373, `browser-matrix.md`): `action.openPopup` works with no click in Chrome
and Firefox, also 7 seconds after the send. The popup then takes the keys typed on the page, until it
closes. The browser refuses to open it while its window is not focused and, in Firefox, while another
panel is open, such as the browser's own question to save the password, on by default there. Then the
offer is the icon's mark alone, with no second attempt.

**What is read.** One user name, one password and the frame's origin, by rules shared by both ways:

- only on a page of §5.1, and only in a frame whose origin equals the top frame's;
- only usable fields (§6.1) that hold a value, never one declared `one-time-code` or for a card;
- with one password field, its value. With several, the value of the one declared `new-password`;
  with none declared, or several declared with different values, the one value that exactly two
  fields repeat; anything else is unclear, and nothing is offered;
- the user name is the field §6.1 finds for that password field, read-only ones included, on that page
  only, and never a field declared `new-password` or `current-password`, a password shown as text.
  With none, it is empty, and the user types it;
- a user name over 1,024 characters counts as none, and a password over 4,096 as nothing to save: a page
  can put anything in a field.

**From the popup.** "Save this login" shows when the probe of `matches` finds a password field that
holds a value, on a writable vault; the probe answers whether, never the value. The frame read is chosen
as in §6.1 step 6, among those of the top frame's origin that hold one. The click sends `save-read`, and the
session host reads the fields with `scripting.executeScript` under the `activeTab` grant. The function
returns nothing unless `location.origin` is still the tab's origin. The popup says why when there is
nothing to save. An offer made this way is dropped when the popup closes.

**The automatic offer.** Off by default. Settings has its switch, which asks for `<all_urls>` on the
click (§7.1). While it is on, the save script runs in the isolated world, in all frames. It is two
files: `save.js`, and `save-read.js`, which the build writes from the function of §6.1, its types
stripped by Node, so both ways read by the same rules.

1. When a password field takes the focus, the script asks `save-arm`, with no value and no URL: the
   origin, the frame and the top frame's origin come from `MessageSender`, as in §7.2. The session host
   answers yes only when the vault is unlocked and not read-only, the page is of §5.1, the frame's
   origin equals the top frame's, the automatic offer is on, and the site is not on the refused list.
   With no session host the answer is no, and none is created.
2. An armed script reads the fields once, at the send: a `submit` event, the Enter key in the
   password field, or a click on the form's button, each only when `isTrusted` and with the user's
   activation (`navigator.userActivation.isActive`). It never reads on `input`, `change` or a key
   other than Enter, and it holds nothing after `save-sent`, when it asks `save-arm` again, for a page
   that refuses the login and stays. A click is sent once its own handlers ran, unless it only turned
   the password into text (D374).
3. The session host checks step 1's conditions again on `save-sent`, drops a login already saved, and
   holds the rest as a candidate: one at a time, a newer one replacing it.
4. The candidate becomes an offer when the tab has no usable password field left in a frame of the
   top origin, which the session host probes every half second, except while the tab loads, for up to
   5 seconds after the send or after a load. A field disabled, read-only or shown as text while the
   site answers is still there. A field still there when the wait ends drops it (D373, D374).
   A changed password, one read beside another value, the old one, also becomes an offer when those
   fields are all empty again: many sites answer with the same form. Until then they hold what was
   typed. The probe tells whether they hold a value, never the value (D379).
5. The session host sends `save-mark`: the icon shows the mark on that tab, and the popup opens once.
   A refused opening is not an error: the mark stays. It is shown again after each page the tab loads,
   since the browser clears it.
6. A popup opened this way closes itself on the first letter or digit typed, unless the user has put the
   focus in one of its fields: the user is typing on the page. The offer and the mark stay, for a click
   on the icon. The keys typed until it closes are discarded, never kept, sent or written to a field
   (D373).

A candidate or an offer lives only in the session host's memory. It is dropped when saved or refused, at a
lock, when its tab closes, when another replaces it, and 5 minutes after the send.

**Confirmation.** The popup shows the site, the password hidden with a reveal button, where it goes and,
for a new login, the user name in a field; an update keeps the item's own:

| Matching logins (§5) | Suggested |
| --- | --- |
| one with the same user name, trimmed, and the same password | no offer |
| one with the same user name and another password | update it |
| only other user names, or none | a new login titled with the page's host, its URL the origin |
| the page gave no user name | the only matching login, unless it already has that password, which makes no offer; with several, the user chooses |

- The user can choose any matching login, or a new one. A trashed or read-only item is never listed.
- An update writes the password only. The previous one stays as an Item Version, as with any edit. The
  session host's tab shows a saved item at once, as it does a passkey saved from §7.4's window.
- Save stays disabled for 500 ms after the offer shows and after each focus of the popup, as Confirm
  in §7.4, since the popup may open while the user types or clicks. The delay alone does not hold
  against someone typing: with the focus on Save, a run of spaces pressed it 522 ms after the popup
  showed. An offer therefore shows with the focus on its title, never on a button or a field (D373).
- The popup gets the password only on the reveal's click (`save-reveal`). `save-confirm` never carries
  it: the session host writes the one it holds.
- "Not now" drops the offer. "Do not offer on this site", for the automatic offer only, adds the
  origin to the refused list, which Settings shows and edits. "Save this login" ignores the list.
- Save counts as activity for the auto-lock. The send of a form, the offer and its refusal do not, nor
  what a popup opened by the offer asks as it loads (`status`, `matches`, an empty `search`), or a site
  could hold the vault open (D374).

## 7. Stored passkeys (D268)

### 7.1 Turning passkeys on

Settings › Passkeys has a switch, off by default. Turning it on calls `permissions.request({origins:
['<all_urls>']})` on the user's click; once granted, the session host registers both content scripts
with `scripting.registerContentScripts`, at `document_start`, in all frames, the MAIN-world one with
`world: 'MAIN'`. Turning it off unregisters them. At start, the session host registers both scripts
again when the switch is on, so a registration lost in an update comes back (D289). Each registration
is read back and tried again, up to five times, until it matches the switches: one left running by a
page being reloaded can undo it. Stored passkeys keep working in the session host's views when the switch is off: they are fields of items.

The automatic offer (§6.5) asks for the same permission, so the permission alone no longer tells which
feature is on (D372). `localStorage` keeps the two switches (`blindvault.extension.sites`), an
installation setting holding no vault data, as §8.2's. A switch is on when its setting is on and the
permission is held (`permissions.contains`). Turning one off unregisters
its scripts, and the permission is removed only when both are off. An installation with the permission and no setting had passkeys on: it keeps them on, and
the automatic offer off. Revoking the permission in the browser turns both off and unregisters every
script, at once or at the session host's next start, so granting it again, by the browser or by one
switch, never brings the other back.

While the switch is off and the unlocked vault holds a passkey in an item outside the trash, the
vault's notices list one saying that sites are not offered these passkeys, with a button that opens
Settings › Passkeys and "Not now", which hides it until the vault locks; the passkey's card in an
item says the same in one line. Both follow the switch and the permission (`permissions.onAdded`,
`onRemoved`). The switch stays off by default, and the permission is asked only on its click (D338).

### 7.2 Interception

- The MAIN-world script keeps the original `navigator.credentials.create` and `get` and replaces
  them. A call whose options have no `publicKey`, or that asks for `mediation: 'conditional'`, goes
  straight to the original (D283).
- It serializes the `publicKey` options and sends them to the isolated content script with a
  random request ID. The isolated script forwards them to the service worker with
  `runtime.sendMessage`. Both apply first the browser's own rules for a WebAuthn call, which the
  MAIN-world script's replacement skips. The isolated script checks that a frame below the top one
  holds the Permissions Policy feature of the call (`publickey-credentials-get` or `-create`,
  through `document.featurePolicy.allowsFeature`, which the page cannot replace in that world); in
  a browser without `featurePolicy` (Firefox), a frame of another origin than the top one fails.
  The service worker checks that the page has the focus: `sender.tab.active`, in a window that
  `windows.get` reports focused; a frame's own `document.hasFocus()` is not the browser's rule,
  which is the page's focus. On a failure the call goes back to the browser at once, with no
  window, so a background tab or an undelegated ad frame neither opens a window nor takes the
  focus (D333).
- The service worker takes the origin, `frameId` and top frame's origin only from `MessageSender`
  (`sender.origin`, `sender.frameId`, `sender.tab.url`), never from the message, and forwards the
  request to the session host. A message whose sender has no tab, or no `sender.origin`, is
  dropped: `sender.url` names a sandboxed frame's URL, not its opaque origin, and every browser of
  §10 gives `sender.origin` (D305). A frame of an opaque origin reports `null`, which the session
  host hands to the browser.
- The session host checks, in order, and hands the call back to the browser on the first failure:
  1. the origin is `https:`, or `http://localhost`;
  2. `rpId` (absent: the origin's host) equals the origin's host, or is a registrable suffix of it
     that is not itself a public suffix (§5.5), and is not an IP address, which browsers refuse
     (D305);
  3. for `create`, `pubKeyCredParams` lists ES256 (`-7`) or EdDSA (`-8`);
  4. for `create`, `authenticatorSelection.authenticatorAttachment` is not `cross-platform` (D288).
- Handing back means the isolated script tells the MAIN-world script to call the original with the
  page's options. The spike saw Firefox refuse a hand-back under automation when the confirmation
  window had taken the focus (`docs/spikes/extension.md` §3); the implementation tests it by hand.
- The answer travels back the same way. A call whose answer never comes (the session host closed)
  ends with `NotAllowedError` 5 s after its bounded timeout (§7.4); the page's `signal` aborts the
  call with its reason, a later answer is ignored, and the MAIN-world script sends `passkey-cancel`,
  which ends the request in the session host and closes its window (§7.7, D305). The MAIN-world script builds the
  `PublicKeyCredential` the page receives, as the spike measured: `instanceof PublicKeyCredential` true,
  `getClientExtensionResults()` with `credProps.rk: true` on create, `toJSON()` complete.
- The credential reports `authenticatorAttachment: "platform"`, and on create `getTransports()`
  answers `["internal", "hybrid"]`. Of the extensions the page asks for, only `credProps` is
  answered; the others, `prf` included, are left out, as by an authenticator without them.
  `userVerification: "required"` is met, since the vault is unlocked (D288).

### 7.3 Credentials

- `clientDataJSON` is built by the session host with `type`, the page's `challenge`, the origin from
  `MessageSender`, and, in a cross-origin iframe, `crossOrigin: true` and `topOrigin`. A frame is
  cross-origin when its origin differs from the top frame's: the browser gives no chain of
  ancestors, so a frame of A inside a frame of B inside A reports `crossOrigin: false` (accepted,
  D305).
- Authenticator data: `SHA-256(rpId)`, flags UP, UV, BE and BS set (AT on create), `signCount` 0;
  on create, attested credential data with a zero AAGUID, a random 16-byte `credentialId` and the
  COSE public key. Attestation is `none` (`fmt: "none"`, empty `attStmt`).
- ES256 is preferred when the site lists both; keys and signatures follow D268: ES256 through
  WebCrypto with the private key imported non-extractable only to sign, its `r ‖ s` written as a
  DER `Ecdsa-Sig-Value`, EdDSA through libsodium.
- A new ES256 key is generated extractable, exported once as PKCS#8 and rewritten in the fixed
  layout of `record-content.md` §4, the exported bytes wiped; a new EdDSA key is a random 32-byte
  seed. The session host keeps no imported key after the signature.
- The `passkey` field (`record-content.md` §4, D288) holds the private key in PKCS#8,
  `credentialId`, `rpId`, `userHandle`, the user name and the creation date.
- `packages/crypto` holds the key generation, the PKCS#8 layouts, the signatures, the
  authenticator data and the `attestationObject`; `apps/web` the checks of §7.2, the choice of
  passkey and `clientDataJSON`.

### 7.4 Confirmation window

Every create and get opens `confirm.html#<token>` with `windows.create({type: 'popup'})`, of the
extension's origin, so the page can neither cover nor click it. It asks the session host for the request's
details (`confirm-details`) and shows:

- the origin, and the top frame's origin when they differ;
- the `rpId` and, for create, the user name and display name the site sent;
- for get, the passkeys that can answer: those of the `rpId` whose `credentialId` is in
  `allowCredentials`, or every one of the `rpId` when the list is empty, each `credentialId` once,
  since a duplicated item holds the same key (D288); the user picks one;
- for create, where to save it: a matching Login item (§5) chosen from a list, or a new Login
  item titled with `rp.name`, with the URL `https://<rpId>` and `user.name` as its user name
  (D288). When the vault already holds a passkey of that `rpId` and `userHandle`, the window says
  it will be replaced, and Confirm replaces it in every item holding it, as an authenticator
  overwrites a credential of the same account. The choice starts on the first listed item holding
  it, else on the new item (D314);
- "Use another authenticator", which hands the call back to the browser;
- Cancel, which answers `NotAllowedError`.

The click on Confirm is the user presence (UP). UV is reported because the vault is unlocked.
Confirm stays disabled for 500 ms after the request shows and after each time the window takes the
focus, as a browser's permission prompt, so a click a page drew onto the spot where the window
appears is not the user presence (D305).

**Cases.**

| Case | Answer |
| --- | --- |
| Vault locked, or no session host | with no session host, the service worker creates it, pinned and in the background, and forwards the request; the window says BlindVault is locked and offers "Open and unlock" (focuses the session host; once the vault unlocks, the window opens again with the request) or "Use another authenticator"; the page's call waits until its `timeout` (D289) |
| A second request while one is pending, from any tab | handed to the browser at once, with no window and no focus taken, so a tab in the background does not break passkeys in the others (D305) |
| The page aborts its call (`signal`) | the request ends with `NotAllowedError`, sent to a frame no longer waiting; the window closes (D305) |
| `timeout` elapses (the page's, bounded to 30 s to 600 s; 300 s without one), or the window closes | `NotAllowedError`; the window closes |
| get with no passkey for the `rpId` | the window says so and offers another authenticator |
| create on a read-only vault (D73) | handed to the browser at once, with no window |
| create whose `excludeCredentials` lists a held `credentialId` of its `rpId` | the window shows the request as usual; after Confirm, `InvalidStateError`, so a page learns it only from the user's click; a held `credentialId` of another `rpId` is not matched, as by an authenticator, so a site learns nothing of an account on another (D305) |
| a lock while the window is open | the window closes; `NotAllowedError` |
| create whose replaced passkey is in a read-only item (D52, D74) | after Confirm, `NotAllowedError`, and nothing is written, since a write touching a read-only record is blocked as a whole |

A get writes nothing, since `signCount` is always 0 (D268), and so works on a read-only vault.

### 7.5 History

Removing a passkey makes an Item Version that keeps its private key until history is purged; the
remove dialog says so and tells the user to remove the passkey on the site too (D268). Replacing
one keeps the replaced key the same way.

Duplicate keeps the `passkey` fields in the copy, since duplicating and then trashing the original
is how old values leave history (D135), and the original's passkey must not leave with it (D288).

### 7.6 In the app

On every platform, the PWA included (D288):

- the viewer shows each passkey's `rpId`, user name and creation date, under its `label` when it
  has one; never its private key or `userHandle`, and no copy of them;
- the editor can remove a passkey, with the notice of §7.5, and cannot add or edit one: passkeys
  are created only by a site, through the extension;
- search reads `rpId` and `userName`, never `privateKey` or `userHandle` (D132);
- an app older than the `passkey` field type shows the item read-only (D52).

### 7.7 Messages (D289)

The keys of each message, beside `v`, `type` and `id` (§4). Bytes travel as base64url without
padding. Every key is checked by type and range on receipt, and an unknown key is refused.

**Request.** The MAIN-world script draws `request`, 32 lowercase hexadecimal digits, and copies from
the page's `publicKey` options only the keys below, so a key WebAuthn adds later breaks no site:

| Call | `options` |
| --- | --- |
| create | `rp` `{id?, name}`, `user` `{id, name, displayName}`, `challenge`, `pubKeyCredParams` `[{type, alg}]`, `timeout?`, `excludeCredentials?` `[{type, id}]`, `authenticatorSelection?` `{authenticatorAttachment?}`, `extensions?` `{credProps?}` |
| get | `challenge`, `rpId?`, `timeout?`, `allowCredentials?` `[{type, id}]` |

Bounds: `challenge` 16 to 1,024 bytes; `user.id` 1 to 64 bytes; each credential `id` 1 to 1,023
bytes, at most 64 per list, as for `pubKeyCredParams`; `rp.name`, `user.name` and
`user.displayName` at most 255 code points, without a line break; `rpId` and `rp.id` at most 253
characters; `timeout` a non-negative integer. A request that fails a check goes to the browser,
which gives the page its own error.

**Route.**

1. The isolated script sends `passkey-create` or `passkey-get` `{request, options}` to the service
   worker.
2. The service worker drops it when its sender has no tab, and otherwise forwards it to the session
   host as `{request, options, tabId, frameId, origin, topOrigin}`, every value but `request` and
   `options` taken from `MessageSender` (§7.2). With no session host it creates one (§7.4) and
   forwards the request once the page listens.
3. The session host answers at once `{ok: true}`, and the service worker answers the isolated
   script the same. Any other answer, or none, hands the call to the browser.
4. When the request ends, the session host sends `passkey-answer` `{tabId, frameId, request,
   result}` to the service worker, which hands `{request, result}` to that frame with
   `tabs.sendMessage(tabId, …, {frameId})`. The isolated script takes it only from the extension
   and passes it to the MAIN-world script that drew `request`.
5. A call the page aborts: the MAIN-world script sends `passkey-cancel` `{request}` to the isolated
   script, which forwards it to the service worker only for a request it relayed and not yet
   answered. The service worker drops it when its sender has no tab, and otherwise hands
   `{request, tabId, frameId}`, `tabId` and `frameId` from `MessageSender`, to an existing session
   host, creating none. The session host ends the pending request only when all three match, so a
   page ends no other frame's request (D305). The service worker registers a request the moment it
   takes it, before it reads the page's focus or looks up the session host, so a cancel that comes
   at any point of the forward, the session host loading included, is kept for it: the forward
   stops, creating no session host and handing nothing to one, or, when the session host took the
   request meanwhile, the service worker sends the cancel after it (D333).

**Result.**

| `result.kind` | Keys | Page |
| --- | --- | --- |
| `browser` | — | the original `create` or `get` with the page's options |
| `error` | `name`: `NotAllowedError` or `InvalidStateError` | a `DOMException` of that name |
| `created` | `id`, `clientDataJSON`, `attestationObject`, `authenticatorData`, `publicKey`, `publicKeyAlgorithm` | a `PublicKeyCredential` (§7.2) |
| `asserted` | `id`, `clientDataJSON`, `authenticatorData`, `signature`, `userHandle` | a `PublicKeyCredential` (§7.2) |

**Window.** The session host draws `token`, 32 lowercase hexadecimal digits, from the CSPRNG, per
request and again when the window opens again on unlock, and opens `confirm.html#<token>`. The window
sends:

- `confirm-details` `{token}`, answered with `state`, whose `kind` is:
  - `locked`;
  - `get`: `origin`, `topOrigin` when it differs, `rpId` and `passkeys` `[{credentialId, title,
    userName?}]`, each `credentialId` (hexadecimal) once (§7.4);
  - `create`: `origin`, `topOrigin` when it differs, `rpId`, `rpName`, `userName`, `displayName`,
    `items` `[{itemId, title, username?}]`, the matching Login items (§5), `replaces`, whether
    Confirm replaces a held passkey of the `rpId` and `userHandle`, and `holder`, the `itemId` of the
    first listed item holding it, when one does (D314).
- `confirm-choice` `{token, choice}`, with `choice` `use` and `credentialId` (get), `save` and
  `itemId` (create into that item), `save-new` (create into a new item), `browser` or `cancel`;
  `credentialId` and `itemId` are keys of the message beside `choice`. The session host answers
  `{ok: true}` once the request ended, `locked` to a `use`, `save` or `save-new` while the vault is
  locked, and `not-found` to a `credentialId` or `itemId` the window did not list.

A token other than the pending request's is answered `not-found`. The session host closes the
window when the request ends, on a lock (§3.2), and on unlock, to open it again with the request.
"Open and unlock" sends `open-host` (§4). The window closed by the user ends the request with
`NotAllowedError`.

## 8. Updates and the version lock (D270, D285)

### 8.1 Deferring the update

The service worker listens to `runtime.onUpdateAvailable`, so the browser does not reload the
extension at once. When the vault is locked or no session host exists it calls `runtime.reload()`;
otherwise the session host reloads the extension when the vault next locks.

- The service worker finds the session host among `runtime.getContexts({contextTypes: ["TAB"]})`
  by its URL, and reloads only when there is none.
- The session host listens too (the platform's update flow): it reloads at once when the vault is
  locked or absent and no operation runs, the condition of the web's update (D152), and otherwise
  on the first change of state that meets it. A browser restart
applies the update anyway; the vault then reopens locked at the new version.

### 8.2 Confirmation, and what it does not do

The installation keeps the last confirmed version and manifest hash in `localStorage`
(`blindvault.extension.confirmed`), an installation setting holding no vault data, as the STUN list
does (D209). The running hash is the one About shows: the SHA-256 of the package's
`asset-manifest.txt`, read at startup. At startup, when the
running version or hash differs, the first screen shows both, old and new, and the link to the
release, and opens no vault until the user confirms. A first installation records them with the
onboarding's notice, trust on first use as on the web. "First" means no record and no vault: a
vault with no record, or with a record that cannot be read, asks for the confirmation, with the
previous version shown as unknown.

**Limit.** This confirmation is transparency, not protection. The new code installed by the store
is the code that shows it, and a malicious version can skip it. What holds is §8.1: the running code
keeps the session until the vault locks. The store and the publisher account remain roots of trust
(`threat-model.md`, A6).

**Checking a store's package.** Download the CRX (Chrome Web Store) or XPI (AMO) of the installed
version, unpack it, remove `_metadata/` (Chrome) or `META-INF/` (Firefox), and run `shasum -a 256 -c
asset-manifest.txt` in it; the hash of `asset-manifest.txt` must equal the one About shows and the
release publishes. `docs/build.md` gives the commands.

**Verified uploads (D330).** The Web Store item takes only a CRX signed by the maintainer's offline
key, which `apps/extension/build/sign-crx.sh` makes from the release's ZIP; the store signs the package it
serves with its own key. AMO takes the release's ZIP.

**What the Chrome Web Store rewrites (D343).** The store serves `manifest.json` with one insertion
after its opening `{\n`: `"update_url": "https://clients2.google.com/service/update2/crx",` and an
empty line. The check takes out exactly those bytes at that place and fails on anything else, so
`manifest.json` is still checked against its line of `asset-manifest.txt`; every other file is
served as built. The store adds no `key`.

**What AMO rewrites (D344).** AMO serves `manifest.json` without its final newline. The check
adds that newline back, asserting it is missing, so `manifest.json` is still checked against its
line of `asset-manifest.txt`; every other file is served as built.

## 9. Onboarding, pairing and sync

- The first screen is the app's (D198), with the three starts. In the extension it adds that the
  extension is a separate device of the vault, recommends pairing with the PWA or another device,
  and states that the extension sees new items only after a sync.
- Pairing on the same machine uses copy/paste (D203); sync is the manual flow (D216). Neither
  changes.

## 10. Browsers

| Browser | Status | Minimum |
| --- | --- | --- |
| Chrome | tested | 127, where `action.openPopup` left the policy-installed extensions (Chrome's "What's new in Chrome extensions") |
| Firefox | tested | 149, where `action.openPopup` left its preference (Bugzilla 1799344); MAIN-world scripts need 128 |
| Edge, Brave | installed from the Chrome Web Store; listed in `browser-matrix.md` as untested | as Chrome |
| Safari | not in v1 (D267) | — |

The spike measured Chrome 158 and Firefox 160 on macOS only (D282).

Firefox's `idle` reports `idle` and `active` only, never `locked` (its `ext-idle.js`, read in
Firefox 161): the Firefox extension has no operating-system lock (§3.2, D311).

## 11. Out of v1

An icon or a bar in the page's fields; conditional mediation; Safari; importing passkeys from other managers (D268); a card in
a payment provider's frame; fields that do not declare their meaning; a code split over one box per
digit (D371). Codes, cards and identities, out of v1, are specified in §6.4 (D371), and saving a login
in §6.5 (D372).

## 12. Tests

Unit tests in `apps/extension` and `apps/web`, Playwright, and by hand on `webauthn.io` for
passkeys (D287):

- Playwright cannot open an extension's page in Firefox, through its own build or WebDriver BiDi;
  Marionette can, once the page is opened from the browser's chrome (D346). The function the session
  host injects into a page runs in Chromium, Firefox and WebKit pages in
  `apps/web/e2e/extension-fill.spec.ts`; the extension's pages run in Chromium (`apps/extension/e2e`)
  and, for the popup and the session host, in Mozilla's Firefox through Marionette
  (`apps/extension/e2e/firefox`, CI job `extension-firefox`), on a test copy granting `<all_urls>`;
  loading the package in Firefox, its toolbar, the shortcut and passkeys there are checked by hand,
  as `browser-matrix.md` lists.
- Playwright cannot click the toolbar or press a command, the gestures that grant `activeTab`. The
  Chromium tests of filling load a test copy of the package whose manifest grants the test sites as
  host permissions, and send the popup's and the service worker's messages from those pages; the
  released package has no host permission.
- Nor can it answer the permission prompt of Settings › Passkeys. The Chromium tests of passkeys
  (`apps/extension/e2e/passkey.spec.ts`) load a test copy granting `<all_urls>`, so the session host
  registers the content scripts at start (§7.1), and click the confirmation window.

Negative tests, each named in `security-invariants.md` (CRYPTO-INV-026 for filling):

- **Matching.** `http:` page; port differs; `www.` differs without the flag; the flag on an IP or a
  public suffix; a private-section suffix (`github.io`); punycode host; unparsable URL field;
  trashed item.
- **PSL.** Every line of `test_psl.txt`.
- **Filling.** A cross-origin iframe with a focused password field is not a target; a transparent
  or zero-size field is not usable (D305); a navigation between probe and fill writes nothing; a fill never submits; a `matches` or `fill` message from
  a content script is ignored; a `fill` for an item that does not match the tab is refused.
- **Codes, cards and identities** (CRYPTO-INV-026, CRYPTO-INV-036). A code for a login that does not
  match is refused; a code never goes into a user name's field; a page on `http:`, a cross-origin
  payment frame, a transparent field and a field with no declaration get nothing; the PIN is never
  written, listed or copied; a card's `fill` with no token, a used one, another item's or tab's, or one
  from before a lock is refused; a navigation between the confirmation and the fill writes nothing.
- **Saving a login** (CRYPTO-INV-037). A cross-origin frame's password is never read; `http:`, a locked
  or a read-only vault reads nothing; a navigation before the read returns nothing; a token once used,
  refused, replaced, from before a lock or from a closed popup saves nothing; an item of another site,
  trashed or read-only is refused; the password never leaves the session host without the reveal. For the
  automatic offer: no frame is armed, and no sent login held, with the vault locked or read-only, the
  offer off, a refused site, a frame of another origin or `http:`; an event the page makes, or one with
  no activation of the user, reads nothing; a page that still asks for the password makes no offer; an
  offer ends at a lock, after 5 minutes, with its tab, when replaced or refused; `save-arm` and
  `save-sent` are taken from the service worker alone, which takes no origin from a message.
- **RPC.** Unknown `v`, `type` or key refused; a message without the extension's sender refused.
- **Locks.** Browser without focus for the hidden-app time locks; the OS lock locks; browsing does
  not reset auto-lock, nor does a passkey request or a window loading its details; closing the
  session host locks; a lock closes the confirmation window.
- **Passkeys.** A forged origin in the message is ignored; an `rpId` of another site, a public
  suffix, or on `http:` goes to the browser; `excludeCredentials` answers only after the click;
  `signCount` 0 and the flags; create on a read-only vault goes to the browser; conditional
  mediation goes to the browser; a create asking for `cross-platform` goes to the browser; a create
  for a held `rpId` and `userHandle` replaces it in every item; a malformed PKCS#8 layout makes the
  item read-only (`record-content.md` §2); search never matches a private key or `userHandle`;
  `excludeCredentials` never matches another `rpId`'s passkey; an IP address as `rpId` goes to the
  browser; a sender without `sender.origin` is dropped; Confirm is disabled for 500 ms after it
  shows and after each focus; a second request goes to the browser; an aborted call ends its
  request, and only that frame's (D305). Each named in `security-invariants.md` under
  CRYPTO-INV-027.
- **Version lock.** A changed hash shows the confirmation before unlock; `onUpdateAvailable` with
  the vault unlocked does not reload.

## 13. Threat model

`threat-model.md` A9 (malicious website) and A6 (store and publisher account) hold the entries this
document specifies.
