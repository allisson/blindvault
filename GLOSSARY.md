# BlindVault

A local-first, end-to-end encrypted personal vault that lives only on the user's devices and in encrypted backup files.

UI copy in pt-BR uses the `_pt-BR_` form of each term. An entry without one has no UI presence.

## Vault contents

**Vault**:
The body of encrypted items, folders and history, replicated across the devices and backups of the people who can open it; either a personal vault or a shared vault.
_pt-BR_: cofre
_Avoid_: account, database, wallet

**Vault root**:
The top level of the vault, where an item or folder with no parent folder lives.
_pt-BR_: raiz do cofre
_Avoid_: home, top folder, unfiled

**Item**:
One stored entry in the vault, made of typed fields.
_pt-BR_: item
_Avoid_: entry, secret, record (in UI copy)

**Item cap**:
The largest content an item may hold, so it can always be edited, trashed and kept in history.
_Avoid_: item size limit, max item size

**Field**:
One typed value inside an item, such as a URL, a secret or a TOTP.
_pt-BR_: campo
_Avoid_: attribute, property

**Field type**:
The kind of value a field holds, from a closed list such as text, secret, URL, date, TOTP or seed phrase; it sets how the value is checked, shown and masked.
_pt-BR_: tipo de campo
_Avoid_: field kind, data type

**Field role**:
The meaning a field has in its item's template, such as username or password, kept with the field so every device labels and uses it alike; a field the user added has none.
_Avoid_: field key, field kind, template field

**Seed phrase**:
A cryptocurrency wallet's BIP39 phrase stored as a field of an item; unrelated to the Recovery Phrase.
_pt-BR_: frase-semente
_Avoid_: seed, BIP39 seed, wallet seed

**TOTP secret**:
The shared secret of a TOTP field, from which its one-time codes are computed.
_pt-BR_: segredo TOTP
_Avoid_: seed, TOTP seed, TOTP key

**Passkey**:
A WebAuthn credential for a website or app, stored as a field of an item and used to sign in there; unrelated to the unlock passkey.
_pt-BR_: passkey
_Avoid_: FIDO credential, WebAuthn key, discoverable credential (in UI copy)

**Attachment**:
A file kept with an item, stored apart from the item's fields and held by every device; replacing the file adds a new attachment.
_pt-BR_: anexo
_Avoid_: file field, blob, document (in UI copy)

**Template**:
A field layout an item is created from, such as Login or Card.
_pt-BR_: modelo
_Avoid_: type, category, item type

**Factory template**:
A template that ships with BlindVault, as opposed to one a user creates.
_Avoid_: built-in type, default template, preset

**Folder**:
A named, nestable container in the vault that holds items and other folders; each item lives in exactly one folder or at the vault root.
_pt-BR_: pasta
_Avoid_: collection, directory, group

**Tag**:
A flat label that classifies items across folders.
_pt-BR_: tag
_Avoid_: label, category

**Favorite**:
An item the user marked to find first, on every device.
_pt-BR_: favorito
_Avoid_: starred item, pinned item

**Password health**:
Which logins hold a weak password or a repeated one.
_pt-BR_: saúde das senhas
_Avoid_: security score, audit, watchtower

**Repeated password**:
A password that two or more logins outside the trash hold with exactly the same value.
_pt-BR_: senha repetida
_Avoid_: reused password, duplicate password

**Read-only record**:
A record the app shows but will not change, because its HLC is beyond the future-clock bound or, for an item, an Item Version or the Recovery Envelope, because it holds content from a newer app version.
_pt-BR_: somente leitura
_Avoid_: read-only item (for other records), locked item, frozen item

**Read-only vault**:
A vault that refuses every write on one device, except retirement and the automatic purge, while the greatest HLC that device has issued or accepted is beyond the future-clock bound of its clock.
_pt-BR_: cofre somente leitura
_Avoid_: frozen vault, locked vault

