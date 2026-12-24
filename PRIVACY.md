# Privacy policy

BlindVault collects no data. It has no server that holds user data, no accounts, no analytics, no
advertising and no telemetry. The developer receives nothing from the app: no usage data, no crash
reports, no vault contents.

This policy covers the browser extension (Chrome Web Store, Firefox Add-ons), the web app at
`https://blindvault.allisson.dev` and the Android app. Its history is the history of this file.

## What stays on the device

- **The vault.** Every item, attachment and stored passkey is encrypted on the device before it is
  stored, in the browser's or the app's own storage. The keys come from the user's password, a
  passkey or a device key, and never leave the device in the clear.
- **Settings of the installation.** The STUN servers in use and, in the extension, the last
  confirmed version: neither holds vault data.
- **Backups.** A `.bvault` backup is an encrypted file the user saves where they choose.

## What goes over the network

- **Pairing and sync.** Devices connect to each other directly over WebRTC, end-to-end encrypted.
  To find a route, the device asks the STUN servers in use (by default `stun.l.google.com` and
  `stun.cloudflare.com`, editable on every pairing screen). Those servers see the device's IP
  address and that a connection is being set up; they see no vault data. With "same network only",
  no STUN server is asked.
- **Loading the web app.** `blindvault.allisson.dev` is served by Cloudflare Pages, which, as any
  web server, receives the IP address and browser details of each request for the app's files.
  The extension and the Android app carry their own copy and do not load it.
- **Passkeys for Android apps.** When an Android app asks for a passkey or a password, the app reads
  `https://<domain>/.well-known/assetlinks.json` from the website the request names, to check that
  the app belongs to it. That website sees the request.

Nothing else is sent. The app's Content Security Policy refuses any other connection.

## What the extension reads in a page

- **Filling.** Only after the user's gesture (the toolbar button or the keyboard shortcut), the
  extension reads the address of the current tab to find the matching logins, and which fields the
  page has, to offer a payment card or an identity where it asks for one. It writes the chosen item
  into the page's fields: a login with its one-time code, a card after the user confirms the site, or
  an identity. It never submits a form.
- **Stored passkeys.** Only when the user turns them on in Settings › Passkeys, which asks the
  browser for access to all sites, the extension answers the sites' passkey requests, each after
  the user confirms it in its own window.
- **The clipboard.** A copied password or code is written to the clipboard and cleared after the
  time set in Settings.

What the extension reads in a page stays on the device.

## The stores

The Chrome Web Store, Firefox Add-ons and GitHub, from which the Android app is downloaded, install
and update the app under their own privacy policies.

## Contact

Questions and reports: <https://github.com/allisson/blindvault/issues>.
