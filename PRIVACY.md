# Privacy policy

BlindVault collects no data. It has no server that holds user data, no accounts, no analytics, no
advertising and no telemetry. The developer receives nothing from the app: no usage data, no crash
reports, no vault contents.

What the user keeps in the vault (logins, payment cards, identities and the rest) is handled on the
user's own devices, as described below. The Chrome Web Store asks for these kinds of data to be
declared even when they never reach the developer, so its listing names them.

This policy covers the browser extension (Chrome Web Store, Firefox Add-ons), the web app at
`https://blindvault.allisson.dev` and the Android app. Its history is the history of this file.

## What stays on the device

- **The vault.** Every item, attachment and stored passkey is encrypted on the device before it is
  stored, in the browser's or the app's own storage. The keys come from the user's password, a
  passkey or a device key, and never leave the device in the clear.
- **Settings of the installation.** The STUN servers in use, the relays the user entered and, in the
  extension, the last confirmed version and which features are on: none holds vault data.
- **Sites with no offer.** The sites where the user chose "Do not offer on this site" are kept
  encrypted, on that device only.
- **Backups.** A `.bvault` backup is an encrypted file the user saves where they choose.

## What goes over the network

- **Pairing and sync.** Devices connect to each other directly over WebRTC, end-to-end encrypted.
  To find a route, the device asks the STUN servers in use (by default `stun.l.google.com` and
  `stun.cloudflare.com`, editable on every pairing screen). Those servers see the device's IP
  address and that a connection is being set up; they see no vault data. With "same network only",
  no STUN server is asked.
- **Automatic sync, off by default.** Only when the user turns it on and enters relays (Nostr or
  MQTT servers, public ones or their own), the device keeps a connection to each of them while the
  vault is unlocked, so that devices find each other with no code exchanged. A relay sees the
  device's IP address, when it connects, and a fixed topic, the same for every device of the vault,
  so it can link that vault's connections over time. What passes through it is encrypted for the
  other device and carries only the network details that start a sync, never vault data, but a relay
  may keep a copy. BlindVault runs no relay and suggests none.
- **Testing relays.** The "Test relays" button connects once to each address typed and sends random
  bytes on a random topic. Those relays see the device's IP address.
- **Loading the web app.** `blindvault.allisson.dev` is served by Cloudflare Pages, which, as any
  web server, receives the IP address and browser details of each request for the app's files.
  The extension and the Android app carry their own copy and do not load it.
- **Passkeys, passwords and codes for Android apps.** When an Android app asks for a passkey,
  a password or a one-time code, BlindVault reads `https://<domain>/.well-known/assetlinks.json`
  from the website of the passkey or the login, to check that the app belongs to it. That website
  sees the request.

Nothing else is sent.

## What the extension and the Android app read in a page

- **Filling.** Only after the user's gesture (the toolbar button or the keyboard shortcut), the
  extension reads the address of the current tab to find the matching logins, and which fields the
  page has, to offer a payment card or an identity where it asks for one. It writes the chosen item
  into the page's fields: a login with its one-time code, a card after the user confirms the site, or
  an identity. It never submits a form.
- **Saving a login, when the user asks.** On the click on "Save this login" in its popup, the
  extension reads the user name and the password typed in the page.
- **Offering to save a login, off by default.** Only when the user turns it on in Settings › Save
  logins, which asks the browser for access to all sites, the extension reads the user name and the
  password at the moment the user sends them, only while the vault is unlocked and never while the
  user types. To tell whether the site took the login, it then checks for a few seconds whether the
  page still has a password field.
- **Until the user confirms.** A login read in either way stays in memory. It is saved in the vault
  only when the user confirms it, and otherwise discarded: when refused, when the vault locks, when
  the tab closes, or after 5 minutes at most.
- **The Android app.** When BlindVault is the phone's autofill service, Android tells it which site
  or app is asking and which fields the screen has, so that it can offer an item. After a login is
  sent on a site in a browser, Android asks whether to save it, and hands the form's values to
  BlindVault only if the user accepts. BlindVault keeps the user name and the password in memory, 5
  minutes at most, and saves them only when the user confirms in its own window.
- **Stored passkeys.** Only when the user turns them on in Settings › Passkeys, which asks the
  browser for access to all sites, the extension answers the sites' passkey requests, each after
  the user confirms it in its own window.
- **The clipboard.** A copied password or code is written to the clipboard and cleared after the
  time set in Settings.

What is read in a page is never sent to the developer or to anyone else. A saved login is part of the
vault: it is encrypted, and reaches only the user's own paired devices and backups.

## The stores

The Chrome Web Store, Firefox Add-ons and GitHub, from which the Android app is downloaded, install
and update the app under their own privacy policies.

## Contact

Questions and reports: <https://github.com/allisson/blindvault/issues>.