**Item Version**:
An encrypted past snapshot of an item, kept in its history.
_pt-BR_: Versão do Item
_Avoid_: revision, history entry

**Trash**:
The state of a tombstoned item or folder whose content has not yet been purged and can still be restored from the trash.
_pt-BR_: lixeira
_Avoid_: recycle bin, deleted items

**Trash operation**:
One user action that sent a set of records to the trash together, so they can be restored together.
_Avoid_: batch delete, deletion group

**Tombstone**:
A record marked as deleted; it keeps its content until purge and is never removed, so no device can bring the record back with an older write.
_Avoid_: deletion marker, delete flag

**Purge**:
The automatic removal of a trashed record's content and history, leaving only its tombstone.
_pt-BR_: remover de vez (removido de vez)
_Avoid_: hard delete, empty trash

**Restore from the trash**:
Bringing a trashed item or folder back before its purge.
_pt-BR_: restaurar da lixeira
_Avoid_: undelete, recover, restore (unqualified)

**Restore a version**:
Making an Item Version's content an item's current state again, as a new edit.
_pt-BR_: restaurar a versão
_Avoid_: revert, roll back, restore (unqualified)

**Duplicate**:
Making a new item with another item's current content, its own identity and no history.
_pt-BR_: duplicar; duplicata (the new item)
_Avoid_: clone, copy (within one vault)

**Marked items**:
The **Items** the user has picked in the item list for a **Bulk action**; unrelated to the item currently open.
_pt-BR_: itens marcados
_Avoid_: selection (that is the open item), batch, checked items

**Bulk action**:
One user action applied at once to every one of the **Marked items**.
_pt-BR_: ação em massa
_Avoid_: batch action, mass action, bulk edit

## Records

**Record**:
One encrypted, synchronized unit of vault data, such as an item, a folder, an Item Version or a Device record.
_pt-BR_: registro
_Avoid_: row, document, object

**Record header**:
The small cleartext part of a record that identifies it and orders its changes; readable but authenticated.
_Avoid_: metadata, envelope

**HLC**:
The hybrid logical clock value that orders every change to a record across devices.
_Avoid_: timestamp, version number, revision

**Future-clock bound**:
How far ahead of a device's own clock a change's HLC may be before that device refuses it or treats the record as read-only.
_Avoid_: clock limit, skew window, max drift

**Record key**:
A random key that protects the content of exactly one record.
_Avoid_: item key, data key, per-item key

## Keys and recovery

**Master Key**:
The root secret of the vault, identical on every device that holds the vault.
_pt-BR_: Chave Mestra
_Avoid_: root key, vault password

**Vault Key**:
The key of one key epoch that protects every record key.
_pt-BR_: Chave do Cofre
_Avoid_: data key, encryption key

**Key epoch**:
The generation number of the Vault Key.
_Avoid_: key version, key generation

**Local password**:
The per-device password that unlocks the vault on that device only.
_pt-BR_: senha local
_Avoid_: master password, vault password

**Device KEK**:
The device-local key derived from the local password that unlocks the Master Key.
_Avoid_: password key, local key

**Local Config**:
The per-device settings and key-wrapping material that are never synchronized.
_pt-BR_: Configuração Local
_Avoid_: local settings, device state, profile

**PRF KEK**:
A device-local key, derived from a WebAuthn PRF credential, that unlocks the vault on that device as an alternative to the local password.
_Avoid_: biometric-derived wrapping key, biometric wrapping material

**Unlock passkey**:
The WebAuthn PRF credential, held by an authenticator or a platform account, from which a device derives its PRF KEK.
_pt-BR_: passkey de desbloqueio
_Avoid_: passkey (alone, in this sense), biometric unlock

**Keystore KEK**:
A device-local key, derived from a secret that only the Android Keystore releases behind biometric confirmation, that unlocks the vault on that device as an alternative to the local password.
_Avoid_: biometric key, fingerprint unlock key

**Biometric unlock**:
The name the Android app's screens give to unlocking with the Keystore KEK.
_pt-BR_: desbloqueio por biometria
_Avoid_: fingerprint unlock (other strong biometrics count too)

**Recovery Phrase**:
The 24-word phrase that represents the vault's recovery secret.
_pt-BR_: Frase de Recuperação
_Avoid_: seed, Bitcoin seed

**Recovery KEK**:
The key derived from the Recovery Phrase that opens the Recovery Envelope and the backups made for it.
_Avoid_: phrase key, seed key

**Recovery Envelope**:
The record that holds the vault's Master Key protected by the Recovery Phrase, together with what any unlocked device needs to make backups that phrase can open; shared by every device and every backup.
_pt-BR_: Envelope de Recuperação
_Avoid_: recovery wrapping, recovery mechanism

**Check Recovery Phrase**:
Confirming, on an unlocked device, that a typed Recovery Phrase opens the current Recovery Envelope and the backups made for it.
_pt-BR_: Conferir a Frase de Recuperação
_Avoid_: verify phrase, test phrase

**Regeneration**:
Replacing the Recovery Phrase and the Recovery Envelope with new ones without changing the Master Key; the response to a lost phrase, not an exposed one.
_pt-BR_: regenerar (a Frase de Recuperação)
_Avoid_: reset phrase, rotate phrase, new phrase

**Re-founding**:
Replacing every key of the vault, and the vault's identity, while keeping its current items and folders; the response to a compromised Master Key.
_pt-BR_: refundar (o cofre)
_Avoid_: rekey, Master Key rotation, new vault + import

## Locking

**Unlock**:
Opening the vault on one device with the local password, an unlock passkey or the Recovery Phrase, so its keys are held in memory.
_pt-BR_: desbloquear
_Avoid_: log in, sign in, open (as the security action)

**Lock**:
Closing the vault on one device: its keys and decrypted content leave memory and every operation in progress is cancelled.
_pt-BR_: bloquear
_Avoid_: log out, sign out, close

**Auto-lock**:
The lock that happens after a set time without user activity.
_pt-BR_: bloquear após inatividade
_Avoid_: timeout, session expiry

**Hidden-app lock**:
The lock that happens after the app has been out of view for a set time, independently of auto-lock.
_pt-BR_: bloqueio do app oculto
_Avoid_: background lock, blur lock

## Backup

**Recovery**:
What would be left of the vault if this device were lost: its backups, its other devices and the Recovery Phrase.
_pt-BR_: recuperação
_Avoid_: protection, safety score, vault health

**Backup**:
An encrypted `.bvault` file holding a full copy of the vault.
_pt-BR_: backup
_Avoid_: export (for the file), archive, snapshot

**Export**:
Making a backup on a device; the backup is the file, export is the action.
_pt-BR_: exportar; exportação
_Avoid_: save, download, dump

**Keyslot**:
One independent way to open a backup: the Recovery Phrase or an export password.
_Avoid_: key slot, unlock method

**Export password**:
An optional password that opens one specific backup.
_pt-BR_: senha de exportação
_Avoid_: backup password, file password

**Restore**:
Bringing a backup's records onto a device, as either a fresh restore or a backup merge; the only meaning of "restore" without a qualifier.
_pt-BR_: restaurar; restauração
_Avoid_: import, recover (as the action)

**Fresh restore**:
Restoring a backup onto a device that does not hold the vault, which installs the same vault there as an unregistered device.
_Avoid_: restore as a new vault, new vault from backup

**Backup merge**:
Restoring a backup into the vault a device already holds, merging its records by the same rules as sync.
_pt-BR_: mesclar um backup; mesclagem
_Avoid_: merge restore, import

**Import**:
Bringing items from another password manager's export file into the vault as new items; the only meaning of "import".
_Avoid_: migration, restore (for this action)

## Devices and sync

**Installation**:
One copy of BlindVault with its own storage, on one origin in one browser profile or installed-app container; one phone or computer can hold several.
_Avoid_: instance (for the copy), app, client

**Device**:
One installation as one vault sees it, with its own device identity for that vault; a Safari tab and the installed app on the same phone are two devices.
_pt-BR_: aparelho
_Avoid_: phone, computer (as an identity), browser

**Device identity**:
The key pair that identifies one device to the others; its private half never leaves that device.
_Avoid_: device key, device certificate, static key (in UI copy)

**Device record**:
The record that registers one device's identity and display name in the vault.
_pt-BR_: Registro de aparelho
_Avoid_: device entry, device profile

**Vault creator**:
The device that creates a vault, or re-founds one, and so registers itself without pairing.
_Avoid_: owner device, primary device, master device

**Registered device**:
A device whose identity is recorded in a Device record of the vault.
_pt-BR_: aparelho registrado
_Avoid_: paired device, trusted device, enrolled device

**Unregistered device**:
A device holding the vault whose identity has no Device record, typically one restored from a backup; it can sync with the vault's existing devices only after re-admission.
_pt-BR_: aparelho não registrado
_Avoid_: orphan device, unpaired device, restored device (as a status)

**App window**:
One running tab or window of BlindVault on an installation; only one at a time opens the vault.
_pt-BR_: janela
_Avoid_: instance, tab (as the general term)

**Session host**:
The app window of a browser-extension installation that holds the unlocked vault; the popup and the scripts in web pages reach the vault only through it, and closing it locks the vault.
_Avoid_: background page, offscreen document, vault tab

**Popup**:
The small window the extension's toolbar button opens; it searches, fills, copies and starts a new item, but never unlocks or holds the vault.
_pt-BR_: popup
_Avoid_: extension (for this window), side panel

**Provider window**:
The app window of the Android app that a passkey or password request from another app or a browser opens; it takes the vault over, unlocks, waits for the user's confirmation, answers that one request and locks.
_pt-BR_: janela do provedor
_Avoid_: credential activity, autofill screen

**Installation guard**:
The exclusive claim one app window holds on an installation while it creates, replaces or deletes a vault there.
_Avoid_: installation lock, global lock

**Erase**:
Removing the vault and the Local Config from one device, leaving it with no vault.
_pt-BR_: apagar
_Avoid_: wipe, reset, factory reset

**Retired device**:
A device whose Device record has been permanently marked retired from another device, so it is hidden and other devices refuse to sync with it; it is not revoked.
_pt-BR_: aparelho aposentado (aposentar)
_Avoid_: revoked device, removed device, deleted device

**Admission**:
The SAS-confirmed procedure by which a device joins the devices that sync a vault, through pairing or re-admission.
_Avoid_: pairing (as the umbrella term), enrollment

**Pairing**:
The admission flow in which a device holding the vault gives its Master Key to a device with no vault, or one whose vault the pairing replaces, and registers that device's identity.
_pt-BR_: pareamento (parear)
_Avoid_: enrollment, linking

**Joining device**:
The device with no vault, or one whose vault the pairing replaces, that receives the vault in pairing; the other side is the device holding the vault.
_pt-BR_: aparelho novo (in UI copy)
_Avoid_: guest, B (in UI copy)

**Replace by pairing**:
Pairing a device that already holds a vault, so the vault it receives replaces the one it held, whether the same vault or another.
_pt-BR_: substituir por pareamento
_Avoid_: re-pair, overwrite

**Re-admission**:
The admission flow between two devices that already hold the same vault, in which the identity either side lacks is registered after both prove they hold the same Master Key, so no Master Key is transferred.
_pt-BR_: reconexão (reconectar um aparelho restaurado)
_Avoid_: re-pairing, rejoin

**SAS**:
The short code shown on both screens that the user compares to confirm an admission.
_pt-BR_: o número
_Avoid_: verification code, PIN, pairing code

**Pairing payload**:
The connection data one device shows (by QR or copy/paste) so another can start pairing with it.
_pt-BR_: código de convite (shown by the device holding the vault), código de resposta (shown by the **Joining device**)
_Avoid_: pairing QR, pairing text

**Reconnection payload**:
The connection data two registered devices exchange to start a sync session.
_pt-BR_: código de sincronização
_Avoid_: sync QR, sync invitation

**Pairing secret**:
The random 32 bytes in the first pairing payload that, with the X-Wing secret, key the pairing handshake's `psk` (D337).
_Avoid_: pairing key, pairing password

**Sync PSK**:
The Master Key subkey that keys the `psk` of every sync and reconnection handshake, so only devices holding the vault can sync (D337).
_Avoid_: sync key, shared key

**Sync session**:
One authenticated connection over which two devices holding the same vault exchange records, live until either side closes it or locks the vault.
_pt-BR_: sincronização
_Avoid_: live session, connection

**Peer**:
The other device of a sync session, pairing or re-admission.
_pt-BR_: o outro aparelho
_Avoid_: remote, partner

**Automatic sync**:
Sync over a relay with every registered device that has the vault open at the same time.
_pt-BR_: sincronização automática
_Avoid_: mesh, background sync

**Relay**:
A server the user chooses that passes reconnection payloads between their devices, never vault data.
_pt-BR_: relay
_Avoid_: signaling server, mailbox server

**LAN-only mode**:
A network setting where devices sync only on the same local network, without contacting any STUN server.
_pt-BR_: somente na mesma rede
_Avoid_: local-network-only mode, offline mode

## Filling

**Fill**:
Writing values of a login, card or identity item into the matching fields of a web page or an Android app, only on the user's own gesture and never submitting the form. A login's values, its one-time code included, go only where it is a matching item; a card or an identity goes where the user chooses.
_pt-BR_: preencher
_Avoid_: autofill (for the action), auto-login, inject

**Save a login**:
Writing to the vault a user name and password the user typed on a website, as a new login or as the new password of a matching item, always confirmed by the user.
_pt-BR_: salvar um login
_Avoid_: capture, autosave, remember password

**Save offer**:
The question that asks the user to confirm saving a login typed on a website, holding the typed values only until it is answered or expires.
_pt-BR_: oferta para salvar
_Avoid_: save prompt, notification bar

**Automatic offer**:
A save offer the extension makes by itself when the user sends a sign-in form, only while the user keeps it turned on.
_pt-BR_: oferta automática
_Avoid_: autosave, auto-capture

**Refused site**:
A website the user told the extension not to make automatic offers on, kept on that device only.
_pt-BR_: site recusado
_Avoid_: blocklist, excluded domain, never-save list

**Matching item**:
A login item whose URL field has the page's exact origin, or the page's registrable domain when that field allows the whole domain.
_pt-BR_: item correspondente
_Avoid_: suggested item, domain match, URI match

**Privileged browser**:
An Android browser whose package and signing certificate are in the allowlist the app ships, the only caller whose claim of a website's origin the app believes.
_pt-BR_: navegador privilegiado
_Avoid_: trusted browser, system browser

## Vaults and Members

**Personal vault**:
A vault that belongs to one person, whose devices all hold its Master Key.
_Avoid_: private vault, my vault, individual vault

**Shared vault**:
A vault several Members can open, whose membership is controlled by its Admins.
_Avoid_: team vault, company vault, organization vault, group vault

**Member**:
A person admitted to a shared vault, represented by their devices.
_Avoid_: user, employee, account, participant

**Admin**:
A Member allowed to admit and remove Members of a shared vault.
_Avoid_: owner, manager, administrator (in UI copy)

**Vault nickname**:
A name the user gives a vault on one device so it can be told apart before unlocking; never synchronized.
_Avoid_: label, alias, vault name
