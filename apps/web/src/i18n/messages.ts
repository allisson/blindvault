// UI copy in `en` and `pt-BR` (D165). `pt-BR` has exactly the shape of `en`, checked by the type and
// by `messages.test.ts`. Template and role names are keyed by `templateId` and `templateId.role`,
// since one role name can mean different things in two templates (`identity.address`,
// `crypto-wallet.address`).

const en = {
  app: {
    name: 'BlindVault',
    locked: 'Locked',
    unlocked: 'Unlocked',
    lock: 'Lock',
    more: 'More',
    settings: 'Settings',
    back: 'Back',
    backTo: 'Back to {name}',
    retry: 'Try again',
    reload: 'Reload',
  },
  shell: {
    navigation: 'Navigation',
    lockNow: 'Lock now',
    menu: 'Menu',
    notices: 'Notices',
    noticesIntro: 'What needs attention on this device. A notice goes once its reason ends.',
    noticesCount: '{n} {n|notice|notices}',
    lastBackup: 'Last backup: {date}',
    noBackup: 'No backup yet',
    live: 'Live with {name}',
    summary: {
      safariTab: 'Open in a plain Safari tab.',
      notKept: 'Only this device holds the vault.',
      nearlyFull: 'Storage nearly full.',
      backup: 'A backup is due.',
      clock: 'Read-only: the clock went back.',
      retired: 'This device was retired.',
      checkPhrase: 'Check the Recovery Phrase.',
      refounded: 'The vault was re-founded.',
      leftoverPasskey: 'An old unlock passkey is left.',
      sitePasskeysOff: 'Sites are not offered your passkeys.',
    },
  },
  about: {
    open: 'About',
    title: 'About BlindVault',
    version: 'Version',
    hash: 'SHA-256 of the asset manifest',
    certificate: 'SHA-256 of the signing certificate',
    unavailable: 'Not available in this build.',
    informational:
      'The app shows these values about itself, and a modified app can show any value. They do not prove which code runs.',
    verify:
      'Verify a release outside the app: compare this hash with the one published in the release, then check the served files against its manifest with',
    verifyApk:
      'Verify a release outside the app: compare this hash with the one in the release’s Android section, then unzip the APK and, in its assets/web folder, check the files against the manifest with',
    verifyPackage:
      'Verify a release outside the app: compare this hash with the one published in the release, then unpack the store’s package, remove _metadata/ (Chrome) or META-INF/ (Firefox), and check its files against the manifest with',
    releases: 'Releases on GitHub',
    postQuantum:
      'Hybrid post-quantum cryptography (X25519 + ML-KEM-768) in every key exchange between devices and in the part of a backup the Recovery Phrase opens.',
    postQuantumLimits:
      'It does not cover the browser’s DTLS layer under that exchange, the offer that starts a sync (network details only, protected by X25519 and a key of the vault), a vault paired before v1.0.0-rc.12 until it is re-founded, the passkeys stored for sites (their algorithms are the sites’), the signatures of the stores and of the APK, or the backups of a Recovery Phrase created before this protection, until it is regenerated.',
  },
  keystore: {
    title: 'Biometric unlock',
    unlock: 'Unlock with biometrics',
    reauth: 'Use biometric unlock instead',
    cancelled: 'The biometric prompt was closed.',
    rejected: 'Biometric unlock did not open this vault. Use the password.',
    unavailable:
      'No strong biometric, such as a fingerprint, is enrolled on this phone, so biometric unlock does not work. Use the password.',
    invalidated:
      'The biometrics enrolled on this phone changed, so biometric unlock no longer opens the vault. Unlock with the password: biometric unlock is then removed, and you can set it up again in Settings.',
    removedInvalidated:
      'The biometrics enrolled on this phone changed, so biometric unlock was removed. Use the password, and set biometric unlock up again in Settings if you want it.',
    intro:
      'Biometric unlock opens the vault on this phone with a strong biometric, such as a fingerprint, instead of the local password. Every unlock asks for it, and enrolling a new biometric turns it off.',
    lostDevice:
      'With biometric unlock, whoever holds this phone needs only an enrolled biometric to open the vault, not the local password. Enroll only your own biometrics.',
    password: 'Local password',
    setUp: 'Set up biometric unlock',
    settingUp: 'Setting up biometric unlock…',
    on: 'Biometric unlock is set up on this phone.',
    strongBox: 'Its key is in StrongBox, the phone’s separate security chip.',
    tee: 'Its key is in the phone’s trusted execution environment (TEE): this phone has no StrongBox.',
    done: 'Biometric unlock set up.',
    remove: 'Remove biometric unlock',
    removed: 'Biometric unlock removed.',
    setupCancelled: 'The biometric prompt was closed, or the vault locked. Nothing was set up.',
    noBiometric:
      'Biometric unlock needs a strong biometric, such as a fingerprint, enrolled on this phone. Enroll one in Android’s settings, then come back.',
    ready: 'Set up biometric unlock to open the vault without typing the local password.',
    readyAction: 'Set up biometric unlock',
  },
  versionLock: {
    title: 'The extension changed',
    intro:
      'This is not the version you last confirmed. No vault opens until you confirm the one that runs now.',
    previous: 'Last confirmed',
    running: 'Running now',
    unknown: 'Unknown: nothing is recorded on this installation.',
    verify:
      'Compare this hash with the one published in the release. A changed version can skip this screen, so it shows what changed and protects nothing.',
    release: 'This version’s release on GitHub',
    confirm: 'Confirm this version',
  },
  popup: {
    locked: 'BlindVault is locked',
    lockedIntro:
      'The vault opens in a pinned tab of the browser. While that tab is open and unlocked, this window fills and copies.',
    lockedClose: 'Closing the vault’s tab locks it too.',
    open: 'Open BlindVault',
    search: 'Search logins, cards and identities',
    none: 'Nothing found.',
    copyUsername: 'Copy user name',
    copyPassword: 'Copy password',
    copyCode: 'Copy code',
    copyNumber: 'Copy card number',
    copyCardholder: 'Copy cardholder',
    copyExpiry: 'Copy expiry',
    copyCvv: 'Copy security code',
    copyFirstName: 'Copy first name',
    copyLastName: 'Copy last name',
    copyEmail: 'Copy email',
    copyPhone: 'Copy phone',
    copyBirthDate: 'Copy date of birth',
    copyAddress: 'Copy address',
    copied:
      'Copied. BlindVault tries to clear the clipboard in {seconds} s; clearing is not guaranteed.',
    failed: 'BlindVault did not answer. Open it and try again.',
    onPage: 'On this page',
    favorites: 'Favorites',
    others: 'Other logins',
    all: 'All logins',
    allHint: 'copy only',
    fill: 'Fill',
    shortcut: 'fills the page without this window when exactly one login matches it',
    noPage: 'This page cannot be filled: only https pages, and http on localhost, can.',
    noMatch: 'No login matches this page.',
    noTarget: 'This page has no field this login can fill.',
    cards: 'Cards',
    ending: 'Ending in {digits}',
    cardTitle: 'Fill this card on {site}?',
    cardIntro: 'The page gets the card’s data. Check that this is the site you mean.',
    cancel: 'Cancel',
    noCardTarget: 'This page has no field this card can fill.',
    identities: 'Identities',
    noIdentityTarget: 'This page has no field this identity can fill.',
    left: 'Not filled: {fields}. The page’s field does not take the value.',
    moved: 'The page changed before the fill. Try again.',
    saveLogin: 'Save this login',
    saveTitle: 'Save the login of {site}?',
    saveUpdates: 'Only the password changes. The previous one stays in the item’s history.',
    notNow: 'Not now',
    never: 'Do not offer on this site',
    refusedFull: 'The list of sites with no offer is full. Remove one in Settings → Save logins.',
    saved: 'Login saved.',
    updated: 'Password updated.',
    noLogin: 'This page has no typed password to save.',
    unclear: 'This page has several passwords, and it is not clear which one is the new one.',
    alreadySaved: 'This login is already in the vault.',
    saveFailed: 'The login was not saved. Try again.',
  },
  confirm: {
    getTitle: 'Sign in with a passkey',
    createTitle: 'Save a passkey',
    site: 'Site',
    frame: 'Inside a page of {origin}',
    rpId: 'Passkey for',
    user: 'Account',
    choose: 'Choose the passkey',
    none: 'BlindVault holds no passkey for {rpId}.',
    saveIn: 'Save in',
    newItem: 'A new login',
    replaces:
      'BlindVault already holds a passkey of this account. Confirm replaces it, in every item that holds it.',
    confirm: 'Confirm',
    browser: 'Use another authenticator',
    cancel: 'Cancel',
    lockedTitle: 'BlindVault is locked',
    locked: 'Unlock it to use a passkey. This window then comes back with the request.',
    unlock: 'Open and unlock',
    ended: 'This request has ended.',
    close: 'Close',
    failed: 'BlindVault did not answer. Try again.',
    notSavedTitle: 'Nothing to save',
    saveReadOnly: 'The vault is read-only for now, so the login cannot be saved.',
    noVault:
      'BlindVault on this phone holds no vault it can open. Create, restore or pair one in the app first.',
    app: 'App',
    binding: 'Checking that {domain} links this app…',
    bound: '{domain} links this app.',
    unbound: '{app} is not linked to {domain}, so BlindVault hands it nothing.',
    unboundNone: 'The domain’s assetlinks.json does not name this app.',
    unboundRedirect:
      'The domain’s assetlinks.json is a redirect, which BlindVault does not follow.',
    unboundNetwork: 'BlindVault could not read the domain’s assetlinks.json.',
    passwordTitle: 'Sign in with a password',
    search: 'Search logins',
    noLogins: 'No login with a user name and a password matches.',
    fillTitle: 'Fill a login',
    noFill: 'No login that can fill this form matches.',
    cardsTitle: 'Fill a card',
    noCards: 'No card in the vault can fill this form.',
    cardIntroApp: 'The app gets the card’s data. Check that this is the app you mean.',
    staysEmpty: 'Stays empty: {fields}. The field does not take the value.',
    otherCard: 'Choose another card',
    identitiesTitle: 'Fill an identity',
    noIdentities: 'No identity in the vault can fill this form.',
    passwordUnbound:
      '{app} is not linked to this login’s addresses ({domains}). Pick another login, or cancel.',
    passwordNoDomain:
      'This login has no https address an app can be linked to. Pick another login.',
  },
  update: {
    title: 'Update available',
    later: 'Not now',
    available: 'An update is available: version {current} → {next}.',
    hash: 'SHA-256 of its asset manifest:',
    verify: 'Compare this hash with the one published in the release before you update.',
    note: 'Updating locks the vault and reloads the app.',
    apply: 'Update and lock',
  },
  changedWorker: {
    title: 'Changed service worker',
    found:
      'The host served a changed service worker, which can replace this app. The vault was locked.',
    notes:
      'A release that changes the service worker must say so and why in its release notes. Do not unlock the vault until you have verified the release outside the app: compare the served files with its published asset manifest, or rebuild it from source.',
    continue: 'I verified, continue',
  },
  origin: {
    shared:
      'This copy of BlindVault runs under a sub-path of a github.io address, which other sites share: they can read and delete its storage. Do not keep anything here; use a copy served from its own address.',
  },
  storage: {
    details: 'Details',
    less: 'Less',
    title: 'This device',
    kept: 'The browser keeps this vault’s storage, even when space runs low.',
    notKept:
      'The browser may delete this vault’s storage when space runs low. Browser storage is never permanent: keep a recent backup.',
    unknown: 'This browser does not say whether it keeps this vault’s storage.',
    usage: 'Storage used by BlindVault on this device: {used} of {quota} available ({percent}).',
    usageUnknown: 'This browser does not report how much storage BlindVault uses.',
    usageTitle: 'Storage used by BlindVault',
    usageValue: '{used} of {quota} available ({percent})',
    lastBackup: 'Last backup',
    lastSync: 'Last sync',
    lastSyncWith: '{date}, with {name}',
    ask: 'Ask the browser to keep the storage',
    refused:
      'The browser did not agree to keep the storage. Browsers decide this by their own rules, such as an installed app or a site used often.',
    safariTab:
      'Safari may delete this vault after seven days of Safari use without opening BlindVault. Install the app (Share → Add to Home Screen on iPhone and iPad, File → Add to Dock on a Mac) and move the vault to it: installing does not take this vault along, so pair the installed app with this tab, or restore a backup in it.',
    safariTabNoVault:
      'Safari may delete what you create in this tab after seven days of Safari use without opening BlindVault. Install the app (Share → Add to Home Screen on iPhone and iPad, File → Add to Dock on a Mac) and start there: the installed app does not share this tab’s storage.',
    notKeptOnly:
      'The browser may delete this vault’s storage, and this is the only device of the vault: if it does, only a backup and the Recovery Phrase bring the vault back. Make a backup, and pair another device.',
    nearlyFull:
      'Storage on this device is nearly full: BlindVault uses {percent} of what the browser allows. Free some space, or the browser may refuse to save changes.',
    androidKept:
      'The vault lives in the app’s data: it goes only if the app is uninstalled or its data is cleared. Keep a recent backup.',
    androidNotKeptOnly:
      'This is the only device of the vault: if the app is uninstalled or its data is cleared, only a backup and the Recovery Phrase bring the vault back. Make a backup, and pair another device.',
    androidNearlyFull:
      'Storage on this device is nearly full: BlindVault uses {percent} of what the app may use. Free some space, or the app may fail to save changes.',
  },
  framed: {
    title: 'Open in its own tab',
    body: 'BlindVault does not open inside another page, which could hide or imitate parts of it.',
    open: 'Open BlindVault in its own tab',
  },
  start: {
    starting: 'Opening…',
    incomplete: 'Part of the app failed to load, so the vault stays closed. Reload to try again.',
    busy: 'BlindVault is busy in another window. Finish there, then try again.',
    elsewhere: 'BlindVault is open in another window.',
    takeOver: 'Use here',
    takeOverNote: 'This locks the vault in the other window.',
    updateRequired:
      'This vault was written by a newer version of BlindVault. Update the app to open it.',
    corrupt: 'The Local Config of this vault cannot be read.',
    unsupported: 'This browser lacks IndexedDB or Web Locks, which BlindVault needs.',
    chooseIntro:
      'BlindVault has no account and no server: your vault lives only on your devices and in your backups.',
    noReset:
      'Nobody, BlindVault included, can reset your local password or recover your vault for you.',
    recoveryOnly: 'Your Recovery Phrase and a backup are the only way to get the vault back.',
    extensionHeadline: 'This extension is one more device of your vault',
    extensionIntro:
      'It keeps its own copy, apart from the BlindVault app, even in the same browser.',
    extension: 'Extension',
    extensionApp: 'App',
    extensionPairs: 'pair',
    extensionSync: 'Items created on your other devices show here only after a sync.',
    extensionVersionLock:
      'Each update shows the version and the hash of the files, and no vault opens until you confirm.',
    extensionPair: 'Use the vault of another device',
    extensionPairNote:
      'If you already use BlindVault. On the same computer, the codes go by copy and paste.',
    extensionTab:
      'This tab will hold the open vault. It stays pinned in the browser, and closing it locks the vault.',
    extensionBuild: 'v{version}, hash {hash}…',
    androidDevice:
      'This app is a separate device of your vault, with its own copy, apart from BlindVault in your browser.',
    androidPair: 'Pair it with the BlindVault app in your browser or another device of your vault.',
    androidSync: 'It sees items added on your other devices only after a sync.',
    create: 'Create a new vault',
    pair: 'Pair with an existing device',
    restore: 'Restore from a backup',
    headline: 'Your password vault stays on your devices. Only there.',
    chooseTitle: 'How do you want to start?',
    createNote: 'First time using BlindVault.',
    pairNote: 'The device that holds the vault gives this one a copy. This is pairing.',
    restoreNote: 'Open a .bvault file with the Recovery Phrase or the export password.',
    computer: 'Computer',
    phone: 'Phone',
    backup: 'Backup',
    installTitle: 'Install BlindVault first',
    installWhy:
      'In Safari, the installed app does not share this tab’s storage: a vault created here stays in this tab, and Safari may delete it after seven days of Safari use without opening BlindVault.',
    installHow:
      'Share → Add to Home Screen on iPhone and iPad, File → Add to Dock on a Mac. Then open BlindVault from there.',
    continueTab: 'Continue in this tab',
  },
  wizard: {
    step: 'Step {n} of {total}: {name}',
    other: 'On the other device',
    cancel: 'Cancel',
    advanced: 'Connection options',
    whatToDo: 'What to do',
    codes:
      'One device shows a code and the other scans or pastes it; the answer comes back the same way.',
    sas: 'The same six digits show there: answer on both devices.',
    chooseFile: 'Choose a file',
    change: 'Change',
    drop: 'or drop it here · {types}',
    continue: 'Continue',
    close: 'Close',
    roleQuestion: 'What does this device do?',
    roleRead: 'Read the other’s code',
    roleReadHint: 'Use this device’s camera on the other’s screen, or paste its text.',
    roleShow: 'Show my code',
    roleShowHint: 'The other device reads this screen.',
    roleDiffer: 'Choose a different option on each device. Either one works.',
    yourCode: 'Your code',
    yourAnswer: 'Your answer',
  },
  pairing: {
    title: 'Pair a device',
    intro:
      'The other device gets this whole vault. On it, open BlindVault and choose “Pair with an existing device”.',
    start: 'Pair a device',
    prepareTitle: 'Pair a new device',
    auth: 'The new device gets a full copy of this vault, with the Master Key, for good. So confirm it is you.',
    password: 'Local password',
    begin: 'Continue',
    passkey: 'Use the unlock passkey',
    wrong: 'That password does not unlock this vault.',
    passkeyCancelled: 'The unlock passkey prompt was closed. Nothing was started.',
    passkeyFailed: 'The unlock passkey did not open this vault. Use the password.',
    unavailable: 'This browser cannot pair: it offers no WebRTC.',
    readOnly:
      'The device clock went back, so the vault is read-only: pairing comes back once writing does.',
    retired: 'This device was retired: it cannot pair another device.',
    corrupt:
      'This device holds a record it cannot read: pairing would hand it on. Re-found the vault or restore a backup.',
    sameNetwork: 'Same network only (no STUN server)',
    sameNetworkHint:
      'Both devices must then be on the same network. Otherwise a STUN server ({hosts}) sees this device’s public address.',
    preparing: 'Preparing the connection…',
    offerIntro:
      'Scan this code with the other device in its pairing screen, or copy the text to it. Then scan or paste its answer below.',
    offerLabel: 'This device’s pairing text',
    qrLabel: 'This device’s code, for the other device to scan',
    codesTitle: 'Exchange the codes',
    inviteBadge: '1. Invite code',
    answerBadge: '2. Response code',
    inviteHint: 'Point the new device’s camera at this code.',
    answerHint: 'Then the new device shows a response. Read it here.',
    waitingAnswer: 'Waiting for the response code…',
    inviteChannel:
      'Whoever sees the invite code learns only this device’s network addresses. The number in step 3 protects the pairing.',
    copy: 'Copy as text',
    copied: 'Copied',
    showText: 'See the text',
    paste: 'Paste',
    cameraOff: 'Camera off',
    channel:
      'Whoever sees this code, or whatever carries this text, a message or an email, sees this device’s network addresses. Nothing else: the numbers compared next protect the pairing.',
    scan: 'Read with the camera',
    scanStop: 'Stop the camera',
    scanning: 'Point the camera at the code the other device shows.',
    noCamera: 'This device has no camera: paste the text.',
    cameraDenied: 'The camera was denied: allow it in the browser settings, or paste the text.',
    cameraFailed: 'The camera did not start: paste the text.',
    readerFailed: 'The code reader did not load: paste the text.',
    leaving:
      'Leaving BlindVault to copy or paste counts as hiding it: if it stays hidden for {seconds} seconds, the pairing ends.',
    leavingImmediate:
      'This vault locks as soon as BlindVault is hidden, which ends the pairing: copy and paste without leaving the app, or change the hidden-app lock in Settings → Locking.',
    answerPaste: 'The other device’s answer',
    connect: 'Connect',
    connecting: 'Connecting…',
    sasTitle: 'Are the numbers the same?',
    sasQuestion: 'Both devices show a number now: compare them digit by digit.',
    sasNote:
      'Nothing is sent until you confirm on both devices. If they differ, someone may have changed the codes on the way: cancel and pair again, carrying the codes some other way.',
    match: 'Yes, it is the same',
    differ: 'No, it differs',
    waiting: 'Waiting for the other device…',
    sending: 'Sending the vault…',
    done: '{name} holds the vault now',
    doneIntro:
      'This vault is on {n} devices. To exchange changes later, open Devices and use Sync beside it.',
    finish: 'Finish',
    readmit:
      'The other devices of this vault do not know this device or {name} yet: re-admit this device with one of them, so they can sync with both.',
    close: 'Close',
    again: 'Start again',
    steps: {
      auth: 'Prepare',
      codes: 'Exchange the codes',
      sas: 'Compare the number',
      done: 'Done',
    },
    otherFirst: 'Meanwhile, on the new device',
    otherNext: 'On the new device',
    other: {
      auth: [
        'Open BlindVault.',
        'Choose “Pair with an existing device”.',
        'Create its local password.',
      ],
      codes: [
        'It reads the invite code.',
        'It shows the response code.',
        'You read the response here.',
      ],
      sas: ['The same number shows there.', 'Answer on both devices.'],
    },
    errors: {
      title: 'The pairing stopped',
      sasTitle: 'The pairing stopped and nothing was sent',
      sasWhy:
        'The numbers were different on the two devices. Someone may have changed the codes on the way.',
      sasDo:
        'Start again and carry the codes some other way. The safest is to read the QR code straight off the other device’s screen.',
      timeTitle: 'The pairing expired',
      timeDo:
        'To copy and paste the codes, come back to the app soon. If the vault locks as soon as the app leaves the screen, change that in Settings, Locking.',
      openLocking: 'Open Locking',
      vaultTitle: 'That device already holds a vault',
      vaultWhy:
        'The code came from a device that already holds a vault. Pairing is only for devices with no vault.',
      vaultDo:
        'If it is the same vault, cancel and choose Re-admit on both devices. If it is another vault and you want to replace it with this one, lock it there and choose to replace it by pairing.',
      goReadmit: 'Go to Re-admit',
    },
    pasteInvalid: 'This is not a BlindVault pairing text. Copy it again, whole.',
    pasteVersion: 'This text comes from another version of BlindVault: update both devices.',
    pasteWrongSession:
      'This answer belongs to another pairing: paste the answer to the text above.',
    pasteOutdated:
      'The other device runs a BlindVault that cannot hold this vault: update the app there, then pair again.',
    pastePeerHoldsVault:
      'That device already holds a vault: to re-admit it, cancel here and choose “Re-admit a device” on both devices.',
    pastePeerNoVault:
      'This text comes from a device with no vault: start the pairing on the device that holds the vault.',
    failed: {
      cancelled: 'The pairing was cancelled on this device.',
      cancelledRemote: 'The pairing was cancelled on the other device.',
      sasMismatch:
        'The numbers differ, so the pairing stopped and nothing was sent. Someone may have changed the texts on the way: pair again, and carry them some other way.',
      locked: 'A vault locked, or BlindVault stayed hidden too long, so the pairing stopped.',
      expired: 'The pairing took too long and expired.',
      retiredPeer:
        'The device holding the vault was retired, so no device can join through it: pair with another device of the vault.',
      differentVaults: 'The two devices hold different vaults.',
      unsupportedFormat:
        'The vault holds records this BlindVault cannot read: update the app on the other device, then pair again.',
      verificationFailed:
        'A record failed verification, so the pairing stopped and the other device kept nothing.',
      version: 'The devices run versions of BlindVault that cannot pair: update both.',
      protocolError: 'The other device sent something unexpected, so the pairing stopped.',
      closed: 'The connection closed, so the pairing stopped.',
    },
  },
  stun: {
    open: 'STUN servers',
    title: 'STUN servers',
    intro:
      'Unless the same network only is chosen, this device asks these STUN servers for its public address. Each one sees that address, and nothing of the vault.',
    footnote: 'The defaults are Google and Cloudflare. At most 8 STUN servers. TURN is not used.',
    label: 'STUN servers, one per line, like stun:stun.example.org:3478',
    save: 'Save',
    cancel: 'Cancel',
    reset: 'Restore the defaults',
    unreadable:
      'The STUN list stored on this device cannot be read, so no STUN server is used and both devices must be on the same network: fix the list or restore the defaults.',
    notSaved: 'This browser did not save the list.',
    problems: {
      scheme: '“{url}” is not a STUN server: write stun:host or stun:host:port. TURN is not used.',
      query: '“{url}”: nothing after “?” is accepted.',
      host: '“{url}” has no valid host name or address. Write an IPv6 address in brackets.',
      port: '“{url}” has a port outside 1 to 65535.',
      tooLong: '“{url}” is longer than 255 characters.',
      empty: 'Enter at least one STUN server, or choose the same network only.',
      tooMany: 'At most 8 STUN servers.',
    },
  },
  relay: {
    title: 'Automatic sync',
    intro:
      'With automatic sync on, this device syncs with every other device of the vault open at the same time, through these relays, with no code exchanged. Each relay sees this device’s address and a fixed topic of the vault, and nothing of the vault.',
    switch: 'Automatic sync on this device',
    nostr: 'Nostr relays, one per line, like wss://relay.example.org/',
    mqtt: 'MQTT brokers, one per line, like wss://broker.example.org/mqtt',
    footnote:
      'Off by default. BlindVault runs no relay: use public ones or your own. At most 8 relays. Each device keeps its own.',
    save: 'Save',
    cancel: 'Cancel',
    notSaved: 'The relays were not saved.',
    test: 'Test relays',
    testing: 'Testing…',
    testNote:
      'Test relays connects to each address now, on a random topic, and sends random bytes: nothing of the vault. Saving does not need a test.',
    results: {
      testing: 'Testing…',
      works: 'Works: it took the subscription and sent the test back.',
      unreachable: 'Did not connect.',
      noSubscription: 'Connected, but did not take the subscription.',
      refused: 'Refused the test. The relay says: “{reason}”',
      refusedSilent: 'Refused the test.',
      noEcho: 'Took the subscription, but did not send the test back within 10 seconds.',
    },
    problems: {
      tooLong: '“{url}” is longer than 256 characters.',
      fragment: '“{url}”: nothing after “#” is accepted.',
      notUrl: '“{url}” is not a URL: write wss://host/ or wss://host/path.',
      scheme: '“{url}” is not a relay: write a wss:// address.',
      credentials: '“{url}”: a user name or password is not accepted.',
      form: '“{url}” is not a valid address.',
      duplicate: '“{url}” is in both lists: a relay is Nostr or MQTT.',
      empty: 'Enter at least one relay, or turn automatic sync off.',
      tooMany: 'At most 8 relays.',
    },
  },
  join: {
    title: 'Receive a vault from another device',
    intro: 'First, create the local password that will open the vault on this device.',
    submit: 'Continue',
    scanIntro: 'Point this device’s camera at the code the other device shows, or paste its text.',
    offerPaste: 'Invite text, copied from the other device',
    next: 'Show my response',
    inviteRead: '1. Invite code read',
    answerIntro: 'Show this screen to the other device, which reads the code with its camera.',
    answerLabel: 'This device’s response',
    waitingConnection: 'Waiting for the other device to read…',
    invitePasted: '1. Invite code pasted',
    answerPasteIntro: 'Paste this text in the app, in the response field.',
    waitingApp: 'Waiting for the app to connect…',
    receiving: 'Receiving the vault…',
    steps: {
      prepare: 'Prepare',
      codes: 'Exchange the codes',
      sas: 'Compare the number',
      done: 'Done',
    },
    other: {
      prepare: 'On the device that holds the vault: Devices, then Pair a device.',
      codes: 'It shows the invite code: read it here, then it reads your response.',
    },
  },
  readmission: {
    title: 'Re-admit a device',
    intro:
      'Two devices of this vault get to know each other and merge everything they hold, both ways: a device restored from a backup becomes registered, and two devices that never synced meet. No key leaves either device.',
    start: 'Re-admit a device',
    how: 'On the other device, open Devices → “Re-admit a device” too. One device shows its text first; the other pastes it.',
    steps: {
      role: 'Choose a role',
      codes: 'Exchange the codes',
      sas: 'Compare the number',
      done: 'Done',
    },
    otherDone: 'It shows the re-admission done.',
    readOnly:
      'The device clock went back, so the vault is read-only: re-admission comes back once writing does.',
    retired: 'This device was retired: it cannot be re-admitted. Replace it by pairing to sync.',
    corrupt:
      'This device holds a record it cannot read: re-admission would hand it on. Re-found the vault or restore a backup.',
    offerIntro:
      'Show this screen to the other device, which reads the code in its re-admission screen, or copy the text to it.',
    answerPaste: 'The other device’s answer',
    answerHint: 'Read the answer the other device shows, or paste its text.',
    theirCode: 'The other device’s code',
    codeRead: 'The other device’s code read',
    waitingAnswer: 'Waiting for the other device’s answer…',
    scanIntro: 'Scan the code the other device shows, or paste its re-admission text here.',
    offerPaste: 'The other device’s re-admission text',
    answerIntro:
      'Show this code to the other device, which scans it below its own, or copy this answer back to it.',
    merging: 'Merging the records of the two devices…',
    done: 'Re-admitted with {name}',
    doneIntro: 'Both devices know each other and hold the same records.',
    notCommitted:
      'This device merged, but the other may not have finished: check it there. Re-admitting again is safe.',
    rejected:
      'Records from the other device rejected and not merged ({n}): {records}. The rest merged.',
    rejectedNoKey: 'a record that does not decode',
    rejectedReasons: {
      'verification-failed': 'does not verify',
      'future-clock': 'dated ahead of this device’s clock',
      'immutable-record': 'a changed copy of a record that never changes',
      'unsupported-format': 'from a newer version of BlindVault: update this device',
    },
    pastePeerNoVault:
      'This text comes from a device with no vault: pair it instead, with “Pair a device”.',
    failed: {
      cancelled: 'The re-admission was cancelled on this device.',
      cancelledRemote: 'The re-admission was cancelled on the other device.',
      sasMismatch:
        'The numbers differ, so the re-admission stopped and nothing was sent. Someone may have changed the texts on the way: start again, and carry them some other way.',
      locked: 'A vault locked, or BlindVault stayed hidden too long, so the re-admission stopped.',
      expired: 'The re-admission took too long and expired.',
      retiredPeer:
        'One of the two devices was retired, so the re-admission stopped: re-admit with another device of the vault.',
      differentVaults:
        'The two devices hold different vaults, and nothing was written. To make one of them hold this vault, lock it and choose “Replace by pairing with another device…” on its unlock screen.',
      unsupportedFormat:
        'The other device holds records this BlindVault cannot read: update the app on this device, then re-admit again.',
      unsupportedFormatRemote:
        'This device holds records the other device’s BlindVault cannot read: update the app there, then re-admit again.',
      verificationFailed:
        'A stored record failed verification, so the re-admission stopped before the merge.',
      version: 'The devices run versions of BlindVault that cannot re-admit: update both.',
      protocolError: 'The other device sent something unexpected, so the re-admission stopped.',
      closed: 'The connection closed, so the re-admission stopped.',
    },
  },
  sync: {
    start: 'Sync',
    title: 'Sync with {name}',
    notifyTitle: 'Tell {name} it is retired',
    notifyHow:
      'On {name}, open Devices and choose “Sync” next to this device. This device sends {name} only its Device record, marked retired, and the sync ends: {name} then shows that it was retired and stops syncing.',
    how: 'On {name}, open Devices and choose “Sync” next to this device too. One device shows its code first; the other scans or pastes it.',
    liveNote: 'Once the codes are exchanged, the sync stays live while BlindVault is open on both.',
    steps: {
      role: 'Choose a role',
      codes: 'Exchange the codes',
      sync: 'Sync',
    },
    other: {
      sync: '{name} exchanges its records with this device and shows the sync done.',
    },
    unavailable: 'This browser cannot sync: it offers no WebRTC.',
    refused: {
      unregistered:
        'This device has no Device record of its own yet: re-admit it with another device of this vault first.',
      retired: 'This device was retired: it cannot sync. Replace it by pairing.',
      'unknown-peer':
        'This device does not know {name}: sync first with the device that paired it.',
      'retired-peer': '{name} was retired: it cannot sync.',
      'not-retired': '{name} is not retired.',
    },
    offerIntro:
      'Show this screen to {name}, which reads the code in its sync screen, or copy the text to it.',
    offerLabel: 'This device’s sync text',
    answerPaste: 'The answer of {name}',
    answerHint: 'Read the answer {name} shows, or paste its text.',
    theirCode: 'The code of {name}',
    codeRead: 'The code of {name} read',
    waitingAnswer: 'Waiting for the answer of {name}…',
    connect: 'Connect',
    scanIntro: 'Scan the code {name} shows, or paste its sync text here.',
    offerPaste: 'The sync text of {name}',
    next: 'Show my answer',
    answerIntro:
      'Show this code to {name}, which scans it below its own, or copy this answer back to it.',
    answerLabel: 'This device’s answer',
    channel:
      'This code is encrypted for {name}: whoever sees it, or whatever carries the text, learns only that a code was sent.',
    waiting: 'Waiting for the connection…',
    preparing: 'Preparing the connection…',
    connecting: 'Connecting…',
    connected: 'Connected to {name}, its identity verified. Exchanging records…',
    synced: 'Synced with {name}',
    syncedIntro:
      'Each device now holds what the other had. While this sync stays open, a change made on either device reaches the other at once, anywhere in the vault.',
    liveBadge: 'Live',
    liveVerified: 'Connected, identity verified.',
    live: 'Live sync with {name}: changes made here reach it at once.',
    liveNotices: 'The sync brought notices: open Devices to read them.',
    close: 'Close',
    keepLive: 'Close and keep it live',
    endLive: 'End the sync',
    again: 'Start again',
    leaving:
      'Leaving BlindVault to copy or paste counts as hiding it: if it stays hidden for {seconds} seconds, the sync ends.',
    leavingImmediate:
      'This vault locks as soon as BlindVault is hidden, which ends the sync: copy and paste without leaving the app, or change the hidden-app lock in Settings → Locking.',
    paste: {
      malformed: 'This is not a whole BlindVault sync text. Copy it again, whole.',
      version: 'This text comes from another version of BlindVault: update both devices.',
      'not-from-peer':
        'This code is not from {name} for this device: check that each device chose the other.',
    },
    failed: {
      expired: 'The sync took too long and expired.',
      closed: 'The connection closed, so the sync stopped.',
      error: 'The connection could not be set up, so the sync stopped.',
      unverified:
        'This device could not verify {name}, so the sync stopped. Make a new code on both devices.',
      ended: '{name} ended the sync.',
      locked: '{name} locked its vault, so the sync stopped.',
      version:
        '{name} runs another version of BlindVault, so the sync stopped: update both devices.',
      'protocol-error':
        '{name} sent something this device does not expect, so the sync stopped. Update both devices and try again.',
      'retired-peer':
        '{name} is retired: this device told it so and sent it nothing else, and the sync ended.',
      retired:
        'This device was retired on another device, and {name} passed that on, so the sync ended. This device can no longer sync.',
      'verification-failed':
        'The record of {name} on this device failed verification, so nothing was sent and the sync stopped.',
      'send-failed':
        'A record on this device, {record}, failed verification, so the sync stopped before sending it. Nothing was merged.',
      'peer-verification-failed':
        'A record on {name} failed verification, so the sync stopped: {name} names it. Nothing was merged.',
    },
  },
  crash: {
    title: 'Something went wrong',
    text: 'BlindVault hit an unexpected error and locked the vault. Nothing saved was lost: it stays on this device.',
  },
  ready: {
    title: 'Vault ready',
    intro: 'Your vault is on this device. Before you start:',
    passkey: 'Set up an unlock passkey to open the vault without typing the local password.',
    passkeyAction: 'Set up an unlock passkey',
    phrase: 'Recovery Phrase written down: keep the paper somewhere safe.',
    importAction: 'Import from another password manager',
    checkPhrase:
      'This vault was restored with an export password: check that your Recovery Phrase still opens it.',
    checkPhraseAction: 'Check Recovery Phrase',
    readmitAction: 'See the devices',
    pair: 'Pair another device, so the vault has a second copy you can sync with.',
    pairAction: 'Pair a device',
    backup:
      'Make a backup and keep it off this device: with the Recovery Phrase, it brings the vault back if this device is lost.',
    backupAction: 'Make a backup',
    done: 'Done',
    open: 'Open the vault',
    receivedTitle: 'Vault received',
    receivedIntro: 'It opens with the local password you created on this device.',
    passkeyCardTitle: 'Unlock without typing the password',
    passkeyCard: 'Set up an unlock passkey, with the device’s biometrics or PIN.',
    passkeySetUp: 'Set up the passkey',
  },
  restore: {
    steps: {
      file: 'Choose the backup',
      secret: 'Open the backup',
      password: 'Create the local password',
    },
    title: 'Restore from a backup',
    intro:
      'Choose a .bvault file. It opens with its Recovery Phrase, or with its export password if it has one.',
    file: 'Backup file',
    notBackup: 'This file is not a BlindVault backup.',
    newerVersion:
      'This backup was made by a newer version of BlindVault. Update the app to restore it.',
    malformed: 'This backup is damaged: its header cannot be read.',
    header:
      'Its Recovery Phrase, {id}, was created on {date}. Not verified until the backup opens.',
    method: 'Open with',
    byPhrase: 'Recovery Phrase',
    byPassword: 'Export password',
    phrase: 'Your 24 words',
    password: 'Export password',
    open: 'Open the backup',
    opening: 'Opening the backup…',
    wrongPhrase: 'The backup did not open with this Recovery Phrase.',
    wrongPassword: 'The backup did not open with this export password.',
    noPasswordKeyslot: 'This backup has no export password: use its Recovery Phrase.',
    kdfFailed:
      'This device could not derive the export password’s key, perhaps for lack of memory. Use the Recovery Phrase.',
    openFailed: 'The backup could not be opened because of an unexpected error. Try again.',
    corrupt: 'This backup is damaged or incomplete. It cannot be restored.',
    corruptRecord:
      'This backup holds a record that does not verify: {type} {id}. It cannot be restored.',
    corruptUnnamed: 'This backup holds a record that cannot be read. It cannot be restored.',
    inconsistent: 'This backup does not match its own Recovery Phrase. It cannot be restored.',
    opened: 'Backup made on {date}, verified.',
    passwordIntro:
      'Choose the local password for this device. It is neither the export password nor stored in the backup.',
    local: 'Local password',
    confirm: 'Repeat the password',
    submit: 'Restore',
    restoring: 'Restoring the vault…',
    locked: 'The restore stopped before anything was saved. Open the file again.',
    checkPhrase:
      'This vault was restored with an export password. In Settings, check that your Recovery Phrase still opens it.',
    dismiss: 'Dismiss',
    readmit:
      'This device was restored from a backup and is not registered: until another device of the vault re-admits it, it exchanges data with them only through backups. The Devices screen lists them.',
    openSettings: 'Open Settings',
    blobsStopped:
      'The backup file changed or could not be read while its attachments were copied. The records are saved; the attachments not copied wait for a sync with a device that holds them.',
    blobsMissing:
      'The backup lacks the attachments of: {titles}. They wait for a sync with a device that holds them.',
  },
  reset: {
    steps: { phrase: 'Type the Recovery Phrase', password: 'Choose the new password' },
    forgot: 'Forgot the password?',
    forgotNote: 'Set another one with the Recovery Phrase.',
    count: '{n} of 24 words',
    title: 'Reset the local password',
    intro:
      'Your Recovery Phrase sets a new local password on this device, keeping everything the vault holds here.',
    hint: 'Use the phrase this device knows: if it was regenerated on another device and this one has not synced since, it is the old one.',
    next: 'Next',
    passwordIntro: 'Now choose the new local password for this device.',
    submit: 'Reset the password',
    working: 'Resetting the password…',
    wrongPhrase: 'This phrase does not open this vault’s Recovery Envelope.',
    masterKey:
      'This phrase opens the Recovery Envelope held here, but not this vault: the storage is damaged, or someone holding the Master Key changed it. Replace the vault with a backup.',
    noEnvelope: 'This vault has no Recovery Envelope to open. Replace it with a backup.',
    locked: 'The reset stopped before anything was saved. Try again.',
  },
  replace: {
    choose: 'Replace with a backup…',
    chooseNote: 'The vault on this device is swapped for the file’s.',
    title: 'Replace this vault with a backup',
    warning:
      'The vault on this device is deleted and replaced by the backup, whether it is of this vault or of another one. Changes that exist only on this device are lost. If you can still unlock the vault, make a backup first, in Settings.',
    retire:
      'Afterwards, retire this device’s Device record from another device of the replaced vault: until then they keep offering it as a sync peer. Its name cannot be shown while the vault is locked.',
    pairChoose: 'Replace by pairing with another device…',
    pairChooseNote: 'Receives the vault of another of your devices.',
    pairTitle: 'Replace this vault by pairing',
    pairWarning:
      'The vault on this device is deleted and replaced by the vault of the device you pair with, whether it is this vault or another one. Changes that exist only on this device are lost. If you can still unlock the vault, make a backup first, in Settings.',
    understand: 'I understand that the vault on this device will be replaced',
    checkFirst: 'Check the confirmation above to continue.',
    submit: 'Replace',
    replacing: 'Replacing the vault…',
    leftoverPasskey:
      'The unlock passkey of the replaced vault no longer unlocks anything: delete the "BlindVault" passkey you no longer use in your passkey manager.',
  },
  erase: {
    choose: 'Erase this vault from this device…',
    title: 'Erase this vault from this device',
    intro:
      'Removes the vault and its Local Config from this device only. Other devices and backups keep their copy.',
    warning:
      'Changes that exist only on this device are lost. Make a backup first, if you can still unlock the vault.',
    onlyDevice: 'This is the only device holding the vault: without a backup, it is lost for good.',
    named:
      'Afterwards, retire this device’s Device record, "{name}", from another device: until then they keep offering it as a sync peer.',
    locked:
      'Afterwards, retire this device’s Device record from another device: until then they keep offering it as a sync peer. Its name cannot be shown while the vault is locked.',
    unregistered: 'This device has no Device record left to retire.',
    understand: 'I understand that the vault on this device will be erased',
    submit: 'Erase',
    cancel: 'Cancel',
    erasing: 'Erasing the vault…',
    backupNow: 'Make a backup now',
    busy: 'BlindVault is busy in another window. Nothing was erased.',
    failed: 'The vault could not be erased. It is still on this device, locked.',
    done: 'The vault was erased from this device.',
    leftoverPasskey:
      'The unlock passkey of the erased vault no longer unlocks anything: delete the "BlindVault" passkey you no longer use in your passkey manager.',
  },
  merge: {
    steps: { file: 'Choose the backup', secret: 'Open the backup', confirm: 'Merge', done: 'Done' },
    title: 'Merge a backup',
    intro:
      'Brings the records of a backup of this vault into it, as a sync would: the newer copy of each record wins, and the older version of an item goes to its history. A merge cannot be undone.',
    card: 'Brings the records of a backup of this vault, as a sync would. It cannot be undone.',
    open: 'Merge…',
    confirm: 'Backup made on {date}, verified. Merge it into this vault?',
    submit: 'Merge',
    merging: 'Merging…',
    done: 'Merged. Added: {added}. Replaced: {replaced}.',
    differentVault:
      'This backup is of another vault. It cannot be merged into this one. To replace this vault with it, lock and choose Replace with a backup.',
    masterKey: 'This backup has the ID of this vault but another Master Key. It cannot be merged.',
    corruptRecord:
      'This backup holds a record that does not verify: {type} {id}. It cannot be merged.',
    immutable:
      'This backup holds a changed copy of a record that never changes: {type} {id}. It cannot be merged: only someone holding the Master Key, or a bug, makes one.',
    futureClock:
      'This backup holds records dated ahead of this device’s clock. It can be merged from {date}.',
    locked: 'The merge stopped before anything was saved. Open the file again.',
    phraseChanged:
      'The Recovery Phrase was regenerated on another device: the new one, {id}, was created on {date}. New backups open only with it: check yours in Settings → Recovery Phrase.',
    phraseSuperseded:
      'The Recovery Phrase you wrote down for this device, {id}, created on {date}, was replaced by one regenerated on another device. Backups made with it open only with it, so keep it until you have a new backup. New backups open only with the new phrase.',
    backupNow: 'Make a backup now',
    newDevices:
      'Devices this device had never seen: {names}. A device you did not pair means someone holding the Master Key added it.',
    alreadyRetired: '{name} (already retired)',
    retiredDevices:
      'Devices now retired: {names}. If you did not retire them, someone holding the Master Key did.',
    droppedLosers:
      'An older edit made on this device no longer fits the history of: {titles}. It was dropped.',
    ownRetired:
      'This device was retired from the vault. To sync again, replace it by pairing with another device. If you did not retire it, someone holding the Master Key did: re-found the vault.',
  },
  import: {
    steps: {
      file: 'Choose the file',
      preview: 'Check what comes in',
      done: 'Done',
    },
    title: 'Import',
    intro:
      'Brings the items of another password manager’s export into a new folder of this vault, with no history. Nothing is merged into your folders, and importing the same file again makes a second folder.',
    source: 'Exported from',
    plaintext:
      'An export file holds every secret in plaintext: anyone who reads it reads them all. Delete it once the import is done.',
    file: 'Export file',
    folder: 'Imported from {source} {date}',
    found: '{count} {count|item|items} to import into a new folder, {folder}.',
    skipped:
      '{count} {count|entry|entries} skipped, unreadable or above the size limit of an item.',
    attachments:
      '{count} {count|attachment|attachments} dropped. Each item names its own in its notes.',
    attachmentsImported: '{count} {count|attachment|attachments} imported.',
    attachmentsSize:
      '{count} {count|attachment|attachments} not imported, empty or larger than 10 MiB. Each item names its own in its notes.',
    attachmentsUnlinked:
      '{count} {count|attachment|attachments} not imported, since the file does not show which item holds {count|it|them}. {files}',
    notes:
      '{count} {count|item|items} of a category with no template, imported as {count|a Secure note|Secure notes}.',
    passkeys: '{count} {count|passkey|passkeys} imported.',
    noPasskeys:
      'A {source} export carries no passkey. Create each one again on its site, then remove the old one there.',
    passkeysCounter:
      '{count} {count|passkey|passkeys} not imported, since {count|its|their} counter is in use and a site may take a copy for a clone. Each item names its own in its notes.',
    passkeysUserHandle:
      '{count} {count|passkey|passkeys} not imported, since {count|it has|they have} no user handle. Each item names its own in its notes.',
    passkeysFormat:
      '{count} {count|passkey|passkeys} not imported, in a format BlindVault does not read. Each item names its own in its notes.',
    nothing: 'This file holds no item to import.',
    newFolder: 'New folder',
    submit: 'Import',
    importing: 'Importing…',
    done: '{count} {count|item|items} imported into {folder}.',
    deleteFile:
      'Delete {file} now, and empty the trash it goes to: an export holds every secret in plaintext.',
    readOnly: 'Import is not available while the vault is read-only.',
    tooLarge:
      'This file is above 100 MB, or its archive unpacks beyond 100 MB or 10,000 files. It cannot be imported.',
    encrypted:
      'This {source} export is encrypted. Export it again unencrypted, import it, then delete that file.',
    missingColumns: 'This file lacks the columns of a {source} export.',
    notThisFormat: 'This is not a {source} export.',
  },
  create: {
    steps: {
      phrase: 'Write down the Recovery Phrase',
      confirm: 'Confirm the phrase',
      password: 'Create the local password',
    },
    title: 'Create a vault',
    intro:
      'BlindVault has no server: nobody can reset your local password or recover your vault for you. Your data stays on your devices.',
    password: 'Local password',
    confirm: 'Repeat the password',
    submit: 'Create vault',
    working: 'Creating the vault…',
    mismatch: 'The passwords do not match.',
    weak: 'This password is too easy to guess. Use a longer passphrase.',
    strong: 'Strong enough.',
    browserSave:
      'Do not let the browser save this password: depending on the browser, a copy of its data could then be enough to open the vault.',
    phraseTitle: 'Your Recovery Phrase',
    phraseIntro:
      'These 24 words, with a backup, recover the vault if you forget the local password or lose this device. BlindVault has no server, so nobody else can recover it for you. Write them on paper, in order, and keep them somewhere safe.',
    phraseOnce:
      'They are shown only now: BlindVault does not keep them and cannot show them again.',
    phraseNoPhoto:
      'Do not take a screenshot or a photo: it lands in the gallery and in its cloud backup.',
    phraseWritten: 'I wrote them down',
    word: 'Word {n}',
    confirmTitle: 'Confirm the Recovery Phrase',
    confirmIntro: 'From what you wrote down, type the words at these positions.',
    confirmSubmit: 'Confirm',
    confirmBack: 'Back to the phrase',
    confirmWrong:
      'Those words do not match. Check what you wrote down against the phrase, then confirm again.',
    passwordIntro: 'Last, set the local password that unlocks the vault on this device.',
  },
  unlock: {
    title: 'Unlock the vault',
    password: 'Local password',
    submit: 'Unlock',
    /** Between biometric unlock and the password (D316). */
    or: 'or',
    working: 'Unlocking…',
    wrong: 'Wrong password. Check caps lock and the keyboard layout.',
    passkey: 'Use the unlock passkey',
    cantUnlock: 'Can’t unlock?',
    passkeyCancelled: 'The unlock passkey prompt was closed. Try again, or use the password.',
    passkeyRejected: 'This passkey does not unlock this vault. Use the password.',
    passkeyNoVerification:
      'The authenticator did not verify you with a PIN, fingerprint or face, so the unlock passkey cannot open the vault. Use the password.',
    passkeyUnavailable:
      'The authenticator did not give what BlindVault needs to unlock. Use the password.',
  },
  vault: {
    /** Over the open vault in the extension's tab, the session host (extension.md §3, D319). */
    hostTab: 'This tab holds the open vault. Closing it locks the vault.',
    folders: 'Folders',
    allItems: 'All items',
    items: 'Items',
    detail: 'Details',
    firstSteps: 'First steps',
    firstStepsIntro: 'Your vault lives only on your devices. To start:',
    stepCreated: 'Create the vault and keep its Recovery Phrase',
    stepItem: 'Add your first item: a login, a card, a secure note…',
    stepImport: 'Import from another password manager.',
    stepItemAction: 'Add an item',
    stepImportAction: 'Import',
    nothingSelected: 'Select an item.',
    trash: 'Trash',
    trashEmpty: 'The trash is empty.',
    trashIntro:
      'Items and folders stay here until they are purged, each on its own date. Nothing in the trash is edited or moved: only restored.',
    purgedOn: 'Purged on {date}',
    search: 'Search',
    searchHint:
      'Searches titles, tags, folders, notes and fields that are not secret. ↓ moves to the list; Esc clears.',
    results: 'Results',
    noResultsFor: 'Nothing for “{query}”',
    noResultsHint: 'Check the spelling. Search covers every folder, but no secret field.',
    noItems: 'No items yet.',
    favorites: 'Favorites',
    otherItems: 'Other items',
    noFavorites: 'No favorites yet',
    noFavoritesHint:
      'Open an item and press its star. It then shows at the top of the list and in the extension’s popup.',
    showAll: 'Show all items',
    clearSearch: 'Clear search',
    filterType: 'Filter by type',
    allTypes: 'All types',
    chipAll: 'All',
    chipCard: 'Card',
    types: 'Types',
    itemCount: '{count} {count|item|items}',
    sort: 'Sort items',
    sortNow: 'Sort items: {order}',
    sortOrders: { name: 'Name', changed: 'Last change' },
    sortHints: { name: 'A to Z, grouped by letter', changed: 'What changed last comes first' },
    sortHintName: 'A to Z',
    sortNote: 'Favorites always stay at the top of All items. The choice is for this device only.',
    sortClose: 'Close',
    copyPassword: 'Copy password',
    clockBehind:
      'This device’s clock went back, so the vault is read-only until {date}. Sync still receives records.',
    clockFar:
      'Changes made while the clock was wrong exist only on this device, since your other devices rejected them, and stay readable so you can copy them by hand. To write before then, re-found the vault.',
    clockPairAgain:
      'Or replace this device’s vault by pairing with another device: lock, then choose “Replace by pairing with another device…”.',
    reminderNever:
      'No backup has been made on this device: make one, so you can restore the vault if you lose this device.',
    reminderStale:
      'The last backup made on this device is from {date}, more than 30 days ago: make a new one.',
    reminderOldPhrase:
      'No backup made on this device opens with the current Recovery Phrase: make a new one.',
    reminderBackup: 'Make a backup',
    sitePasskeysOff:
      'Your vault holds passkeys, but sites are not offered them: “Use BlindVault for passkeys” is off in Settings → Passkeys. Until it is on, the browser answers a site’s passkey request by itself.',
    sitePasskeysOpen: 'Open Settings → Passkeys',
    sitePasskeysLater: 'Not now',
  },
  items: {
    new: 'New item',
    chooseTemplate: 'Choose a template. Then you can add other fields and attachments.',
    newOf: 'New item: {template}',
    editOf: 'Edit item: {template}',
    unsaved: 'Unsaved changes',
    title: 'Title',
    tags: 'Tags',
    tagsHint: 'Separate tags with commas.',
    notes: 'Notes',
    addField: 'Add a field',
    addAttachment: 'Add an attachment',
    attachmentLimit: 'Up to 10 MiB per file.',
    attachmentEmpty: 'This file is empty, and an empty file cannot be attached.',
    attachmentTooLarge: 'This file is larger than 10 MiB, the most an attachment can hold.',
    attachmentUnreadable:
      'A picked file could not be read. Remove its attachment, add the file again, then save.',
    attachmentWaiting:
      'This file is not on this device yet. It arrives with a sync with a device that holds it.',
    attachmentCorrupt: 'This attachment is corrupt and cannot be downloaded.',
    attachmentNotSaved: 'This attachment could not be saved.',
    download: 'Download',
    attachments: 'Attachments',
    fieldLabel: 'Label',
    fieldType: 'Field type',
    add: 'Add',
    remove: 'Remove',
    save: 'Save',
    saving: 'Saving…',
    cancel: 'Cancel',
    discardTitle: 'Discard the changes?',
    discard: 'Discard',
    keepEditing: 'Keep editing',
    discardWarning: 'The changes made to this item are not saved and will be lost.',
    discardWarningOf: 'What you changed in {title} is not saved yet and will be lost.',
    edit: 'Edit',
    moveToTrash: 'Move to trash',
    restore: 'Restore from the trash',
    show: 'Show',
    hide: 'Hide',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    masked: 'Hidden',
    open: 'Open',
    newerTitle: 'Item from a newer version',
    readOnlyNewer:
      'This item was saved by a newer version of BlindVault. Update the app to edit or duplicate it.',
    readOnlyClock:
      'This item is dated ahead of this device’s clock. It can be changed once the clock reaches that date.',
    inTrash: 'In the trash. It can only be restored from the trash; it is purged on {date}.',
    multiLine: 'Show the value to enter several lines.',
    checksum: 'The checksum of this seed phrase does not match. Check the words.',
    duplicate: 'Duplicate',
    copySuffix: ' (copy)',
    favorite: 'Favorite',
    favorited: 'Added to favorites.',
    unfavorited: 'Removed from favorites.',
    favoriteTagLimit: 'This item already has 32 tags. Remove one to add it to the favorites.',
    copyTitleTooLong:
      'The duplicate’s title would be longer than 512 characters. Shorten the title first.',
    history: 'History',
    moreActions: 'More actions',
    saved: 'Saved.',
    trashed: 'Moved to the trash.',
    restored: 'Restored.',
    otherFields: 'Other fields',
    strength: 'Strength: {level}.',
    strengthLevels: { weak: 'Weak', fair: 'Fair', strong: 'Strong' },
    strengthAdvice: 'A longer password, or one from the generator, is harder to guess.',
    historyTitle: 'History of {title}',
    historyNote:
      'Earlier values stay in this history, on every device and in later backups, in up to 20 versions. To remove them, duplicate the item and move the original to the trash: its history is deleted when it is purged from the trash.',
    noHistory: 'No earlier versions.',
    historyLoading: 'Loading the history…',
    backToItem: 'Back to the item',
    restoreVersion: 'Restore this version',
    versionNewer: 'Saved by a newer version of BlindVault: it cannot be restored here.',
    versionClock:
      'Dated ahead of this device’s clock: it can be restored once the clock reaches that date.',
    copy: 'Copy',
    copyCode: 'Copy code',
    copied:
      'Copied. BlindVault tries to clear the clipboard in {seconds} s while it has focus; clearing is not guaranteed.',
    copyFailed: 'The browser did not allow copying.',
    totpCode: 'Current code',
    totpSecret: 'TOTP secret',
    totpExpires: 'Changes in {seconds} s',
    totpHint: 'Paste an otpauth:// link or the TOTP secret.',
    totpKeep: 'Leave empty to keep the current TOTP secret, or paste a new link or secret.',
    totpPlaceholder: 'otpauth://… or the secret',
    passkeyCreated: 'Created on {date}',
    passkeyNotOffered: 'Not offered to sites while Settings → Passkeys is off.',
    passkeyRemove: 'Remove the passkey',
    passkeyRemoveTitle: 'Remove the passkey for {rpId}?',
    passkeyRemoveWhen: 'It leaves this item when you save.',
    passkeyRemoveHistory:
      'The passkey stays in the item’s history, with its private key, until that history is purged.',
    passkeyRemoveSite: 'Remove it on {rpId} too, in your account’s settings there.',
    passkeyKeep: 'Keep',
    matchDomain: 'Match the whole domain',
    matchDomainHint:
      'The extension also fills this login on the other sites of the domain, such as login.example.com.',
    matchDomainHintAndroid:
      'In a browser, the app also offers this login on the other sites of the domain, such as login.example.com.',
    monthFormat: 'YYYY-MM',
    invalid: 'Fix the fields marked above.',
    tooLarge: 'This item is too large to save.',
    blocked: 'This item cannot be changed now.',
  },
  folders: {
    new: 'New folder',
    newSubfolder: 'New subfolder',
    actions: 'Folder actions',
    addHere: 'Add an item here',
    name: 'Folder name',
    create: 'Create',
    rename: 'Rename',
    move: 'Move',
    moveTo: 'Move to',
    root: 'No folder (vault root)',
    folder: 'Folder',
    empty: 'This folder is empty.',
    trashNote: 'Moving a folder to the trash also moves its subfolders and their items.',
    restoreNote: 'Restoring a folder from the trash brings back what was trashed with it.',
    restoreNamed: 'Restore {name} from the trash',
    restoreShort: 'Restore',
    blocked: 'Nothing was changed: these items or folders are read-only.',
    'newer-content': 'saved by a newer version of BlindVault',
    'future-clock': 'dated ahead of this device’s clock',
    nameRequired: 'Enter a folder name.',
    nameTooLong: 'The name is longer than 256 characters.',
    nameSingleLine: 'The name takes a single line.',
    cycle: 'A folder cannot move into itself or one of its subfolders.',
    failed: 'This folder cannot be changed now.',
  },
  bulk: {
    select: 'Select',
    done: 'Done',
    selectAll: 'Select all',
    count: '{count} {count|item|items} marked',
    mark: 'Mark {name}',
    moveToFolder: 'Move to folder',
    addTag: 'Add tag',
    removeTag: 'Remove tag',
    tag: 'Tag',
    apply: 'Apply',
    noTags: 'The marked items have no tags.',
    trashed: '{count} {count|item|items} moved to the trash.',
    restored: '{count} {count|item|items} restored from the trash.',
    moved: '{count} {count|item|items} moved.',
    tagged: 'Tag added to {count} {count|item|items}.',
    untagged: 'Tag removed from {count} {count|item|items}.',
    blocked: 'Nothing was changed. {count} {count|marked item|marked items} cannot be changed now.',
    tagLimit:
      'Nothing was changed. {count} {count|marked item already has|marked items already have} 32 tags.',
  },
  errors: {
    titleRequired: 'Enter a title.',
    titleTooLong: 'The title is longer than 512 characters.',
    tagsTooMany: 'An item holds at most 32 tags.',
    tagsTooManyFavorite: 'A favorite holds at most 31 tags: its star takes the place of one.',
    tagTooLong: 'A tag is longer than 64 characters.',
    'single-line': 'This field takes a single line.',
    date: 'Enter a valid date.',
    month: 'Enter a month as YYYY-MM.',
    number: 'Enter a number, such as 42 or 3.5.',
    'seed-phrase': 'Use 12, 15, 18, 21 or 24 words of the BIP39 English list.',
    totp: 'Paste an otpauth://totp/ link, or a TOTP secret of letters A–Z and digits 2–7.',
    'label-required': 'Enter a label for this field.',
    'label-too-long': 'The label is longer than 128 characters.',
  },
  fieldTypes: {
    text: 'Text',
    'long-text': 'Long text',
    secret: 'Secret',
    url: 'URL',
    email: 'Email',
    phone: 'Phone',
    date: 'Date',
    number: 'Number',
    totp: 'TOTP',
    'seed-phrase': 'Seed phrase',
    attachment: 'Attachment',
    passkey: 'Passkey',
  },
  generator: {
    title: 'Password generator',
    generate: 'Generate',
    characters: 'Characters',
    words: 'Words',
    length: 'Length (12–128)',
    wordCount: 'Words (4–24)',
    lowercase: 'a–z',
    uppercase: 'A–Z',
    digits: '0–9',
    symbols: 'Symbols',
    entropy: '{bits} bits of entropy',
    unavailable: 'Choose at least 12 characters or 4 words, and one character set.',
    use: 'Use this password',
  },
  health: {
    note: 'Calculated now, on this device. The result is neither saved nor sent, and it goes when the vault locks.',
    repeated: 'Repeated',
    repeatedIntro:
      'The same password in more than one login: if one site leaks it, the others are exposed.',
    group: 'Same password in {count} {count|login|logins}',
    weak: 'Weak',
    weakIntro: 'Easy to guess. Change it on the site, then save the new one here.',
    reasons: {
      short: 'Too short',
      common: 'A very common password',
      word: 'A common word',
      'word-number': 'A common word with numbers',
      repeat: 'A part that repeats',
      sequence: 'A predictable sequence',
      date: 'A date or a year',
    },
    open: 'Open',
    progress: 'Passwords checked: {done} of {total}',
    checked: '{count} {count|login|logins} with a password checked. The trash is left out.',
    none: 'No weak or repeated password',
    noBreaches:
      'BlindVault does not look passwords up in breach lists: that would send vault data over the network.',
    noLogins: 'No login with a password',
    noLoginsHint: 'There is nothing to check yet. The trash is left out.',
    failed:
      'The passwords could not be checked for weakness, so some may be weak. Reload the app to try again.',
    badge: 'Repeated',
    alsoIn: 'Also used in {titles}.',
    alsoInMany: 'Also used in {count} {count|other login|other logins}.',
    show: 'See password health',
  },
  recovery: {
    intro: 'If you lose this device today, these are the copies left.',
    headline: {
      copy: 'There is another recent copy',
      'earlier-phrase': 'No recent copy opens with the current phrase',
      'unsure-phrase': 'No recent copy is sure to open with the current phrase',
      'only-this': 'Only this device has the recent data',
    },
    live: '{name} is in sync now.',
    liveBackup: '{name} is in sync now, and the last backup is from {date}.',
    synced: '{name} synced on {sync}.',
    syncedBackup: '{name} synced on {sync}, and the last backup is from {date}.',
    backupOnly: 'The last backup is from {date}.',
    asksEarlier: 'The backup from {date} asks for the previous 24 words.',
    mayAskEarlier: 'The backup from {date} may ask for the previous 24 words.',
    nothing: 'No backup was made on this device, and no other device is paired.',
    nothingRecent:
      'In the last 30 days, no backup was made on this device and no device synced with it.',
    backup: 'Backup',
    madeNever: 'No backup made on this device.',
    madeCurrent: 'Made on this device on {date}. It opens with the current phrase.',
    madeEarlier:
      'Made on this device on {date}, before the current phrase. Keep the old phrase while you keep that file.',
    madeUnsure:
      'Made on this device on {date}. The phrase was regenerated on another device, and this backup may still ask for the previous one. Make a new backup.',
    changed: '{count} {count|item|items} changed since then.',
    earlierBadge: 'Old phrase',
    makeBackup: 'Make a backup',
    others: 'Other devices',
    noOthers: 'No device paired.',
    liveNow: 'Live now',
    syncedOn: 'Synced on {date}',
    neverSynced: 'Never synced',
    overdue: 'Over 30 days',
    showDevices: 'See devices',
    pair: 'Pair a device',
    created: 'Created on {date}.',
    createdOpens: 'Created on {date}. The 24 words open the backup on a new device.',
    createdAlone: 'Created on {date}. Without a backup, it recovers nothing by itself.',
    check: 'Check the phrase',
    unknownTitle: 'What BlindVault cannot know',
    unknown: [
      'Where the backup file is, and whether it still exists.',
      'Whether you still have the 24 words.',
      'Whether the other devices are still with you.',
    ],
  },
  settings: {
    title: 'Settings',
    groups: {
      preferences: 'Preferences',
      security: 'Security',
      devices: 'Devices',
      data: 'Data',
      danger: 'Risk zone',
      about: 'About',
    },
    pages: {
      appearance: 'Appearance',
      language: 'Language',
      locking: 'Locking',
      password: 'Local password',
      passkey: 'Unlock passkey',
      sitePasskeys: 'Passkeys',
      saveLogins: 'Save logins',
      recovery: 'Recovery Phrase',
      regenerate: 'Regenerate the Recovery Phrase',
      devices: 'Devices',
      copies: 'Recovery',
      health: 'Password health',
      backup: 'Backup',
      merge: 'Merge a backup',
      import: 'Import',
      storage: 'This device',
      risk: 'Risk zone',
      refound: 'Re-found the vault',
      erase: 'Erase from this device',
      about: 'About BlindVault',
    },
    hintMinutes: 'After {n} min',
    hintCreated: 'Created {date}',
    hintOn: 'On',
    hintOff: 'Off',
    hintPasskeyOn: 'On',
    hintPasskeyOff: 'Off',
    hintNever: 'Never',
    appearance: 'Appearance',
    theme: 'Theme',
    themes: { system: 'System', light: 'Light', dark: 'Dark' },
    accent: 'Accent color',
    accents: {
      blue: 'Blue',
      indigo: 'Indigo',
      violet: 'Violet',
      teal: 'Teal',
      green: 'Green',
      rose: 'Rose',
    },
    passwordIntro:
      'Changes the password that opens the vault on this device. Your other devices keep theirs.',
    current: 'Current password',
    next: 'New password',
    confirm: 'Repeat the new password',
    change: 'Change password',
    changing: 'Changing the password…',
    changed: 'Password changed.',
    wrong: 'The current password is wrong.',
    lockingIntro: 'When the vault locks by itself on this device.',
    autoLock: 'Lock after inactivity',
    hiddenLock: 'Lock after the app is hidden',
    hiddenLockHint:
      'Pairing and sync also end when the vault locks. With 0, leaving the app to copy a code ends them at once.',
    hiddenImmediate:
      'At 0 the vault locks as soon as the app is hidden, including during a file picker or passkey prompt on some systems.',
    clipboard: 'Clear the clipboard after',
    minutes: 'minutes',
    seconds: 'seconds',
    range: '{min} to {max}',
    save: 'Save',
    saved: 'Saved.',
    outOfRange: 'A value is outside its range.',
    language: 'Language',
    passkey: 'Unlock passkey',
    passkeyIntro:
      'An unlock passkey opens the vault on this device without typing the local password. The password keeps working.',
    passkeyLostDevice:
      'With an unlock passkey, whoever holds this device needs only its screen lock, fingerprint or face, or the security key’s PIN, not the local password. Use a strong device PIN.',
    passkeyPassword: 'Local password',
    passkeySetUp: 'Set up unlock passkey',
    passkeySettingUp: 'Setting up the unlock passkey…',
    passkeyOn: 'An unlock passkey is set up on this device.',
    passkeyDone: 'Unlock passkey set up.',
    passkeySynced:
      'This unlock passkey is synced by a platform account, such as iCloud Keychain or Google Password Manager. Whoever controls that account and gets a copy of this device’s storage can unlock the vault without this device: the vault now also depends on the security of that account.',
    passkeyRemove: 'Remove unlock passkey',
    passkeyRemoved: 'Unlock passkey removed. Your passkey manager was asked to delete it.',
    passkeyRemovedByHand:
      'Unlock passkey removed. It no longer unlocks anything: delete the "BlindVault" passkey in your passkey manager.',
    passkeyCancelled:
      'The unlock passkey prompt was closed, or the vault locked. Nothing was set up.',
    passkeyNoVerification:
      'The authenticator did not verify you, so nothing was set up. Use an authenticator that asks for a PIN, fingerprint or face.',
    passkeyUnavailable:
      'This passkey cannot unlock BlindVault: its authenticator lacks the PRF extension. Nothing was set up.',
    passkeyUnsupported: 'This browser does not support unlock passkeys.',
    sitePasskeysSwitch: 'Use BlindVault for passkeys',
    sitePasskeysIntro:
      'When a site creates a passkey or asks for one, BlindVault offers to save it in your vault, or to sign in with one it holds. Each time, a BlindVault window asks you to confirm.',
    sitePasskeysPermission:
      'Turning this on asks the browser to let BlindVault read and change data on every site: it needs that to answer the passkey requests of any site.',
    sitePasskeysKept: 'Passkeys already saved stay in their items when this is off.',
    sitePasskeysDenied: 'The browser did not grant the permission. Passkeys stay off.',
    sitePasskeysShortcut: 'Shortcut to fill the current page',
    saveLoginsSwitch: 'Offer to save logins',
    saveLoginsIntro:
      'When you sign in to a site, or change a password there, BlindVault offers to save the login in your vault. Nothing is saved until you confirm.',
    saveLoginsPermission:
      'Turning this on asks the browser to let BlindVault read and change data on every site. It reads the user name and the password only when you send them, with the vault unlocked, and never while you type. Reload the pages already open.',
    saveLoginsKept:
      'With this off, “Save this login” in the extension’s popup still saves what you typed on a page.',
    saveLoginsDenied: 'The browser did not grant the permission. The offer stays off.',
    saveRefused: 'Sites with no offer',
    saveRefusedIntro: 'You asked not to be offered on these sites. The list stays on this device.',
    saveRefusedNone: 'None. “Do not offer on this site”, in the offer, adds a site here.',
    saveRefusedRemove: 'Offer again',
    recovery: 'Recovery Phrase',
    recoveryCreated: 'The current Recovery Phrase was created on {date} ({id}).',
    recoveryNoBackup:
      'No backup made on this device opens with the current Recovery Phrase yet: make one in Settings → Backup.',
    recoveryNotPostQuantum:
      'This Recovery Phrase was created before BlindVault protected backups against future quantum computers, so the backups it opens lack that protection. Regenerate the Recovery Phrase, then make a new backup.',
    regenSteps: {
      warn: 'Read the warning',
      phrase: 'Write down the new phrase',
      confirm: 'Confirm the phrase',
      auth: 'Confirm it is you',
      done: 'Done',
    },
    regenTitle: 'Regenerate the Recovery Phrase',
    regenIntro:
      'If you lost the Recovery Phrase, regenerate it while the vault is unlocked: a new phrase replaces it, and nothing in the vault changes.',
    regenExposed:
      'Regenerating does not help if someone else saw or copied the phrase: it still opens every backup made with it, and the Recovery Envelope of any device that has not synced since, and so yields the Master Key. An exposed phrase means the vault must be re-founded.',
    regenBackups:
      'Backups made until now open only with the current phrase. Your other devices keep it, and keep making backups for it, until they sync with this one.',
    regenStart: 'Regenerate the Recovery Phrase…',
    regenContinue: 'Show the new phrase',
    regenPhraseTitle: 'Your new Recovery Phrase',
    regenAuthIntro:
      'The new phrase recovers the Master Key, so regenerating asks for your local password again.',
    regenAuth: 'Local password',
    regenSubmit: 'Regenerate',
    regenWorking: 'Regenerating…',
    regenPasskey: 'Regenerate with the unlock passkey instead',
    regenWrong: 'Wrong password. The Recovery Phrase did not change.',
    regenPasskeyCancelled:
      'The unlock passkey prompt was closed. The Recovery Phrase did not change.',
    regenPasskeyFailed: 'The unlock passkey did not open the vault. Use the password.',
    regenDone: 'The Recovery Phrase was regenerated: {id}, created on {date}.',
    regenOtherDevices:
      'The new phrase is not on your other devices yet: they receive it when they sync with this one, and until then their backups open only with the old phrase.',
    regenOldBackups:
      'Backups made before now open only with the old phrase. Make a new backup now.',
    regenBackupNow: 'Make a backup now',
    regenNewer:
      'The Recovery Envelope was written by a newer version of BlindVault. Update the app to regenerate the Recovery Phrase.',
    regenFutureClock:
      'The Recovery Envelope is dated ahead of this device’s clock. The Recovery Phrase can be regenerated from {date}.',
    regenReadOnly:
      'This device’s clock went back, so the vault is read-only. The Recovery Phrase can be regenerated from {date}.',
    recoveryIntro:
      'Type the 24 words you wrote down to confirm that they open this vault and its backups. Nothing you type is stored.',
    recoveryCheckTitle: 'Check that you still have the right phrase',
    recoveryInput: 'Your 24 words',
    recoveryCheck: 'Check Recovery Phrase',
    recoveryOpens: 'This phrase opens this vault and its backups.',
    recoveryWrong: 'This is not this vault’s current Recovery Phrase.',
    recoveryPublicKey:
      'This phrase opens the vault, but backups cannot be opened with it. Regenerate the Recovery Phrase, then make a new backup.',
    recoveryMasterKey:
      'This phrase opens a Recovery Envelope that does not recover this vault, so backups cannot be restored with it. Regenerate the Recovery Phrase, then make a new backup.',
    recoveryWordCount: 'A Recovery Phrase has 24 words.',
    recoveryUnknownWord: 'Word {n} is not a Recovery Phrase word.',
    recoveryChecksum:
      'These words are not a valid Recovery Phrase. Check each one against what you wrote down.',
    recoveryNone:
      'This vault has no Recovery Phrase: the preview build created it, and it cannot be recovered. Create a new vault to get one.',
    recoveryCorrupt:
      'The Recovery Envelope on this device is damaged, so the Recovery Phrase cannot be checked. Regenerate the Recovery Phrase to replace it.',
    backup: 'Backup',
    backupIntro:
      'A backup is an encrypted file with a full copy of this vault. Your Recovery Phrase always opens it. Keep copies away from this device, so you can restore if you lose it.',
    backupLast: 'Last backup made on this device: {date}.',
    backupNever: 'No backup has been made on this device yet.',
    backupIncomplete:
      'Records from {names} were rejected because they need a newer app version, so this backup may be incomplete. Update the app and sync with them first.',
    backupIncompleteDismiss: 'Dismiss for {name}…',
    backupIncompleteWarning:
      'The records of {name} that this app rejected are not on this device, and every backup made here will still lack them. Dismiss only for a device that is lost or retired.',
    backupIncompleteConfirm: 'Dismiss the warning for {name}',
    backupIncompleteCancel: 'Cancel',
    backupNone:
      'This vault has no Recovery Phrase: the preview build created it, so no backup of it could be opened. Create a new vault to get one.',
    backupProtect: 'Also protect it with an export password',
    backupNotSaved: 'The backup file was not saved. Make the backup again to save it.',
    backupMissing:
      'This backup lacks the attachments of: {titles}. Their files are not on this device yet: sync with a device that holds them, then make a new backup.',
    backupNotPostQuantum:
      'This backup is not protected against future quantum computers: the current Recovery Phrase was created before that protection. Regenerate it in Settings → Recovery Phrase, then make a new backup.',
    backupMasterKey:
      'Whoever opens this backup with its export password holds the vault’s Master Key for good. If the export password and a copy of the backup are ever exposed together, the vault must be re-founded.',
    exportPassword: 'Export password',
    exportConfirm: 'Repeat the export password',
    exportGenerate: 'Generate a passphrase',
    exportGenerated:
      'Write this passphrase down: it opens the backup without the Recovery Phrase, and BlindVault does not keep it.',
    exportWeak:
      'Too easy to guess for a file that can be attacked offline. Use a longer password, or generate a passphrase.',
    exportStrong: 'Strong enough for a backup.',
    backupAuth: 'Local password',
    backupAuthIntro:
      'A backup holds the vault’s Master Key, so exporting asks for your local password again.',
    backupExport: 'Export',
    backupExporting: 'Exporting…',
    backupPasskey: 'Export with the unlock passkey instead',
    backupDone:
      'Backup exported. It opens with the Recovery Phrase {id}, created on {date}. Keep it somewhere other than this device.',
    backupWrong: 'Wrong password. No backup was made.',
    backupCorrupt:
      'A record failed verification, so no backup was made: {type} {id}. Nothing on this device was changed.',
    backupPasskeyCancelled: 'The unlock passkey prompt was closed. No backup was made.',
    backupPasskeyRejected: 'This passkey does not unlock this vault. Use the password.',
    backupPasskeyNoVerification:
      'The authenticator did not verify you with a PIN, fingerprint or face. Use the password.',
    backupPasskeyUnavailable:
      'The authenticator did not give what BlindVault needs. Use the password.',
    backupKdfFailed:
      'This device could not derive a key, perhaps for lack of memory. Close other tabs and apps, then try again.',
    backupHidden:
      'The vault locks as soon as the app is hidden: if the browser hides it while it saves the file, the vault locks, and the export must be repeated.',
    devices: 'Devices',
    devicesIntro: 'Each device keeps a full copy of the vault. No server keeps your data.',
    devicesThis: 'This device',
    devicesRegistered: 'Registered on {date}',
    devicesLastSync: 'Last synced: {date}',
    devicesNeverSynced: 'Never synced',
    devicesSyncing: 'Syncing now',
    devicesLive: 'Live',
    devicesLiveHint: 'Changes arrive at once while the vault is open on both.',
    devicesAutoTitle: 'Automatic sync',
    devicesAutoOn:
      'This device syncs on its own with the others that have the vault open. {n} {n|relay|relays} set up.',
    devicesAutoOff:
      'Today you sync from the list above, with a code. With a relay you choose, devices with the vault open sync on their own.',
    devicesAutoOpen: 'Relays',
    devicesAutoStateOn: 'On',
    devicesAutoStateOff: 'Off',
    devicesAutoSetUp: 'Set up relays',
    devicesMissing: 'Is a device missing from this list?',
    devicesMissingWhen:
      'Re-admit a device that already has this vault but came back from a backup, or that never talked to this one. No key leaves either device.',
    devicesAutoResult: 'Synced automatically since unlocking',
    devicesEnd: 'End',
    devicesMore: 'More actions',
    devicesPendingBadge: 'Pairing not confirmed',
    devicesPending:
      'Pairing not completed: this device never got the confirmation that the other one kept the vault.',
    devicesPendingRetire:
      'Before retiring {name}, look at it: if it shows the vault, the pairing succeeded, and only its confirmation was lost.',
    devicesRetiredCount: '{n} retired {n|device is|devices are} not shown here',
    devicesReadmit:
      'This device is not registered: it was restored from a backup, and the other devices do not know it. Until one of the devices below re-admits it, it exchanges data with them only through backups.',
    devicesOnlyTitle: 'Only this device has the vault',
    devicesOnly:
      'This is the only device of this vault. If this browser loses its storage, only a backup and the Recovery Phrase bring the vault back: make a backup, and pair another device.',
    devicesOnlyAndroid:
      'This is the only device of this vault. If the app is uninstalled or its data is cleared, only a backup and the Recovery Phrase bring the vault back: make a backup, and pair another device.',
    devicesRetire: 'Retire',
    devicesRetireTitle: 'Retire {name}?',
    devicesRetireLead: 'It stops syncing with this vault, and that cannot be undone.',
    devicesNotRevoked: 'Retiring is not revoking.',
    devicesNotRevokedWhy:
      'Whatever that device already holds stays readable to whoever has it. If it may be in someone else’s hands, re-found the vault.',
    devicesRetireLearns: 'It learns it is retired only when it syncs with one of your devices.',
    devicesRetireCancel: 'Cancel',
    devicesRetired: '{name} is retired.',
    devicesRetiredList: 'Retired devices',
    devicesRetiredBadge: 'Retired',
    devicesRetiredOn: 'Retired on {date}',
    devicesRetiredNotify:
      'A retired device learns it is retired only when told: sync with it from here, and it receives only its Device record, marked retired.',
    devicesNotify: 'Tell {name}',
    devicesRename: 'Rename',
    devicesName: 'Device name',
    devicesNameSave: 'Save',
    devicesNameRequired: 'Enter a device name.',
    devicesNameTooLong: 'The name is longer than 64 characters.',
    devicesNameSingleLine: 'The name takes a single line.',
    devicesRenameBlocked:
      'This device cannot rename it yet: its clock is behind the last change to that name. Try again later.',
    devicesRenameRefused: 'That device is no longer in this vault.',
    devicesRefused: 'That device cannot be retired: it is this device, or it is already retired.',
    recordTypes: {
      item: 'Item',
      folder: 'Folder',
      itemVersion: 'Item Version',
      vaultKey: 'Vault Key',
      recoveryEnvelope: 'Recovery Envelope',
      device: 'Device record',
    },
  },
  refound: {
    steps: {
      warn: 'Read the warnings',
      auth: 'Confirm it is you',
      phrase: 'Write down the new phrase',
      confirm: 'Confirm the phrase',
      password: 'Choose the new local password',
    },
    title: 'Re-found the vault',
    intro:
      'If someone else may hold the Master Key (an exposed Recovery Phrase or export password, a retirement you did not make, a device you did not pair), re-found the vault: what this device holds moves to a new vault under entirely new keys.',
    start: 'Re-found the vault…',
    before: 'Before re-founding',
    warnSync:
      'Sync this device first with every other device still in your hands: changes that are not on this device are lost. Afterwards, replace each other device’s vault by pairing it with this one, and destroy the backups of the old vault: they still open it with the old Recovery Phrase.',
    warnRetired:
      'This device was retired, so it cannot sync first: changes that exist only on other devices are lost. If a device that was not retired is still in your hands, re-found there instead.',
    warnTrash:
      'The trash and the history of every item are emptied. Restore from the trash anything you still need first.',
    openTrash: 'Open the trash',
    warnCorrupt: 'Records this device cannot read, which are not carried over: {n}.',
    warnCopied:
      'Re-founding protects only what happens afterwards: whoever already copied the old vault keeps it.',
    warnRejected:
      'This device rejected records from {names}, made by a newer app version. They are not on this device and will be lost: update the app and sync with those devices first.',
    understand:
      'I understand that changes not on this device, the trash and the history are lost, and that the other devices and the old backups stay with the old vault.',
    understandRejected: 'I understand that the records from {names} are lost.',
    continue: 'Continue',
    authIntro:
      'Confirm it is you with the local password of this vault, or with its unlock passkey.',
    auth: 'Local password',
    authSubmit: 'Confirm',
    authPasskey: 'Use the unlock passkey',
    wrong: 'Wrong password.',
    passkeyCancelled: 'The unlock passkey prompt was closed.',
    passkeyFailed: 'The unlock passkey did not open the vault. Use the password.',
    phraseTitle: 'The Recovery Phrase of the new vault',
    passwordIntro: 'Choose the local password of the new vault on this device.',
    password: 'New local password',
    confirmPassword: 'Repeat the new local password',
    submit: 'Re-found',
    working: 'Re-founding the vault…',
    busy: 'BlindVault is busy in another window. Try again once it is done.',
    done: 'The vault was re-founded. Make a backup of the new vault now, replace your other devices’ vault by pairing them with this one, and destroy the backups of the old vault. An unlock passkey can be set up again in Settings.',
  },
  templates: {
    login: 'Login',
    'secure-note': 'Secure note',
    card: 'Payment card',
    identity: 'Identity',
    'developer-credential': 'Developer credential',
    'crypto-wallet': 'Crypto wallet',
    document: 'Document',
  },
  templateHints: {
    login: 'Username, password, site and 2FA.',
    'secure-note': 'Free text and attachments.',
    card: 'Number, expiry date and security code.',
    identity: 'Your personal details.',
    'developer-credential': 'Tokens and access keys.',
    'crypto-wallet': 'Seed phrase and wallet details.',
    document: 'A file kept in the vault.',
  },
  roles: {
    'login.username': 'Username',
    'login.password': 'Password',
    'login.url': 'Website',
    'card.cardholder': 'Cardholder',
    'card.number': 'Card number',
    'card.expiry': 'Expiry',
    'card.cvv': 'Security code',
    'card.pin': 'PIN',
    'identity.firstName': 'First name',
    'identity.lastName': 'Last name',
    'identity.birthDate': 'Date of birth',
    'identity.email': 'Email',
    'identity.phone': 'Phone',
    'identity.address': 'Address',
    'developer-credential.provider': 'Provider',
    'developer-credential.baseUrl': 'Base URL',
    'developer-credential.keyId': 'Key ID',
    'developer-credential.secret': 'Secret',
    'crypto-wallet.walletName': 'Wallet name',
    'crypto-wallet.network': 'Network',
    'crypto-wallet.seedPhrase': 'Seed phrase',
    'crypto-wallet.passphrase': 'Passphrase',
    'crypto-wallet.derivationPath': 'Derivation path',
    'crypto-wallet.address': 'Wallet address',
    'document.documentType': 'Document type',
    'document.number': 'Document number',
    'document.fullName': 'Full name',
    'document.issuer': 'Issuer',
    'document.issueDate': 'Issue date',
    'document.expiryDate': 'Expiry date',
  },
};

export type Messages = typeof en;

const ptBR: Messages = {
  app: {
    name: 'BlindVault',
    locked: 'Bloqueado',
    unlocked: 'Desbloqueado',
    lock: 'Bloquear',
    more: 'Mais',
    settings: 'Configurações',
    back: 'Voltar',
    backTo: 'Voltar para {name}',
    retry: 'Tentar de novo',
    reload: 'Recarregar',
  },
  shell: {
    navigation: 'Navegação',
    lockNow: 'Bloquear agora',
    menu: 'Menu',
    notices: 'Avisos',
    noticesIntro:
      'O que precisa de atenção neste aparelho. Um aviso some quando o motivo dele acaba.',
    noticesCount: '{n} {n|aviso|avisos}',
    lastBackup: 'Último backup: {date}',
    noBackup: 'Nenhum backup ainda',
    live: 'Ao vivo com {name}',
    summary: {
      safariTab: 'Aberto numa aba comum do Safari.',
      notKept: 'Só este aparelho tem o cofre.',
      nearlyFull: 'Armazenamento quase cheio.',
      backup: 'Hora de fazer backup.',
      clock: 'Só leitura: o relógio voltou.',
      retired: 'Este aparelho foi aposentado.',
      checkPhrase: 'Confira a Frase de Recuperação.',
      refounded: 'O cofre foi refundado.',
      leftoverPasskey: 'Sobrou uma passkey de desbloqueio antiga.',
      sitePasskeysOff: 'Os sites não recebem suas passkeys.',
    },
  },
  about: {
    open: 'Sobre',
    title: 'Sobre o BlindVault',
    version: 'Versão',
    hash: 'SHA-256 do manifesto de assets',
    certificate: 'SHA-256 do certificado de assinatura',
    unavailable: 'Indisponível neste build.',
    informational:
      'O app mostra esses valores sobre si mesmo, e um app alterado pode mostrar qualquer valor. Eles não provam qual código está rodando.',
    verify:
      'Verifique uma versão fora do app: compare este hash com o publicado na versão e confira os arquivos servidos contra o manifesto dela com',
    verifyApk:
      'Verifique uma versão fora do app: compare este hash com o da seção Android da versão, depois descompacte o APK e, na pasta assets/web dele, confira os arquivos contra o manifesto com',
    verifyPackage:
      'Verifique uma versão fora do app: compare este hash com o publicado na versão, depois descompacte o pacote da loja, remova _metadata/ (Chrome) ou META-INF/ (Firefox) e confira os arquivos contra o manifesto com',
    releases: 'Versões no GitHub',
    postQuantum:
      'Criptografia pós-quântica híbrida (X25519 + ML-KEM-768) em toda troca de chaves entre aparelhos e na parte do backup que a Frase de Recuperação abre.',
    postQuantumLimits:
      'Não cobre a camada DTLS do navegador sob essa troca, a oferta que inicia uma sincronização (só dados de rede, protegida por X25519 e uma chave do cofre), um cofre pareado antes da v1.0.0-rc.12 até ser refundado, as passkeys guardadas para sites (os algoritmos delas são dos sites), as assinaturas das lojas e do APK, nem os backups de uma Frase de Recuperação criada antes dessa proteção, até ela ser regenerada.',
  },
  keystore: {
    title: 'Desbloqueio por biometria',
    unlock: 'Desbloquear com biometria',
    reauth: 'Usar o desbloqueio por biometria',
    cancelled: 'O pedido de biometria foi fechado.',
    rejected: 'O desbloqueio por biometria não abriu este cofre. Use a senha.',
    unavailable:
      'Nenhuma biometria forte, como uma digital, está cadastrada neste celular, então o desbloqueio por biometria não funciona. Use a senha.',
    invalidated:
      'As biometrias cadastradas neste celular mudaram, então o desbloqueio por biometria não abre mais o cofre. Desbloqueie com a senha: o desbloqueio por biometria é então removido, e você pode configurá-lo de novo em Configurações.',
    removedInvalidated:
      'As biometrias cadastradas neste celular mudaram, então o desbloqueio por biometria foi removido. Use a senha e, se quiser, configure o desbloqueio por biometria de novo em Configurações.',
    intro:
      'O desbloqueio por biometria abre o cofre neste celular com uma biometria forte, como uma digital, no lugar da senha local. Cada desbloqueio a pede, e cadastrar uma biometria nova o desativa.',
    lostDevice:
      'Com o desbloqueio por biometria, quem estiver com este celular precisa apenas de uma biometria cadastrada para abrir o cofre, não da senha local. Cadastre só as suas biometrias.',
    password: 'Senha local',
    setUp: 'Configurar desbloqueio por biometria',
    settingUp: 'Configurando o desbloqueio por biometria…',
    on: 'O desbloqueio por biometria está configurado neste celular.',
    strongBox: 'A chave dele está no StrongBox, o chip de segurança separado do celular.',
    tee: 'A chave dele está no ambiente de execução confiável (TEE) do celular: este celular não tem StrongBox.',
    done: 'Desbloqueio por biometria configurado.',
    remove: 'Remover desbloqueio por biometria',
    removed: 'Desbloqueio por biometria removido.',
    setupCancelled: 'O pedido de biometria foi fechado, ou o cofre bloqueou. Nada foi configurado.',
    noBiometric:
      'O desbloqueio por biometria precisa de uma biometria forte, como uma digital, cadastrada neste celular. Cadastre uma nas configurações do Android e volte.',
    ready: 'Configure o desbloqueio por biometria para abrir o cofre sem digitar a senha local.',
    readyAction: 'Configurar desbloqueio por biometria',
  },
  versionLock: {
    title: 'A extensão mudou',
    intro:
      'Esta não é a versão que você confirmou por último. Nenhum cofre abre até você confirmar a que roda agora.',
    previous: 'Última confirmada',
    running: 'Rodando agora',
    unknown: 'Desconhecida: nada está registrado nesta instalação.',
    verify:
      'Compare este hash com o publicado no release. Uma versão alterada pode pular esta tela, então ela mostra o que mudou e não protege nada.',
    release: 'O release desta versão no GitHub',
    confirm: 'Confirmar esta versão',
  },
  popup: {
    locked: 'O BlindVault está bloqueado',
    lockedIntro:
      'O cofre abre numa aba fixada do navegador. Enquanto ela estiver aberta e desbloqueada, esta janela preenche e copia.',
    lockedClose: 'Fechar a aba do cofre também bloqueia.',
    open: 'Abrir o BlindVault',
    search: 'Buscar logins, cartões e identidades',
    none: 'Nada encontrado.',
    copyUsername: 'Copiar nome de usuário',
    copyPassword: 'Copiar senha',
    copyCode: 'Copiar código',
    copyNumber: 'Copiar número do cartão',
    copyCardholder: 'Copiar titular',
    copyExpiry: 'Copiar validade',
    copyCvv: 'Copiar código de segurança',
    copyFirstName: 'Copiar nome',
    copyLastName: 'Copiar sobrenome',
    copyEmail: 'Copiar e-mail',
    copyPhone: 'Copiar telefone',
    copyBirthDate: 'Copiar data de nascimento',
    copyAddress: 'Copiar endereço',
    copied:
      'Copiado. O BlindVault tenta limpar a área de transferência em {seconds} s; a limpeza não é garantida.',
    failed: 'O BlindVault não respondeu. Abra-o e tente de novo.',
    onPage: 'Nesta página',
    favorites: 'Favoritos',
    others: 'Outros logins',
    all: 'Todos os logins',
    allHint: 'só copiar',
    fill: 'Preencher',
    shortcut: 'preenche a página sem esta janela quando só um login corresponde a ela',
    noPage: 'Esta página não pode ser preenchida: só páginas https, e http em localhost, podem.',
    noMatch: 'Nenhum login corresponde a esta página.',
    noTarget: 'Esta página não tem campo que este login possa preencher.',
    cards: 'Cartões',
    ending: 'Final {digits}',
    cardTitle: 'Preencher este cartão em {site}?',
    cardIntro: 'A página recebe os dados do cartão. Confira se é o site que você quer.',
    cancel: 'Cancelar',
    noCardTarget: 'Esta página não tem campo que este cartão possa preencher.',
    identities: 'Identidades',
    noIdentityTarget: 'Esta página não tem campo que esta identidade possa preencher.',
    left: 'Não preenchido: {fields}. O campo da página não aceita o valor.',
    moved: 'A página mudou antes do preenchimento. Tente de novo.',
    saveLogin: 'Salvar este login',
    saveTitle: 'Salvar o login de {site}?',
    saveUpdates: 'Só a senha muda. A anterior continua no histórico do item.',
    notNow: 'Agora não',
    never: 'Não oferecer neste site',
    refusedFull:
      'A lista de sites sem oferta está cheia. Remova um em Configurações → Salvar logins.',
    saved: 'Login salvo.',
    updated: 'Senha atualizada.',
    noLogin: 'Esta página não tem senha digitada para salvar.',
    unclear: 'Esta página tem várias senhas, e não dá para saber qual é a nova.',
    alreadySaved: 'Este login já está no cofre.',
    saveFailed: 'O login não foi salvo. Tente de novo.',
  },
  confirm: {
    getTitle: 'Entrar com uma passkey',
    createTitle: 'Salvar uma passkey',
    site: 'Site',
    frame: 'Dentro de uma página de {origin}',
    rpId: 'Passkey de',
    user: 'Conta',
    choose: 'Escolha a passkey',
    none: 'O BlindVault não tem passkey de {rpId}.',
    saveIn: 'Salvar em',
    newItem: 'Um login novo',
    replaces:
      'O BlindVault já tem uma passkey desta conta. Confirmar a substitui, em todos os itens que a têm.',
    confirm: 'Confirmar',
    browser: 'Usar outro autenticador',
    cancel: 'Cancelar',
    lockedTitle: 'O BlindVault está bloqueado',
    locked: 'Desbloqueie para usar uma passkey. Depois, esta janela volta com o pedido.',
    unlock: 'Abrir e desbloquear',
    ended: 'Este pedido terminou.',
    close: 'Fechar',
    failed: 'O BlindVault não respondeu. Tente de novo.',
    notSavedTitle: 'Nada a salvar',
    saveReadOnly: 'O cofre está somente leitura por enquanto, então o login não pode ser salvo.',
    noVault:
      'O BlindVault deste celular não tem um cofre que possa abrir. Crie, restaure ou pareie um no app antes.',
    app: 'App',
    binding: 'Conferindo se {domain} vincula este app…',
    bound: '{domain} vincula este app.',
    unbound: '{app} não está vinculado a {domain}, então o BlindVault não entrega nada a ele.',
    unboundNone: 'O assetlinks.json do domínio não cita este app.',
    unboundRedirect:
      'O assetlinks.json do domínio é um redirecionamento, que o BlindVault não segue.',
    unboundNetwork: 'O BlindVault não conseguiu ler o assetlinks.json do domínio.',
    passwordTitle: 'Entrar com uma senha',
    search: 'Buscar logins',
    noLogins: 'Nenhum login com nome de usuário e senha corresponde.',
    fillTitle: 'Preencher um login',
    noFill: 'Nenhum login que possa preencher este formulário corresponde.',
    cardsTitle: 'Preencher um cartão',
    noCards: 'Nenhum cartão do cofre pode preencher este formulário.',
    cardIntroApp: 'O app recebe os dados do cartão. Confira se é o app que você quer.',
    staysEmpty: 'Fica vazio: {fields}. O campo não aceita o valor.',
    otherCard: 'Escolher outro cartão',
    identitiesTitle: 'Preencher uma identidade',
    noIdentities: 'Nenhuma identidade do cofre pode preencher este formulário.',
    passwordUnbound:
      '{app} não está vinculado aos endereços deste login ({domains}). Escolha outro login ou cancele.',
    passwordNoDomain:
      'Este login não tem endereço https a que um app possa se vincular. Escolha outro login.',
  },
  update: {
    title: 'Atualização disponível',
    later: 'Agora não',
    available: 'Há uma atualização disponível: versão {current} → {next}.',
    hash: 'SHA-256 do manifesto de assets:',
    verify: 'Compare este hash com o publicado na versão antes de atualizar.',
    note: 'Atualizar bloqueia o cofre e recarrega o app.',
    apply: 'Atualizar e bloquear',
  },
  changedWorker: {
    title: 'Service worker alterado',
    found:
      'O host serviu um service worker alterado, que pode substituir este app. O cofre foi bloqueado.',
    notes:
      'Uma versão que altera o service worker precisa dizer isso, e por quê, nas notas da versão. Não desbloqueie o cofre antes de verificar a versão fora do app: compare os arquivos servidos com o manifesto de assets publicado, ou recompile a partir do código-fonte.',
    continue: 'Verifiquei, continuar',
  },
  origin: {
    shared:
      'Esta cópia do BlindVault roda num subcaminho de um endereço github.io, que outros sites compartilham: eles podem ler e apagar os dados dela. Não guarde nada aqui; use uma cópia servida no próprio endereço.',
  },
  storage: {
    details: 'Detalhes',
    less: 'Menos',
    title: 'Este aparelho',
    kept: 'O navegador mantém o armazenamento deste cofre, mesmo quando falta espaço.',
    notKept:
      'O navegador pode apagar o armazenamento deste cofre quando faltar espaço. O armazenamento do navegador nunca é permanente: tenha um backup recente.',
    unknown: 'Este navegador não informa se mantém o armazenamento deste cofre.',
    usage:
      'Espaço usado pelo BlindVault neste aparelho: {used} de {quota} disponíveis ({percent}).',
    usageUnknown: 'Este navegador não informa quanto espaço o BlindVault usa.',
    usageTitle: 'Espaço usado pelo BlindVault',
    usageValue: '{used} de {quota} disponíveis ({percent})',
    lastBackup: 'Último backup',
    lastSync: 'Última sincronização',
    lastSyncWith: '{date}, com {name}',
    ask: 'Pedir ao navegador para manter o armazenamento',
    refused:
      'O navegador não aceitou manter o armazenamento. Os navegadores decidem isso por regras próprias, como um app instalado ou um site usado com frequência.',
    safariTab:
      'O Safari pode apagar este cofre depois de sete dias de uso do Safari sem abrir o BlindVault. Instale o app (Compartilhar → Adicionar à Tela de Início no iPhone e no iPad, Arquivo → Adicionar ao Dock no Mac) e passe o cofre para ele: instalar não leva este cofre junto, então pareie o app instalado com esta aba ou restaure um backup nele.',
    safariTabNoVault:
      'O Safari pode apagar o que você criar nesta aba depois de sete dias de uso do Safari sem abrir o BlindVault. Instale o app (Compartilhar → Adicionar à Tela de Início no iPhone e no iPad, Arquivo → Adicionar ao Dock no Mac) e comece por lá: o app instalado não compartilha o armazenamento desta aba.',
    notKeptOnly:
      'O navegador pode apagar o armazenamento deste cofre, e este é o único aparelho do cofre: se isso acontecer, só um backup e a Frase de Recuperação trazem o cofre de volta. Faça um backup e pareie outro aparelho.',
    nearlyFull:
      'O espaço neste aparelho está quase cheio: o BlindVault usa {percent} do que o navegador permite. Libere espaço, ou o navegador pode recusar salvar alterações.',
    androidKept:
      'O cofre fica nos dados do app: só some se o app for desinstalado ou se os dados dele forem apagados. Tenha um backup recente.',
    androidNotKeptOnly:
      'Este é o único aparelho do cofre: se o app for desinstalado ou os dados dele forem apagados, só um backup e a Frase de Recuperação trazem o cofre de volta. Faça um backup e pareie outro aparelho.',
    androidNearlyFull:
      'O espaço neste aparelho está quase cheio: o BlindVault usa {percent} do que o app pode usar. Libere espaço, ou o app pode não conseguir salvar alterações.',
  },
  framed: {
    title: 'Abra numa aba própria',
    body: 'O BlindVault não abre dentro de outra página, que poderia esconder ou imitar partes dele.',
    open: 'Abrir o BlindVault numa aba própria',
  },
  start: {
    starting: 'Abrindo…',
    incomplete:
      'Parte do app não carregou, então o cofre continua fechado. Recarregue para tentar de novo.',
    busy: 'O BlindVault está ocupado em outra janela. Termine lá e tente de novo.',
    elsewhere: 'O BlindVault está aberto em outra janela.',
    takeOver: 'Usar aqui',
    takeOverNote: 'Isso bloqueia o cofre na outra janela.',
    updateRequired:
      'Este cofre foi gravado por uma versão mais nova do BlindVault. Atualize o app para abri-lo.',
    corrupt: 'A Configuração Local deste cofre não pode ser lida.',
    unsupported: 'Este navegador não tem IndexedDB ou Web Locks, de que o BlindVault precisa.',
    chooseIntro:
      'O BlindVault não tem conta nem servidor: seu cofre existe só nos seus aparelhos e nos seus backups.',
    noReset:
      'Ninguém, nem o BlindVault, consegue redefinir sua senha local ou recuperar seu cofre por você.',
    recoveryOnly: 'Sua Frase de Recuperação e um backup são o único jeito de recuperar o cofre.',
    extensionHeadline: 'Esta extensão é um aparelho a mais do seu cofre',
    extensionIntro:
      'Ela guarda a própria cópia, separada do app BlindVault, mesmo no mesmo navegador.',
    extension: 'Extensão',
    extensionApp: 'App',
    extensionPairs: 'parear',
    extensionSync:
      'Itens criados nos outros aparelhos só aparecem aqui depois de uma sincronização.',
    extensionVersionLock:
      'Cada atualização mostra a versão e o hash dos arquivos, e nenhum cofre abre até você confirmar.',
    extensionPair: 'Usar o cofre de outro aparelho',
    extensionPairNote:
      'Se você já usa o BlindVault. No mesmo computador, os códigos vão por copiar e colar.',
    extensionTab:
      'Esta aba vai guardar o cofre aberto. Ela fica fixada no navegador, e fechá-la bloqueia o cofre.',
    extensionBuild: 'v{version}, hash {hash}…',
    androidDevice:
      'Este app é um aparelho à parte do seu cofre, com cópia própria, separada do BlindVault no seu navegador.',
    androidPair: 'Pareie-o com o app BlindVault no seu navegador ou outro aparelho do seu cofre.',
    androidSync: 'Ele só vê itens criados nos seus outros aparelhos depois de uma sincronização.',
    create: 'Criar um cofre novo',
    pair: 'Parear com um aparelho existente',
    restore: 'Restaurar de um backup',
    headline: 'Seu cofre de senhas fica nos seus aparelhos. Só neles.',
    chooseTitle: 'Como você quer começar?',
    createNote: 'Primeira vez no BlindVault.',
    pairNote: 'O aparelho que já tem o cofre entrega uma cópia para este. É o pareamento.',
    restoreNote: 'Abra um arquivo .bvault com a Frase de Recuperação ou a senha de exportação.',
    computer: 'Computador',
    phone: 'Celular',
    backup: 'Backup',
    installTitle: 'Instale o BlindVault primeiro',
    installWhy:
      'No Safari, o app instalado não compartilha o armazenamento desta aba: um cofre criado aqui fica nesta aba, e o Safari pode apagá-lo depois de sete dias de uso do Safari sem abrir o BlindVault.',
    installHow:
      'Compartilhar → Adicionar à Tela de Início no iPhone e no iPad, Arquivo → Adicionar ao Dock no Mac. Depois abra o BlindVault por lá.',
    continueTab: 'Continuar nesta aba',
  },
  wizard: {
    step: 'Passo {n} de {total}: {name}',
    other: 'No outro aparelho',
    cancel: 'Cancelar',
    advanced: 'Opções de conexão',
    whatToDo: 'O que fazer',
    codes:
      'Um aparelho mostra um código e o outro o escaneia ou cola; a resposta volta do mesmo jeito.',
    sas: 'Os mesmos seis dígitos aparecem lá: responda nos dois aparelhos.',
    chooseFile: 'Escolher um arquivo',
    change: 'Trocar',
    drop: 'ou solte aqui · {types}',
    continue: 'Continuar',
    close: 'Fechar',
    roleQuestion: 'Qual papel este aparelho faz?',
    roleRead: 'Ler o código do outro',
    roleReadHint: 'Use a câmera deste aparelho na tela do outro, ou cole o texto.',
    roleShow: 'Mostrar meu código',
    roleShowHint: 'O outro aparelho lê esta tela.',
    roleDiffer: 'Escolha uma opção diferente em cada aparelho. Tanto faz qual.',
    yourCode: 'Seu código',
    yourAnswer: 'Sua resposta',
  },
  pairing: {
    title: 'Parear aparelho',
    intro:
      'O outro aparelho recebe este cofre inteiro. Nele, abra o BlindVault e escolha “Parear com um aparelho existente”.',
    start: 'Parear aparelho',
    prepareTitle: 'Parear um aparelho novo',
    auth: 'O aparelho novo vai receber uma cópia completa deste cofre, com a Chave Mestra, para sempre. Por isso, confirme que é você.',
    password: 'Senha local',
    begin: 'Continuar',
    passkey: 'Usar a passkey de desbloqueio',
    wrong: 'Essa senha não desbloqueia este cofre.',
    passkeyCancelled: 'O pedido da passkey de desbloqueio foi fechado. Nada foi iniciado.',
    passkeyFailed: 'A passkey de desbloqueio não abriu este cofre. Use a senha.',
    unavailable: 'Este navegador não consegue parear: ele não oferece WebRTC.',
    readOnly:
      'O relógio do aparelho voltou, então o cofre está somente leitura: o pareamento volta quando a escrita voltar.',
    retired: 'Este aparelho foi aposentado: ele não pode parear outro aparelho.',
    corrupt:
      'Este aparelho tem um registro que não consegue ler: parear o passaria adiante. Refunde o cofre ou restaure um backup.',
    sameNetwork: 'Somente na mesma rede (sem servidor STUN)',
    sameNetworkHint:
      'Os dois aparelhos precisam então estar na mesma rede. Sem isso, um servidor STUN ({hosts}) vê o endereço público deste aparelho.',
    preparing: 'Preparando a conexão…',
    offerIntro:
      'Escaneie este código com o outro aparelho, na tela de pareamento dele, ou copie o texto para ele. Depois escaneie ou cole a resposta dele abaixo.',
    offerLabel: 'Texto de pareamento deste aparelho',
    qrLabel: 'Código deste aparelho, para o outro aparelho escanear',
    codesTitle: 'Troquem os códigos',
    inviteBadge: '1. Código de convite',
    answerBadge: '2. Código de resposta',
    inviteHint: 'Aponte a câmera do aparelho novo para este código.',
    answerHint: 'Depois, o aparelho novo mostra uma resposta. Leia aqui.',
    waitingAnswer: 'Aguardando o código de resposta…',
    inviteChannel:
      'Quem vê o código de convite descobre só os endereços de rede deste aparelho. O número do passo 3 protege o pareamento.',
    copy: 'Copiar como texto',
    copied: 'Copiado',
    showText: 'Ver o texto',
    paste: 'Colar',
    cameraOff: 'Câmera desligada',
    channel:
      'Quem vir este código, ou o que levar este texto, uma mensagem ou um e-mail, vê os endereços de rede deste aparelho. Mais nada: os números comparados em seguida protegem o pareamento.',
    scan: 'Ler com a câmera',
    scanStop: 'Parar a câmera',
    scanning: 'Aponte a câmera para o código que o outro aparelho mostra.',
    noCamera: 'Este aparelho não tem câmera: cole o texto.',
    cameraDenied: 'A câmera foi negada: permita nas configurações do navegador ou cole o texto.',
    cameraFailed: 'A câmera não iniciou: cole o texto.',
    readerFailed: 'O leitor de código não carregou: cole o texto.',
    leaving:
      'Sair do BlindVault para copiar ou colar conta como ocultá-lo: se ele ficar oculto por {seconds} segundos, o pareamento termina.',
    leavingImmediate:
      'Este cofre bloqueia assim que o BlindVault fica oculto, o que termina o pareamento: copie e cole sem sair do app, ou mude o bloqueio do app oculto em Configurações → Bloqueio.',
    answerPaste: 'Resposta do outro aparelho',
    connect: 'Conectar',
    connecting: 'Conectando…',
    sasTitle: 'Os números são iguais?',
    sasQuestion: 'Os dois aparelhos mostram um número agora: compare dígito por dígito.',
    sasNote:
      'Nada é enviado até você confirmar nos dois aparelhos. Se forem diferentes, alguém pode ter mudado os códigos no caminho: cancele e pareie de novo, levando os códigos por outro meio.',
    match: 'Sim, é o mesmo',
    differ: 'Não, é diferente',
    waiting: 'Aguardando o outro aparelho…',
    sending: 'Enviando o cofre…',
    done: '{name} tem o cofre agora',
    doneIntro:
      'Este cofre está em {n} aparelhos. Para trocar alterações depois, abra Aparelhos e use Sincronizar ao lado dele.',
    finish: 'Concluir',
    readmit:
      'Os outros aparelhos deste cofre ainda não conhecem este aparelho nem {name}: reconecte este aparelho com um deles, para que possam sincronizar com os dois.',
    close: 'Fechar',
    again: 'Começar de novo',
    steps: {
      auth: 'Preparar',
      codes: 'Trocar códigos',
      sas: 'Conferir número',
      done: 'Pronto',
    },
    otherFirst: 'Enquanto isso, no aparelho novo',
    otherNext: 'No aparelho novo',
    other: {
      auth: [
        'Abra o BlindVault.',
        'Escolha “Parear com um aparelho existente”.',
        'Crie a senha local dele.',
      ],
      codes: [
        'Ele lê o código de convite.',
        'Ele mostra o código de resposta.',
        'Você lê a resposta aqui.',
      ],
      sas: ['O mesmo número aparece lá.', 'Responda nos dois aparelhos.'],
    },
    errors: {
      title: 'O pareamento parou',
      sasTitle: 'O pareamento parou e nada foi enviado',
      sasWhy:
        'Os números eram diferentes nos dois aparelhos. Alguém pode ter mudado os códigos no caminho.',
      sasDo:
        'Comece de novo e leve os códigos por outro meio. O mais seguro é ler o QR direto na tela do outro aparelho.',
      timeTitle: 'O pareamento expirou',
      timeDo:
        'Para copiar e colar os códigos, volte ao app logo. Se o cofre bloqueia assim que o app sai da tela, ajuste em Configurações, Bloqueio.',
      openLocking: 'Abrir Bloqueio',
      vaultTitle: 'Esse aparelho já tem um cofre',
      vaultWhy:
        'O código veio de um aparelho que já guarda um cofre. Pareamento é só para aparelhos sem cofre.',
      vaultDo:
        'Se for o mesmo cofre, cancele e escolha Reconectar nos dois aparelhos. Se for outro cofre e você quiser trocá-lo por este, bloqueie lá e escolha substituir pareando.',
      goReadmit: 'Ir para Reconectar',
    },
    pasteInvalid: 'Isto não é um texto de pareamento do BlindVault. Copie-o de novo, inteiro.',
    pasteVersion: 'Este texto vem de outra versão do BlindVault: atualize os dois aparelhos.',
    pasteWrongSession: 'Esta resposta é de outro pareamento: cole a resposta ao texto acima.',
    pasteOutdated:
      'O outro aparelho roda um BlindVault que não comporta este cofre: atualize o app nele e pareie de novo.',
    pastePeerHoldsVault:
      'Esse aparelho já tem um cofre: para reconectá-lo, cancele aqui e escolha “Reconectar um aparelho” nos dois aparelhos.',
    pastePeerNoVault:
      'Este texto vem de um aparelho sem cofre: comece o pareamento no aparelho que tem o cofre.',
    failed: {
      cancelled: 'O pareamento foi cancelado neste aparelho.',
      cancelledRemote: 'O pareamento foi cancelado no outro aparelho.',
      sasMismatch:
        'Os números são diferentes, então o pareamento parou e nada foi enviado. Alguém pode ter alterado os textos no caminho: pareie de novo e leve-os por outro meio.',
      locked:
        'Um cofre bloqueou, ou o BlindVault ficou oculto por tempo demais, então o pareamento parou.',
      expired: 'O pareamento demorou demais e expirou.',
      retiredPeer:
        'O aparelho que tem o cofre foi aposentado, então nenhum aparelho pode entrar por ele: pareie com outro aparelho do cofre.',
      differentVaults: 'Os dois aparelhos têm cofres diferentes.',
      unsupportedFormat:
        'O cofre tem registros que este BlindVault não consegue ler: atualize o app no outro aparelho e pareie de novo.',
      verificationFailed:
        'Um registro falhou na verificação, então o pareamento parou e o outro aparelho não guardou nada.',
      version: 'Os aparelhos rodam versões do BlindVault que não pareiam: atualize os dois.',
      protocolError: 'O outro aparelho enviou algo inesperado, então o pareamento parou.',
      closed: 'A conexão fechou, então o pareamento parou.',
    },
  },
  stun: {
    open: 'Servidores STUN',
    title: 'Servidores STUN',
    intro:
      'A menos que somente a mesma rede seja escolhida, este aparelho pede a esses servidores STUN o seu endereço público. Cada um vê esse endereço, e nada do cofre.',
    footnote: 'Os padrões são Google e Cloudflare. No máximo 8 servidores STUN. TURN não é usado.',
    label: 'Servidores STUN, um por linha, como stun:stun.example.org:3478',
    save: 'Salvar',
    cancel: 'Cancelar',
    reset: 'Restaurar os padrões',
    unreadable:
      'A lista de STUN guardada neste aparelho não pode ser lida, então nenhum servidor STUN é usado e os dois aparelhos precisam estar na mesma rede: corrija a lista ou restaure os padrões.',
    notSaved: 'Este navegador não salvou a lista.',
    problems: {
      scheme:
        '“{url}” não é um servidor STUN: escreva stun:host ou stun:host:porta. TURN não é usado.',
      query: '“{url}”: nada depois de “?” é aceito.',
      host: '“{url}” não tem um nome de host ou endereço válido. Escreva um endereço IPv6 entre colchetes.',
      port: '“{url}” tem uma porta fora de 1 a 65535.',
      tooLong: '“{url}” tem mais de 255 caracteres.',
      empty: 'Informe pelo menos um servidor STUN, ou escolha somente a mesma rede.',
      tooMany: 'No máximo 8 servidores STUN.',
    },
  },
  relay: {
    title: 'Sincronização automática',
    intro:
      'Com a sincronização automática ligada, este aparelho sincroniza com todo outro aparelho do cofre aberto ao mesmo tempo, por esses relays, sem trocar código. Cada relay vê o endereço deste aparelho e um tópico fixo do cofre, e nada do cofre.',
    switch: 'Sincronização automática neste aparelho',
    nostr: 'Relays Nostr, um por linha, como wss://relay.example.org/',
    mqtt: 'Brokers MQTT, um por linha, como wss://broker.example.org/mqtt',
    footnote:
      'Desligada por padrão. O BlindVault não mantém relay: use públicos ou os seus. No máximo 8 relays. Cada aparelho guarda os seus.',
    save: 'Salvar',
    cancel: 'Cancelar',
    notSaved: 'Os relays não foram salvos.',
    test: 'Testar relays',
    testing: 'Testando…',
    testNote:
      'Testar relays conecta agora a cada endereço, num tópico aleatório, e envia bytes aleatórios: nada do cofre. Salvar não depende de teste.',
    results: {
      testing: 'Testando…',
      works: 'Funciona: aceitou a assinatura e devolveu o teste.',
      unreachable: 'Não conectou.',
      noSubscription: 'Conectou, mas não aceitou a assinatura.',
      refused: 'Recusou o teste. O relay diz: “{reason}”',
      refusedSilent: 'Recusou o teste.',
      noEcho: 'Aceitou a assinatura, mas não devolveu o teste em 10 segundos.',
    },
    problems: {
      tooLong: '“{url}” tem mais de 256 caracteres.',
      fragment: '“{url}”: nada depois de “#” é aceito.',
      notUrl: '“{url}” não é um URL: escreva wss://host/ ou wss://host/caminho.',
      scheme: '“{url}” não é um relay: escreva um endereço wss://.',
      credentials: '“{url}”: usuário ou senha não são aceitos.',
      form: '“{url}” não é um endereço válido.',
      duplicate: '“{url}” está nas duas listas: um relay é Nostr ou MQTT.',
      empty: 'Informe pelo menos um relay, ou desligue a sincronização automática.',
      tooMany: 'No máximo 8 relays.',
    },
  },
  join: {
    title: 'Receber um cofre de outro aparelho',
    intro: 'Primeiro, crie a senha local que vai abrir o cofre neste aparelho.',
    submit: 'Continuar',
    scanIntro:
      'Aponte a câmera deste aparelho para o código que o outro mostra, ou cole o texto dele.',
    offerPaste: 'Texto do convite, copiado do outro aparelho',
    next: 'Mostrar minha resposta',
    inviteRead: '1. Código de convite lido',
    answerIntro: 'Mostre esta tela ao outro aparelho, que lê o código com a câmera dele.',
    answerLabel: 'Resposta deste aparelho',
    waitingConnection: 'Aguardando o outro aparelho ler…',
    invitePasted: '1. Código de convite colado',
    answerPasteIntro: 'Cole este texto no app, no campo de resposta.',
    waitingApp: 'Aguardando o app se conectar…',
    receiving: 'Recebendo o cofre…',
    steps: {
      prepare: 'Preparar',
      codes: 'Trocar códigos',
      sas: 'Conferir número',
      done: 'Pronto',
    },
    other: {
      prepare: 'No aparelho que tem o cofre: Aparelhos, depois Parear aparelho.',
      codes: 'Ele mostra o código de convite: leia aqui, depois ele lê a sua resposta.',
    },
  },
  readmission: {
    title: 'Reconectar um aparelho',
    intro:
      'Dois aparelhos deste cofre passam a se conhecer e mesclam tudo o que têm, nos dois sentidos: um aparelho restaurado de um backup fica registrado, e dois aparelhos que nunca sincronizaram se encontram. Nenhuma chave sai de nenhum dos dois.',
    start: 'Reconectar um aparelho',
    how: 'No outro aparelho, abra também Aparelhos → “Reconectar um aparelho”. Um aparelho mostra o texto dele primeiro; o outro o cola.',
    steps: {
      role: 'Escolher papel',
      codes: 'Trocar os códigos',
      sas: 'Conferir o número',
      done: 'Pronto',
    },
    otherDone: 'Ele mostra a reconexão concluída.',
    readOnly:
      'O relógio do aparelho voltou, então o cofre está somente leitura: a reconexão volta quando a escrita voltar.',
    retired:
      'Este aparelho foi aposentado: ele não pode ser reconectado. Substitua-o por pareamento para sincronizar.',
    corrupt:
      'Este aparelho tem um registro que não consegue ler: a reconexão o passaria adiante. Refunde o cofre ou restaure um backup.',
    offerIntro:
      'Mostre esta tela ao outro aparelho, que lê o código na tela de reconexão dele, ou copie o texto para ele.',
    answerPaste: 'Resposta do outro aparelho',
    answerHint: 'Leia a resposta que o outro aparelho mostra, ou cole o texto dela.',
    theirCode: 'Código do outro aparelho',
    codeRead: 'Código do outro aparelho lido',
    waitingAnswer: 'Aguardando a resposta do outro aparelho…',
    scanIntro:
      'Escaneie o código que o outro aparelho mostra, ou cole aqui o texto de reconexão dele.',
    offerPaste: 'Texto de reconexão do outro aparelho',
    answerIntro:
      'Mostre este código ao outro aparelho, que o escaneia abaixo do dele, ou copie esta resposta de volta para ele.',
    merging: 'Mesclando os registros dos dois aparelhos…',
    done: 'Reconectado com {name}',
    doneIntro: 'Os dois aparelhos se conhecem e têm os mesmos registros.',
    notCommitted:
      'Este aparelho mesclou, mas o outro pode não ter terminado: confira nele. Reconectar de novo é seguro.',
    rejected:
      'Registros do outro aparelho rejeitados e não mesclados ({n}): {records}. O resto foi mesclado.',
    rejectedNoKey: 'um registro que não decodifica',
    rejectedReasons: {
      'verification-failed': 'não verifica',
      'future-clock': 'com data à frente do relógio deste aparelho',
      'immutable-record': 'uma cópia alterada de um registro que nunca muda',
      'unsupported-format': 'de uma versão mais nova do BlindVault: atualize este aparelho',
    },
    pastePeerNoVault:
      'Este texto vem de um aparelho sem cofre: pareie-o em vez disso, com “Parear aparelho”.',
    failed: {
      cancelled: 'A reconexão foi cancelada neste aparelho.',
      cancelledRemote: 'A reconexão foi cancelada no outro aparelho.',
      sasMismatch:
        'Os números são diferentes, então a reconexão parou e nada foi enviado. Alguém pode ter alterado os textos no caminho: comece de novo e leve-os por outro meio.',
      locked:
        'Um cofre bloqueou, ou o BlindVault ficou oculto por tempo demais, então a reconexão parou.',
      expired: 'A reconexão demorou demais e expirou.',
      retiredPeer:
        'Um dos dois aparelhos foi aposentado, então a reconexão parou: reconecte com outro aparelho do cofre.',
      differentVaults:
        'Os dois aparelhos têm cofres diferentes, e nada foi escrito. Para que um deles tenha este cofre, bloqueie-o e escolha “Substituir por pareamento com outro aparelho…” na tela de desbloqueio dele.',
      unsupportedFormat:
        'O outro aparelho tem registros que este BlindVault não consegue ler: atualize o app neste aparelho e reconecte de novo.',
      unsupportedFormatRemote:
        'Este aparelho tem registros que o BlindVault do outro aparelho não consegue ler: atualize o app nele e reconecte de novo.',
      verificationFailed:
        'Um registro guardado falhou na verificação, então a reconexão parou antes da mesclagem.',
      version: 'Os aparelhos rodam versões do BlindVault que não reconectam: atualize os dois.',
      protocolError: 'O outro aparelho enviou algo inesperado, então a reconexão parou.',
      closed: 'A conexão fechou, então a reconexão parou.',
    },
  },
  sync: {
    start: 'Sincronizar',
    title: 'Sincronizar com {name}',
    notifyTitle: 'Avisar {name} que foi aposentado',
    notifyHow:
      'Em {name}, abra Aparelhos e escolha “Sincronizar” ao lado deste aparelho. Este aparelho envia a {name} só o Registro de aparelho dele, marcado como aposentado, e a sincronização termina: {name} então mostra que foi aposentado e para de sincronizar.',
    how: 'Em {name}, abra também Aparelhos e escolha “Sincronizar” ao lado deste aparelho. Um aparelho mostra o código dele primeiro; o outro o escaneia ou cola.',
    liveNote:
      'Depois da troca de códigos, a sincronização fica ao vivo enquanto o BlindVault estiver aberto nos dois.',
    steps: {
      role: 'Escolher papel',
      codes: 'Trocar os códigos',
      sync: 'Sincronizar',
    },
    other: {
      sync: '{name} troca os registros dele com este aparelho e mostra a sincronização concluída.',
    },
    unavailable: 'Este navegador não consegue sincronizar: ele não oferece WebRTC.',
    refused: {
      unregistered:
        'Este aparelho ainda não tem o próprio Registro de aparelho: reconecte-o antes com outro aparelho deste cofre.',
      retired:
        'Este aparelho foi aposentado: ele não pode sincronizar. Substitua-o por pareamento.',
      'unknown-peer':
        'Este aparelho não conhece {name}: sincronize antes com o aparelho que o pareou.',
      'retired-peer': '{name} foi aposentado: ele não pode sincronizar.',
      'not-retired': '{name} não está aposentado.',
    },
    offerIntro:
      'Mostre esta tela a {name}, que lê o código na tela de sincronização dele, ou copie o texto para ele.',
    offerLabel: 'Texto de sincronização deste aparelho',
    answerPaste: 'Resposta de {name}',
    answerHint: 'Leia a resposta que {name} mostra, ou cole o texto dela.',
    theirCode: 'Código de {name}',
    codeRead: 'Código de {name} lido',
    waitingAnswer: 'Aguardando a resposta de {name}…',
    connect: 'Conectar',
    scanIntro: 'Escaneie o código que {name} mostra, ou cole aqui o texto de sincronização dele.',
    offerPaste: 'Texto de sincronização de {name}',
    next: 'Mostrar minha resposta',
    answerIntro:
      'Mostre este código a {name}, que o escaneia abaixo do dele, ou copie esta resposta de volta para ele.',
    answerLabel: 'Resposta deste aparelho',
    channel:
      'Este código é cifrado para {name}: quem o vê, ou o que leva o texto, só fica sabendo que um código foi enviado.',
    waiting: 'Esperando a conexão…',
    preparing: 'Preparando a conexão…',
    connecting: 'Conectando…',
    connected: 'Conectado a {name}, com a identidade verificada. Trocando registros…',
    synced: 'Sincronizado com {name}',
    syncedIntro:
      'Cada aparelho agora tem o que o outro tinha. Enquanto esta sincronização ficar aberta, uma alteração feita num aparelho chega ao outro na hora, em qualquer parte do cofre.',
    liveBadge: 'Ao vivo',
    liveVerified: 'Conectado, identidade verificada.',
    live: 'Sincronização ao vivo com {name}: as alterações feitas aqui chegam a ele na hora.',
    liveNotices: 'A sincronização trouxe avisos: abra Aparelhos para lê-los.',
    close: 'Fechar',
    keepLive: 'Fechar e manter ao vivo',
    endLive: 'Encerrar a sincronização',
    again: 'Começar de novo',
    leaving:
      'Sair do BlindVault para copiar ou colar conta como ocultá-lo: se ele ficar oculto por {seconds} segundos, a sincronização termina.',
    leavingImmediate:
      'Este cofre bloqueia assim que o BlindVault fica oculto, o que encerra a sincronização: copie e cole sem sair do app, ou mude o bloqueio do app oculto em Configurações → Bloqueio.',
    paste: {
      malformed:
        'Este não é um texto de sincronização do BlindVault inteiro. Copie-o de novo, inteiro.',
      version: 'Este texto vem de outra versão do BlindVault: atualize os dois aparelhos.',
      'not-from-peer':
        'Este código não é de {name} para este aparelho: confira se cada aparelho escolheu o outro.',
    },
    failed: {
      expired: 'A sincronização demorou demais e expirou.',
      closed: 'A conexão fechou, então a sincronização parou.',
      error: 'Não foi possível montar a conexão, então a sincronização parou.',
      unverified:
        'Este aparelho não conseguiu verificar {name}, então a sincronização parou. Gere um novo código nos dois aparelhos.',
      ended: '{name} encerrou a sincronização.',
      locked: '{name} bloqueou o cofre, então a sincronização parou.',
      version:
        '{name} usa outra versão do BlindVault, então a sincronização parou: atualize os dois aparelhos.',
      'protocol-error':
        '{name} enviou algo que este aparelho não espera, então a sincronização parou. Atualize os dois aparelhos e tente de novo.',
      'retired-peer':
        '{name} está aposentado: este aparelho o avisou e não enviou mais nada, e a sincronização terminou.',
      retired:
        'Este aparelho foi aposentado em outro aparelho, e {name} repassou isso, então a sincronização terminou. Este aparelho não pode mais sincronizar.',
      'verification-failed':
        'O registro de {name} neste aparelho falhou na verificação, então nada foi enviado e a sincronização parou.',
      'send-failed':
        'Um registro deste aparelho, {record}, falhou na verificação, então a sincronização parou antes de enviá-lo. Nada foi mesclado.',
      'peer-verification-failed':
        'Um registro em {name} falhou na verificação, então a sincronização parou: {name} diz qual. Nada foi mesclado.',
    },
  },
  crash: {
    title: 'Algo deu errado',
    text: 'O BlindVault encontrou um erro inesperado e bloqueou o cofre. Nada do que foi salvo se perdeu: continua neste aparelho.',
  },
  ready: {
    title: 'Cofre pronto',
    intro: 'Seu cofre está neste aparelho. Antes de começar:',
    passkey: 'Configure uma passkey de desbloqueio para abrir o cofre sem digitar a senha local.',
    passkeyAction: 'Configurar uma passkey de desbloqueio',
    phrase: 'Frase de Recuperação anotada: guarde o papel em um lugar seguro.',
    importAction: 'Importar de outro gerenciador de senhas',
    checkPhrase:
      'Este cofre foi restaurado com uma senha de exportação: confira se a sua Frase de Recuperação ainda o abre.',
    checkPhraseAction: 'Conferir a Frase de Recuperação',
    readmitAction: 'Ver os aparelhos',
    pair: 'Pareie outro aparelho, para que o cofre tenha uma segunda cópia com a qual você possa sincronizar.',
    pairAction: 'Parear aparelho',
    backup:
      'Faça um backup e guarde-o fora deste aparelho: com a Frase de Recuperação, ele traz o cofre de volta se este aparelho for perdido.',
    backupAction: 'Fazer backup',
    done: 'Feito',
    open: 'Abrir o cofre',
    receivedTitle: 'Cofre recebido',
    receivedIntro: 'Ele abre com a senha local que você criou neste aparelho.',
    passkeyCardTitle: 'Desbloquear sem digitar a senha',
    passkeyCard: 'Configure uma passkey de desbloqueio, com a biometria ou o PIN do aparelho.',
    passkeySetUp: 'Configurar a passkey',
  },
  restore: {
    steps: { file: 'Escolher o backup', secret: 'Abrir o backup', password: 'Criar a senha local' },
    title: 'Restaurar de um backup',
    intro:
      'Escolha um arquivo .bvault. Ele abre com a Frase de Recuperação, ou com a senha de exportação, se tiver uma.',
    file: 'Arquivo de backup',
    notBackup: 'Este arquivo não é um backup do BlindVault.',
    newerVersion:
      'Este backup foi feito por uma versão mais nova do BlindVault. Atualize o app para restaurá-lo.',
    malformed: 'Este backup está danificado: o cabeçalho não pode ser lido.',
    header:
      'A Frase de Recuperação dele, {id}, foi criada em {date}. Não verificado até o backup abrir.',
    method: 'Abrir com',
    byPhrase: 'Frase de Recuperação',
    byPassword: 'Senha de exportação',
    phrase: 'Suas 24 palavras',
    password: 'Senha de exportação',
    open: 'Abrir o backup',
    opening: 'Abrindo o backup…',
    wrongPhrase: 'O backup não abriu com esta Frase de Recuperação.',
    wrongPassword: 'O backup não abriu com esta senha de exportação.',
    noPasswordKeyslot: 'Este backup não tem senha de exportação: use a Frase de Recuperação.',
    kdfFailed:
      'Este aparelho não conseguiu derivar a chave da senha de exportação, talvez por falta de memória. Use a Frase de Recuperação.',
    openFailed: 'O backup não abriu por um erro inesperado. Tente de novo.',
    corrupt: 'Este backup está danificado ou incompleto. Ele não pode ser restaurado.',
    corruptRecord:
      'Este backup contém um registro que não verifica: {type} {id}. Ele não pode ser restaurado.',
    corruptUnnamed: 'Este backup contém um registro ilegível. Ele não pode ser restaurado.',
    inconsistent:
      'Este backup não confere com a própria Frase de Recuperação. Ele não pode ser restaurado.',
    opened: 'Backup feito em {date}, verificado.',
    passwordIntro:
      'Escolha a senha local deste aparelho. Ela não é a senha de exportação e não fica no backup.',
    local: 'Senha local',
    confirm: 'Repita a senha',
    submit: 'Restaurar',
    restoring: 'Restaurando o cofre…',
    locked: 'A restauração parou antes de salvar qualquer coisa. Abra o arquivo de novo.',
    checkPhrase:
      'Este cofre foi restaurado com uma senha de exportação. Em Configurações, confira se a sua Frase de Recuperação ainda o abre.',
    dismiss: 'Dispensar',
    readmit:
      'Este aparelho foi restaurado de um backup e não está registrado: até que outro aparelho do cofre o reconecte, ele troca dados com eles só por backups. A tela Aparelhos lista esses aparelhos.',
    openSettings: 'Abrir Configurações',
    blobsStopped:
      'O arquivo de backup mudou ou não pôde ser lido enquanto os anexos eram copiados. Os registros foram salvos; os anexos não copiados esperam uma sincronização com um aparelho que os tenha.',
    blobsMissing:
      'O backup não tem os anexos de: {titles}. Eles esperam uma sincronização com um aparelho que os tenha.',
  },
  reset: {
    steps: { phrase: 'Digitar a Frase de Recuperação', password: 'Escolher a nova senha' },
    forgot: 'Esqueceu a senha?',
    forgotNote: 'Defina outra com a Frase de Recuperação.',
    count: '{n} de 24 palavras',
    title: 'Redefinir a senha local',
    intro:
      'A sua Frase de Recuperação define uma nova senha local neste aparelho, mantendo tudo o que o cofre guarda aqui.',
    hint: 'Use a frase que este aparelho conhece: se ela foi regenerada em outro aparelho e este não sincronizou desde então, é a antiga.',
    next: 'Avançar',
    passwordIntro: 'Agora escolha a nova senha local deste aparelho.',
    submit: 'Redefinir a senha',
    working: 'Redefinindo a senha…',
    wrongPhrase: 'Esta frase não abre o Envelope de Recuperação deste cofre.',
    masterKey:
      'Esta frase abre o Envelope de Recuperação guardado aqui, mas não este cofre: o armazenamento está danificado, ou alguém com a Chave Mestra o alterou. Substitua o cofre por um backup.',
    noEnvelope: 'Este cofre não tem Envelope de Recuperação para abrir. Substitua-o por um backup.',
    locked: 'A redefinição parou antes de salvar qualquer coisa. Tente de novo.',
  },
  replace: {
    choose: 'Substituir por um backup…',
    chooseNote: 'O cofre deste aparelho é trocado pelo do arquivo.',
    title: 'Substituir este cofre por um backup',
    warning:
      'O cofre deste aparelho é apagado e substituído pelo backup, seja ele deste cofre ou de outro. As alterações que só existem neste aparelho se perdem. Se você ainda consegue desbloquear o cofre, faça um backup antes, em Configurações.',
    retire:
      'Depois, aposente o Registro de aparelho deste aparelho a partir de outro aparelho do cofre substituído: até lá, eles continuam a oferecê-lo para sincronizar. O nome dele não pode ser mostrado com o cofre bloqueado.',
    pairChoose: 'Substituir por pareamento com outro aparelho…',
    pairChooseNote: 'Recebe o cofre de outro aparelho seu.',
    pairTitle: 'Substituir este cofre por pareamento',
    pairWarning:
      'O cofre deste aparelho é apagado e substituído pelo cofre do aparelho com que você parear, seja ele este cofre ou outro. As alterações que só existem neste aparelho se perdem. Se você ainda consegue desbloquear o cofre, faça um backup antes, em Configurações.',
    understand: 'Entendo que o cofre deste aparelho será substituído',
    checkFirst: 'Marque a confirmação acima para continuar.',
    submit: 'Substituir',
    replacing: 'Substituindo o cofre…',
    leftoverPasskey:
      'A passkey de desbloqueio do cofre substituído não desbloqueia mais nada: apague no seu gerenciador de passkeys a passkey "BlindVault" que você não usa mais.',
  },
  erase: {
    choose: 'Apagar este cofre deste aparelho…',
    title: 'Apagar este cofre deste aparelho',
    intro:
      'Remove o cofre e a Configuração Local dele só deste aparelho. Os outros aparelhos e os backups mantêm a cópia deles.',
    warning:
      'As alterações que só existem neste aparelho se perdem. Faça um backup antes, se você ainda consegue desbloquear o cofre.',
    onlyDevice: 'Este é o único aparelho com o cofre: sem um backup, ele se perde de vez.',
    named:
      'Depois, aposente o Registro de aparelho deste aparelho, "{name}", a partir de outro aparelho: até lá, eles continuam a oferecê-lo para sincronizar.',
    locked:
      'Depois, aposente o Registro de aparelho deste aparelho a partir de outro aparelho: até lá, eles continuam a oferecê-lo para sincronizar. O nome dele não pode ser mostrado com o cofre bloqueado.',
    unregistered: 'Este aparelho não tem Registro de aparelho a aposentar.',
    understand: 'Entendo que o cofre deste aparelho será apagado',
    submit: 'Apagar',
    cancel: 'Cancelar',
    erasing: 'Apagando o cofre…',
    backupNow: 'Fazer backup agora',
    busy: 'O BlindVault está ocupado em outra janela. Nada foi apagado.',
    failed: 'Não foi possível apagar o cofre. Ele continua neste aparelho, bloqueado.',
    done: 'O cofre foi apagado deste aparelho.',
    leftoverPasskey:
      'A passkey de desbloqueio do cofre apagado não desbloqueia mais nada: apague no seu gerenciador de passkeys a passkey "BlindVault" que você não usa mais.',
  },
  merge: {
    steps: {
      file: 'Escolher o backup',
      secret: 'Abrir o backup',
      confirm: 'Mesclar',
      done: 'Pronto',
    },
    title: 'Mesclar um backup',
    intro:
      'Traz para este cofre os registros de um backup dele, como uma sincronização faria: a cópia mais nova de cada registro vence, e a versão mais antiga de um item vai para o histórico dele. Uma mesclagem não pode ser desfeita.',
    card: 'Traz os registros de um backup deste cofre, como uma sincronização. Não dá para desfazer.',
    open: 'Mesclar…',
    confirm: 'Backup feito em {date}, verificado. Mesclá-lo neste cofre?',
    submit: 'Mesclar',
    merging: 'Mesclando…',
    done: 'Mesclado. Adicionados: {added}. Substituídos: {replaced}.',
    differentVault:
      'Este backup é de outro cofre. Ele não pode ser mesclado neste. Para substituir este cofre por ele, bloqueie e escolha Substituir por um backup.',
    masterKey:
      'Este backup tem o ID deste cofre, mas outra Chave Mestra. Ele não pode ser mesclado.',
    corruptRecord:
      'Este backup contém um registro que não verifica: {type} {id}. Ele não pode ser mesclado.',
    immutable:
      'Este backup contém uma cópia alterada de um registro que nunca muda: {type} {id}. Ele não pode ser mesclado: só alguém com a Chave Mestra, ou um defeito, cria uma assim.',
    futureClock:
      'Este backup contém registros com data à frente do relógio deste aparelho. Ele pode ser mesclado a partir de {date}.',
    locked: 'A mesclagem parou antes de salvar qualquer coisa. Abra o arquivo de novo.',
    phraseChanged:
      'A Frase de Recuperação foi regenerada em outro aparelho: a nova, {id}, foi criada em {date}. Os novos backups só abrem com ela: confira a sua em Configurações → Frase de Recuperação.',
    phraseSuperseded:
      'A Frase de Recuperação que você anotou para este aparelho, {id}, criada em {date}, foi substituída por uma regenerada em outro aparelho. Os backups feitos com ela só abrem com ela, então guarde-a até ter um novo backup. Os novos backups só abrem com a frase nova.',
    backupNow: 'Fazer backup agora',
    newDevices:
      'Aparelhos que este aparelho nunca tinha visto: {names}. Um aparelho que você não pareou significa que alguém com a Chave Mestra o adicionou.',
    alreadyRetired: '{name} (já aposentado)',
    retiredDevices:
      'Aparelhos agora aposentados: {names}. Se não foi você quem os aposentou, foi alguém com a Chave Mestra.',
    droppedLosers:
      'Uma edição mais antiga feita neste aparelho não cabe mais no histórico de: {titles}. Ela foi descartada.',
    ownRetired:
      'Este aparelho foi aposentado do cofre. Para sincronizar de novo, substitua-o pareando com outro aparelho. Se não foi você quem o aposentou, foi alguém com a Chave Mestra: refunde o cofre.',
  },
  import: {
    steps: {
      file: 'Escolher o arquivo',
      preview: 'Conferir o que entra',
      done: 'Pronto',
    },
    title: 'Importar',
    intro:
      'Traz os itens da exportação de outro gerenciador de senhas para uma pasta nova deste cofre, sem histórico. Nada se mistura às suas pastas, e importar o mesmo arquivo de novo cria uma segunda pasta.',
    source: 'Exportado de',
    plaintext:
      'Um arquivo de exportação guarda todos os segredos em texto puro: quem o lê, lê todos. Apague-o assim que a importação terminar.',
    file: 'Arquivo de exportação',
    folder: 'Importado de {source} {date}',
    found: '{count} {count|item|itens} a importar para uma pasta nova, {folder}.',
    skipped:
      '{count} {count|entrada ignorada, ilegível|entradas ignoradas, ilegíveis} ou acima do limite de tamanho de um item.',
    attachments:
      '{count} {count|anexo descartado|anexos descartados}. Cada item cita os seus nas notas.',
    attachmentsImported: '{count} {count|anexo importado|anexos importados}.',
    attachmentsSize:
      '{count} {count|anexo não importado, vazio ou maior|anexos não importados, vazios ou maiores} que 10 MiB. Cada item cita os seus nas notas.',
    attachmentsUnlinked:
      '{count} {count|anexo não importado|anexos não importados}, porque o arquivo não mostra a que item {count|pertence|pertencem}. {files}',
    notes:
      '{count} {count|item de uma categoria sem modelo, importado como Nota segura|itens de uma categoria sem modelo, importados como Notas seguras}.',
    passkeys: '{count} {count|passkey importada|passkeys importadas}.',
    noPasskeys:
      'Uma exportação do {source} não traz passkeys. Crie cada uma de novo no site dela e remova a antiga lá.',
    passkeysCounter:
      '{count} {count|passkey não importada, porque o contador dela|passkeys não importadas, porque o contador delas} está em uso e um site pode tomar a cópia por um clone. Cada item cita as suas nas notas.',
    passkeysUserHandle:
      '{count} {count|passkey não importada, porque não tem|passkeys não importadas, porque não têm} identificador de usuário. Cada item cita as suas nas notas.',
    passkeysFormat:
      '{count} {count|passkey não importada|passkeys não importadas}, num formato que o BlindVault não lê. Cada item cita as suas nas notas.',
    nothing: 'Este arquivo não tem nenhum item a importar.',
    newFolder: 'Pasta nova',
    submit: 'Importar',
    importing: 'Importando…',
    done: '{count} {count|item importado|itens importados} para {folder}.',
    deleteFile:
      'Apague {file} agora, e esvazie a lixeira para onde ele for: uma exportação guarda todos os segredos em texto puro.',
    readOnly: 'A importação não está disponível enquanto o cofre é somente leitura.',
    tooLarge:
      'Este arquivo passa de 100 MB, ou o arquivo compactado se expande além de 100 MB ou 10.000 arquivos. Ele não pode ser importado.',
    encrypted:
      'Esta exportação do {source} é criptografada. Exporte de novo sem criptografia, importe e depois apague esse arquivo.',
    missingColumns: 'Este arquivo não tem as colunas de uma exportação do {source}.',
    notThisFormat: 'Este arquivo não é uma exportação do {source}.',
  },
  create: {
    steps: {
      phrase: 'Anotar a Frase de Recuperação',
      confirm: 'Confirmar a frase',
      password: 'Criar a senha local',
    },
    title: 'Criar um cofre',
    intro:
      'O BlindVault não tem servidor: ninguém pode redefinir a sua senha local ou recuperar o seu cofre por você. Seus dados ficam nos seus aparelhos.',
    password: 'Senha local',
    confirm: 'Repita a senha',
    submit: 'Criar cofre',
    working: 'Criando o cofre…',
    mismatch: 'As senhas não coincidem.',
    weak: 'Esta senha é fácil demais de adivinhar. Use uma frase-senha mais longa.',
    strong: 'Forte o bastante.',
    browserSave:
      'Não deixe o navegador salvar esta senha: dependendo do navegador, uma cópia dos dados dele poderia bastar para abrir o cofre.',
    phraseTitle: 'Sua Frase de Recuperação',
    phraseIntro:
      'Estas 24 palavras, junto com um backup, recuperam o cofre se você esquecer a senha local ou perder este aparelho. O BlindVault não tem servidor, então ninguém mais pode recuperá-lo por você. Anote-as em papel, na ordem, e guarde em um lugar seguro.',
    phraseOnce: 'Elas aparecem só agora: o BlindVault não as guarda e não pode mostrá-las de novo.',
    phraseNoPhoto:
      'Não tire captura de tela nem foto: elas vão para a galeria e para o backup dela na nuvem.',
    phraseWritten: 'Já anotei',
    word: 'Palavra {n}',
    confirmTitle: 'Confirme a Frase de Recuperação',
    confirmIntro: 'Pelo que você anotou, digite as palavras nestas posições.',
    confirmSubmit: 'Confirmar',
    confirmBack: 'Voltar e ver a frase',
    confirmWrong:
      'Essas palavras não conferem. Compare o que você anotou com a frase e confirme de novo.',
    passwordIntro: 'Por último, defina a senha local que desbloqueia o cofre neste aparelho.',
  },
  unlock: {
    title: 'Desbloquear o cofre',
    password: 'Senha local',
    submit: 'Desbloquear',
    or: 'ou',
    working: 'Desbloqueando…',
    wrong: 'Senha errada. Confira maiúsculas e o teclado.',
    passkey: 'Usar a passkey de desbloqueio',
    cantUnlock: 'Não consegue entrar?',
    passkeyCancelled:
      'O pedido da passkey de desbloqueio foi fechado. Tente de novo ou use a senha.',
    passkeyRejected: 'Esta passkey não desbloqueia este cofre. Use a senha.',
    passkeyNoVerification:
      'O autenticador não verificou você com PIN, digital ou rosto, então a passkey de desbloqueio não abre o cofre. Use a senha.',
    passkeyUnavailable:
      'O autenticador não forneceu o que o BlindVault precisa para desbloquear. Use a senha.',
  },
  vault: {
    hostTab: 'Esta aba guarda o cofre aberto. Fechá-la bloqueia o cofre.',
    folders: 'Pastas',
    allItems: 'Todos os itens',
    items: 'Itens',
    detail: 'Detalhes',
    firstSteps: 'Primeiros passos',
    firstStepsIntro: 'Seu cofre vive só nos seus aparelhos. Para começar:',
    stepCreated: 'Criar o cofre e guardar a Frase de Recuperação',
    stepItem: 'Criar o primeiro item: um login, um cartão, uma nota segura…',
    stepImport: 'Importar de outro gerenciador de senhas.',
    stepItemAction: 'Criar um item',
    stepImportAction: 'Importar',
    nothingSelected: 'Selecione um item.',
    trash: 'Lixeira',
    trashEmpty: 'A lixeira está vazia.',
    trashIntro:
      'Itens e pastas ficam aqui até serem removidos de vez na data de cada um. Na lixeira, nada é editado nem movido: só restaurado.',
    purgedOn: 'Removido de vez em {date}',
    search: 'Buscar',
    searchHint:
      'Busca em títulos, tags, pastas, notas e campos que não são secretos. ↓ leva à lista; Esc limpa.',
    results: 'Resultados',
    noResultsFor: 'Nada com “{query}”',
    noResultsHint: 'Confira a grafia. A busca cobre todas as pastas, mas nenhum campo secreto.',
    noItems: 'Nenhum item ainda.',
    favorites: 'Favoritos',
    otherItems: 'Outros itens',
    noFavorites: 'Nenhum favorito ainda',
    noFavoritesHint:
      'Abra um item e toque na estrela. Ele passa a aparecer no topo da lista e no popup da extensão.',
    showAll: 'Ver todos os itens',
    clearSearch: 'Limpar busca',
    filterType: 'Filtrar por tipo',
    allTypes: 'Todos os tipos',
    chipAll: 'Todos',
    chipCard: 'Cartão',
    types: 'Tipos',
    itemCount: '{count} {count|item|itens}',
    sort: 'Ordenar itens',
    sortNow: 'Ordenar itens: {order}',
    sortOrders: { name: 'Nome', changed: 'Modificação recente' },
    sortHints: {
      name: 'De A a Z, agrupado por letra',
      changed: 'O que mudou por último vem primeiro',
    },
    sortHintName: 'De A a Z',
    sortNote:
      'Os favoritos ficam sempre no topo de Todos os itens. A escolha vale só para este aparelho.',
    sortClose: 'Fechar',
    copyPassword: 'Copiar a senha',
    clockBehind:
      'O relógio deste aparelho voltou, então o cofre está somente leitura até {date}. A sincronização continua recebendo registros.',
    clockFar:
      'As alterações feitas com o relógio errado existem só neste aparelho, porque os seus outros aparelhos as rejeitaram, e continuam legíveis para você copiá-las à mão. Para escrever antes disso, refunde o cofre.',
    clockPairAgain:
      'Ou substitua o cofre deste aparelho por pareamento com outro aparelho: bloqueie e escolha “Substituir por pareamento com outro aparelho…”.',
    reminderNever:
      'Nenhum backup foi feito neste aparelho: faça um, para poder restaurar o cofre se perder este aparelho.',
    reminderStale:
      'O último backup feito neste aparelho é de {date}, há mais de 30 dias: faça um novo.',
    reminderOldPhrase:
      'Nenhum backup feito neste aparelho abre com a Frase de Recuperação atual: faça um novo.',
    reminderBackup: 'Fazer backup',
    sitePasskeysOff:
      'Seu cofre tem passkeys, mas os sites não as recebem: “Usar o BlindVault para passkeys” está desativado em Configurações → Passkeys. Até ativar, o navegador atende sozinho o pedido de passkey de um site.',
    sitePasskeysOpen: 'Abrir Configurações → Passkeys',
    sitePasskeysLater: 'Agora não',
  },
  items: {
    new: 'Novo item',
    chooseTemplate: 'Escolha um modelo. Depois, você pode adicionar outros campos e anexos.',
    newOf: 'Novo item: {template}',
    editOf: 'Editar item: {template}',
    unsaved: 'Alterações não salvas',
    title: 'Título',
    tags: 'Tags',
    tagsHint: 'Separe as tags com vírgulas.',
    notes: 'Notas',
    addField: 'Adicionar um campo',
    addAttachment: 'Adicionar um anexo',
    attachmentLimit: 'Até 10 MiB por arquivo.',
    attachmentEmpty: 'Este arquivo está vazio, e um arquivo vazio não pode ser anexado.',
    attachmentTooLarge: 'Este arquivo passa de 10 MiB, o máximo que um anexo comporta.',
    attachmentUnreadable:
      'Não foi possível ler um arquivo escolhido. Remova o anexo dele, adicione o arquivo de novo e salve.',
    attachmentWaiting:
      'Este arquivo ainda não está neste aparelho. Ele chega com uma sincronização com um aparelho que o tenha.',
    attachmentCorrupt: 'Este anexo está corrompido e não pode ser baixado.',
    attachmentNotSaved: 'Não foi possível salvar este anexo.',
    download: 'Baixar',
    attachments: 'Anexos',
    fieldLabel: 'Rótulo',
    fieldType: 'Tipo de campo',
    add: 'Adicionar',
    remove: 'Remover',
    save: 'Salvar',
    saving: 'Salvando…',
    cancel: 'Cancelar',
    discardTitle: 'Descartar as alterações?',
    discard: 'Descartar',
    keepEditing: 'Continuar editando',
    discardWarning: 'As alterações feitas neste item não foram salvas e serão perdidas.',
    discardWarningOf: 'O que você mudou em {title} ainda não foi salvo e vai se perder.',
    edit: 'Editar',
    moveToTrash: 'Mover para a lixeira',
    restore: 'Restaurar da lixeira',
    show: 'Mostrar',
    hide: 'Ocultar',
    showPassword: 'Mostrar senha',
    hidePassword: 'Ocultar senha',
    masked: 'Oculto',
    open: 'Abrir',
    newerTitle: 'Item de uma versão mais nova',
    readOnlyNewer:
      'Este item foi salvo por uma versão mais nova do BlindVault. Atualize o app para editá-lo ou duplicá-lo.',
    readOnlyClock:
      'Este item tem data à frente do relógio deste aparelho. Ele pode ser alterado quando o relógio chegar a essa data.',
    inTrash: 'Na lixeira. Ele só pode ser restaurado da lixeira; será removido de vez em {date}.',
    multiLine: 'Mostre o valor para digitar várias linhas.',
    checksum: 'O checksum desta frase-semente não confere. Confira as palavras.',
    duplicate: 'Duplicar',
    copySuffix: ' (cópia)',
    favorite: 'Favorito',
    favorited: 'Adicionado aos favoritos.',
    unfavorited: 'Removido dos favoritos.',
    favoriteTagLimit: 'Este item já tem 32 tags. Remova uma para adicioná-lo aos favoritos.',
    copyTitleTooLong: 'O título da duplicata passaria de 512 caracteres. Encurte o título antes.',
    history: 'Histórico',
    moreActions: 'Mais ações',
    saved: 'Salvo.',
    trashed: 'Movido para a lixeira.',
    restored: 'Restaurado.',
    otherFields: 'Outros campos',
    strength: 'Força: {level}.',
    strengthLevels: { weak: 'Fraca', fair: 'Razoável', strong: 'Forte' },
    strengthAdvice: 'Uma senha mais longa, ou uma do gerador, é mais difícil de adivinhar.',
    historyTitle: 'Histórico de {title}',
    historyNote:
      'Valores antigos ficam neste histórico, em todos os aparelhos e nos backups seguintes, em até 20 versões. Para removê-los, duplique o item e mova o original para a lixeira: o histórico dele é apagado quando ele é removido de vez da lixeira.',
    noHistory: 'Nenhuma versão anterior.',
    historyLoading: 'Carregando o histórico…',
    backToItem: 'Voltar ao item',
    restoreVersion: 'Restaurar esta versão',
    versionNewer: 'Salva por uma versão mais nova do BlindVault: não pode ser restaurada aqui.',
    versionClock:
      'Com data à frente do relógio deste aparelho: pode ser restaurada quando o relógio chegar a essa data.',
    copy: 'Copiar',
    copyCode: 'Copiar código',
    copied:
      'Copiado. O BlindVault tenta limpar a área de transferência em {seconds} s enquanto estiver em foco; a limpeza não é garantida.',
    copyFailed: 'O navegador não permitiu copiar.',
    totpCode: 'Código atual',
    totpSecret: 'Segredo TOTP',
    totpExpires: 'Muda em {seconds} s',
    totpHint: 'Cole um link otpauth:// ou o segredo TOTP.',
    totpKeep: 'Deixe vazio para manter o segredo TOTP atual, ou cole um novo link ou segredo.',
    totpPlaceholder: 'otpauth://… ou o segredo',
    passkeyCreated: 'Criada em {date}',
    passkeyNotOffered:
      'Não é oferecida aos sites enquanto Configurações → Passkeys está desativado.',
    passkeyRemove: 'Remover a passkey',
    passkeyRemoveTitle: 'Remover a passkey de {rpId}?',
    passkeyRemoveWhen: 'Ela sai deste item quando você salvar.',
    passkeyRemoveHistory:
      'A passkey continua no histórico do item, com a chave privada, até esse histórico ser apagado.',
    passkeyRemoveSite: 'Remova também em {rpId}, nas configurações da sua conta lá.',
    passkeyKeep: 'Manter',
    matchDomain: 'Casar o domínio inteiro',
    matchDomainHint:
      'A extensão também preenche este login nos outros sites do domínio, como login.example.com.',
    matchDomainHintAndroid:
      'Num navegador, o app também oferece este login nos outros sites do domínio, como login.example.com.',
    monthFormat: 'AAAA-MM',
    invalid: 'Corrija os campos marcados acima.',
    tooLarge: 'Este item é grande demais para salvar.',
    blocked: 'Este item não pode ser alterado agora.',
  },
  folders: {
    new: 'Nova pasta',
    newSubfolder: 'Nova subpasta',
    actions: 'Ações da pasta',
    addHere: 'Adicionar um item aqui',
    name: 'Nome da pasta',
    create: 'Criar',
    rename: 'Renomear',
    move: 'Mover',
    moveTo: 'Mover para',
    root: 'Sem pasta (raiz do cofre)',
    folder: 'Pasta',
    empty: 'Esta pasta está vazia.',
    trashNote: 'Mover uma pasta para a lixeira também move suas subpastas e os itens delas.',
    restoreNote: 'Restaurar uma pasta da lixeira traz de volta o que foi para a lixeira com ela.',
    restoreNamed: 'Restaurar {name} da lixeira',
    restoreShort: 'Restaurar',
    blocked: 'Nada foi alterado: estes itens ou pastas estão somente leitura.',
    'newer-content': 'salvo por uma versão mais nova do BlindVault',
    'future-clock': 'com data à frente do relógio deste aparelho',
    nameRequired: 'Digite um nome para a pasta.',
    nameTooLong: 'O nome passa de 256 caracteres.',
    nameSingleLine: 'O nome aceita uma única linha.',
    cycle: 'Uma pasta não pode ir para dentro de si mesma ou de uma subpasta.',
    failed: 'Esta pasta não pode ser alterada agora.',
  },
  bulk: {
    select: 'Selecionar',
    done: 'Concluir',
    selectAll: 'Selecionar todos',
    count: '{count} {count|item marcado|itens marcados}',
    mark: 'Marcar {name}',
    moveToFolder: 'Mover para pasta',
    addTag: 'Adicionar tag',
    removeTag: 'Remover tag',
    tag: 'Tag',
    apply: 'Aplicar',
    noTags: 'Os itens marcados não têm tags.',
    trashed: '{count} {count|item movido|itens movidos} para a lixeira.',
    restored: '{count} {count|item restaurado|itens restaurados} da lixeira.',
    moved: '{count} {count|item movido|itens movidos}.',
    tagged: 'Tag adicionada a {count} {count|item|itens}.',
    untagged: 'Tag removida de {count} {count|item|itens}.',
    blocked:
      'Nada foi alterado. {count} {count|item marcado não pode ser alterado|itens marcados não podem ser alterados} agora.',
    tagLimit:
      'Nada foi alterado. {count} {count|item marcado já tem|itens marcados já têm} 32 tags.',
  },
  errors: {
    titleRequired: 'Digite um título.',
    titleTooLong: 'O título passa de 512 caracteres.',
    tagsTooMany: 'Um item tem no máximo 32 tags.',
    tagsTooManyFavorite: 'Um favorito tem no máximo 31 tags: a estrela ocupa o lugar de uma.',
    tagTooLong: 'Uma tag passa de 64 caracteres.',
    'single-line': 'Este campo aceita uma única linha.',
    date: 'Digite uma data válida.',
    month: 'Digite um mês como AAAA-MM.',
    number: 'Digite um número, como 42 ou 3.5.',
    'seed-phrase': 'Use 12, 15, 18, 21 ou 24 palavras da lista BIP39 em inglês.',
    totp: 'Cole um link otpauth://totp/, ou um segredo TOTP com letras A–Z e dígitos 2–7.',
    'label-required': 'Digite um rótulo para este campo.',
    'label-too-long': 'O rótulo passa de 128 caracteres.',
  },
  fieldTypes: {
    text: 'Texto',
    'long-text': 'Texto longo',
    secret: 'Segredo',
    url: 'URL',
    email: 'E-mail',
    phone: 'Telefone',
    date: 'Data',
    number: 'Número',
    totp: 'TOTP',
    'seed-phrase': 'Frase-semente',
    attachment: 'Anexo',
    passkey: 'Passkey',
  },
  generator: {
    title: 'Gerador de senhas',
    generate: 'Gerar',
    characters: 'Caracteres',
    words: 'Palavras',
    length: 'Tamanho (12–128)',
    wordCount: 'Palavras (4–24)',
    lowercase: 'a–z',
    uppercase: 'A–Z',
    digits: '0–9',
    symbols: 'Símbolos',
    entropy: '{bits} bits de entropia',
    unavailable: 'Escolha pelo menos 12 caracteres ou 4 palavras, e um conjunto de caracteres.',
    use: 'Usar esta senha',
  },
  health: {
    note: 'Calculado agora, neste aparelho. O resultado não é gravado nem enviado, e some quando o cofre bloqueia.',
    repeated: 'Repetidas',
    repeatedIntro: 'A mesma senha em mais de um login: se um site vazar, os outros ficam expostos.',
    group: 'Mesma senha em {count} {count|login|logins}',
    weak: 'Fracas',
    weakIntro: 'Fáceis de adivinhar. Troque no site e depois salve a nova aqui.',
    reasons: {
      short: 'Curta demais',
      common: 'Senha muito usada',
      word: 'Palavra comum',
      'word-number': 'Palavra comum com números',
      repeat: 'Trecho que se repete',
      sequence: 'Sequência previsível',
      date: 'Data ou ano',
    },
    open: 'Abrir',
    progress: 'Senhas verificadas: {done} de {total}',
    checked:
      '{count} {count|login com senha verificado|logins com senha verificados}. A lixeira fica fora.',
    none: 'Nenhuma senha fraca ou repetida',
    noBreaches:
      'O BlindVault não consulta listas de vazamentos: isso exigiria enviar dados do cofre pela rede.',
    noLogins: 'Nenhum login com senha',
    noLoginsHint: 'Ainda não há o que verificar. A lixeira fica fora.',
    failed:
      'Não foi possível verificar se há senhas fracas, então pode haver alguma. Recarregue o app para tentar de novo.',
    badge: 'Repetida',
    alsoIn: 'Também usada em {titles}.',
    alsoInMany: 'Também usada em {count} {count|outro login|outros logins}.',
    show: 'Ver saúde das senhas',
  },
  recovery: {
    intro: 'Se você perder este aparelho hoje, estas são as cópias que restam.',
    headline: {
      copy: 'Há outra cópia recente',
      'earlier-phrase': 'Nenhuma cópia recente abre com a frase atual',
      'unsure-phrase': 'Nenhuma cópia recente abre com certeza com a frase atual',
      'only-this': 'Só este aparelho tem os dados recentes',
    },
    live: '{name} está sincronizado agora.',
    liveBackup: '{name} está sincronizado agora, e o último backup é de {date}.',
    synced: '{name} sincronizou em {sync}.',
    syncedBackup: '{name} sincronizou em {sync}, e o último backup é de {date}.',
    backupOnly: 'O último backup é de {date}.',
    asksEarlier: 'O backup de {date} pede as 24 palavras anteriores.',
    mayAskEarlier: 'O backup de {date} pode pedir as 24 palavras anteriores.',
    nothing: 'Nenhum backup foi feito neste aparelho, e não há outro aparelho pareado.',
    nothingRecent:
      'Nos últimos 30 dias, nenhum backup foi feito neste aparelho e nenhum outro sincronizou com ele.',
    backup: 'Backup',
    madeNever: 'Nenhum backup feito neste aparelho.',
    madeCurrent: 'Feito neste aparelho em {date}. Abre com a frase atual.',
    madeEarlier:
      'Feito neste aparelho em {date}, antes da frase atual. Guarde a frase antiga enquanto guardar esse arquivo.',
    madeUnsure:
      'Feito neste aparelho em {date}. A frase foi regenerada em outro aparelho, e este backup ainda pode pedir a anterior. Faça um novo backup.',
    changed: '{count} {count|item mudou|itens mudaram} desde então.',
    earlierBadge: 'Frase antiga',
    makeBackup: 'Fazer backup',
    others: 'Outros aparelhos',
    noOthers: 'Nenhum aparelho pareado.',
    liveNow: 'Ao vivo agora',
    syncedOn: 'Sincronizou em {date}',
    neverSynced: 'Nunca sincronizado',
    overdue: 'Mais de 30 dias',
    showDevices: 'Ver aparelhos',
    pair: 'Parear aparelho',
    created: 'Criada em {date}.',
    createdOpens: 'Criada em {date}. As 24 palavras abrem o backup em um aparelho novo.',
    createdAlone: 'Criada em {date}. Sem um backup, ela não recupera nada sozinha.',
    check: 'Conferir a frase',
    unknownTitle: 'O que o BlindVault não tem como saber',
    unknown: [
      'Onde está o arquivo do backup, e se ele ainda existe.',
      'Se você ainda tem as 24 palavras.',
      'Se os outros aparelhos continuam com você.',
    ],
  },
  settings: {
    title: 'Configurações',
    groups: {
      preferences: 'Preferências',
      security: 'Segurança',
      devices: 'Aparelhos',
      data: 'Dados',
      danger: 'Zona de risco',
      about: 'Sobre',
    },
    pages: {
      appearance: 'Aparência',
      language: 'Idioma',
      locking: 'Bloqueio',
      password: 'Senha local',
      passkey: 'Passkey de desbloqueio',
      sitePasskeys: 'Passkeys',
      saveLogins: 'Salvar logins',
      recovery: 'Frase de Recuperação',
      regenerate: 'Regenerar a Frase de Recuperação',
      devices: 'Aparelhos',
      copies: 'Recuperação',
      health: 'Saúde das senhas',
      backup: 'Backup',
      merge: 'Mesclar um backup',
      import: 'Importar',
      storage: 'Este aparelho',
      risk: 'Zona de risco',
      refound: 'Refundar o cofre',
      erase: 'Apagar deste aparelho',
      about: 'Sobre o BlindVault',
    },
    hintMinutes: 'Após {n} min',
    hintCreated: 'Criada em {date}',
    hintOn: 'Ligado',
    hintOff: 'Desligado',
    hintPasskeyOn: 'Ligada',
    hintPasskeyOff: 'Desligada',
    hintNever: 'Nunca',
    appearance: 'Aparência',
    theme: 'Tema',
    themes: { system: 'Sistema', light: 'Claro', dark: 'Escuro' },
    accent: 'Cor de destaque',
    accents: {
      blue: 'Azul',
      indigo: 'Índigo',
      violet: 'Violeta',
      teal: 'Verde-azulado',
      green: 'Verde',
      rose: 'Rosa',
    },
    passwordIntro:
      'Troca a senha que abre o cofre neste aparelho. Os outros aparelhos mantêm a senha deles.',
    current: 'Senha atual',
    next: 'Nova senha',
    confirm: 'Repita a nova senha',
    change: 'Trocar senha',
    changing: 'Trocando a senha…',
    changed: 'Senha trocada.',
    wrong: 'A senha atual está incorreta.',
    lockingIntro: 'Quando o cofre se fecha sozinho neste aparelho.',
    autoLock: 'Bloquear após inatividade',
    hiddenLock: 'Bloquear após o app ficar oculto',
    hiddenLockHint:
      'Pareamento e sincronização também terminam quando o cofre bloqueia. Com 0, sair do app para copiar um código já encerra.',
    hiddenImmediate:
      'Com 0 o cofre bloqueia assim que o app fica oculto, inclusive durante um seletor de arquivos ou um pedido de passkey em alguns sistemas.',
    clipboard: 'Limpar a área de transferência após',
    minutes: 'minutos',
    seconds: 'segundos',
    range: 'de {min} a {max}',
    save: 'Salvar',
    saved: 'Salvo.',
    outOfRange: 'Um valor está fora do intervalo.',
    language: 'Idioma',
    passkey: 'Passkey de desbloqueio',
    passkeyIntro:
      'Uma passkey de desbloqueio abre o cofre neste aparelho sem digitar a senha local. A senha continua funcionando.',
    passkeyLostDevice:
      'Com uma passkey de desbloqueio, quem estiver com este aparelho precisa apenas do bloqueio de tela, da digital ou do rosto, ou do PIN da chave de segurança, não da senha local. Use um PIN forte no aparelho.',
    passkeyPassword: 'Senha local',
    passkeySetUp: 'Configurar passkey de desbloqueio',
    passkeySettingUp: 'Configurando a passkey de desbloqueio…',
    passkeyOn: 'Uma passkey de desbloqueio está configurada neste aparelho.',
    passkeyDone: 'Passkey de desbloqueio configurada.',
    passkeySynced:
      'Esta passkey de desbloqueio é sincronizada por uma conta de plataforma, como o Porta-chaves do iCloud ou o Gerenciador de Senhas do Google. Quem controlar essa conta e obtiver uma cópia do armazenamento deste aparelho pode desbloquear o cofre sem este aparelho: o cofre agora também depende da segurança dessa conta.',
    passkeyRemove: 'Remover passkey de desbloqueio',
    passkeyRemoved:
      'Passkey de desbloqueio removida. O seu gerenciador de passkeys foi solicitado a apagá-la.',
    passkeyRemovedByHand:
      'Passkey de desbloqueio removida. Ela não desbloqueia mais nada: apague a passkey "BlindVault" no seu gerenciador de passkeys.',
    passkeyCancelled:
      'O pedido da passkey de desbloqueio foi fechado, ou o cofre bloqueou. Nada foi configurado.',
    passkeyNoVerification:
      'O autenticador não verificou você, então nada foi configurado. Use um autenticador que peça PIN, digital ou rosto.',
    passkeyUnavailable:
      'Esta passkey não desbloqueia o BlindVault: o autenticador dela não tem a extensão PRF. Nada foi configurado.',
    passkeyUnsupported: 'Este navegador não oferece passkey de desbloqueio.',
    sitePasskeysSwitch: 'Usar o BlindVault para passkeys',
    sitePasskeysIntro:
      'Quando um site cria uma passkey ou pede uma, o BlindVault oferece salvá-la no seu cofre, ou entrar com uma que ele tem. A cada vez, uma janela do BlindVault pede que você confirme.',
    sitePasskeysPermission:
      'Ativar pede ao navegador que deixe o BlindVault ler e alterar dados em todos os sites: ele precisa disso para atender os pedidos de passkey de qualquer site.',
    sitePasskeysKept: 'As passkeys já salvas continuam nos itens quando isto está desativado.',
    sitePasskeysDenied: 'O navegador não deu a permissão. As passkeys continuam desativadas.',
    sitePasskeysShortcut: 'Atalho para preencher a página atual',
    saveLoginsSwitch: 'Oferecer salvar logins',
    saveLoginsIntro:
      'Quando você entra em um site, ou troca uma senha nele, o BlindVault oferece salvar o login no seu cofre. Nada é salvo antes de você confirmar.',
    saveLoginsPermission:
      'Ativar pede ao navegador que deixe o BlindVault ler e alterar dados em todos os sites. Ele lê o nome de usuário e a senha só quando você os envia, com o cofre desbloqueado, e nunca enquanto você digita. Recarregue as páginas já abertas.',
    saveLoginsKept:
      'Com isto desativado, “Salvar este login”, na janela da extensão, ainda salva o que você digitou em uma página.',
    saveLoginsDenied: 'O navegador não deu a permissão. A oferta continua desativada.',
    saveRefused: 'Sites sem oferta',
    saveRefusedIntro:
      'Você pediu para não receber a oferta nestes sites. A lista fica neste aparelho.',
    saveRefusedNone: 'Nenhum. “Não oferecer neste site”, na oferta, põe um site aqui.',
    saveRefusedRemove: 'Oferecer de novo',
    recovery: 'Frase de Recuperação',
    recoveryCreated: 'A Frase de Recuperação atual foi criada em {date} ({id}).',
    recoveryNoBackup:
      'Nenhum backup feito neste aparelho abre com a Frase de Recuperação atual ainda: faça um em Configurações → Backup.',
    recoveryNotPostQuantum:
      'Esta Frase de Recuperação foi criada antes de o BlindVault proteger os backups contra computadores quânticos futuros, então os backups que ela abre não têm essa proteção. Regenere a Frase de Recuperação e depois faça um novo backup.',
    regenSteps: {
      warn: 'Ler o aviso',
      phrase: 'Anotar a nova frase',
      confirm: 'Confirmar a frase',
      auth: 'Confirmar que é você',
      done: 'Pronto',
    },
    regenTitle: 'Regenerar a Frase de Recuperação',
    regenIntro:
      'Se você perdeu a Frase de Recuperação, regenere-a com o cofre desbloqueado: uma frase nova substitui a atual, e nada no cofre muda.',
    regenExposed:
      'Regenerar não adianta se outra pessoa viu ou copiou a atual: ela continua abrindo todos os backups feitos com ela e o Envelope de Recuperação de qualquer aparelho que ainda não sincronizou, e assim entrega a Chave Mestra. Uma frase exposta exige refundar o cofre.',
    regenBackups:
      'Os backups feitos até agora só abrem com a frase atual. Os seus outros aparelhos continuam com ela, e continuam fazendo backups para ela, até sincronizarem com este.',
    regenStart: 'Regenerar a Frase de Recuperação…',
    regenContinue: 'Mostrar a nova frase',
    regenPhraseTitle: 'Sua nova Frase de Recuperação',
    regenAuthIntro:
      'A nova frase recupera a Chave Mestra, então regenerar pede a sua senha local de novo.',
    regenAuth: 'Senha local',
    regenSubmit: 'Regenerar',
    regenWorking: 'Regenerando…',
    regenPasskey: 'Regenerar com a passkey de desbloqueio',
    regenWrong: 'Senha incorreta. A Frase de Recuperação não mudou.',
    regenPasskeyCancelled:
      'O pedido da passkey de desbloqueio foi fechado. A Frase de Recuperação não mudou.',
    regenPasskeyFailed: 'A passkey de desbloqueio não abriu o cofre. Use a senha.',
    regenDone: 'A Frase de Recuperação foi regenerada: {id}, criada em {date}.',
    regenOtherDevices:
      'A nova frase ainda não está nos seus outros aparelhos: eles a recebem quando sincronizarem com este, e até lá os backups deles só abrem com a frase antiga.',
    regenOldBackups:
      'Os backups feitos antes de agora só abrem com a frase antiga. Faça um novo backup agora.',
    regenBackupNow: 'Fazer backup agora',
    regenNewer:
      'O Envelope de Recuperação foi gravado por uma versão mais nova do BlindVault. Atualize o app para regenerar a Frase de Recuperação.',
    regenFutureClock:
      'O Envelope de Recuperação tem data à frente do relógio deste aparelho. A Frase de Recuperação pode ser regenerada a partir de {date}.',
    regenReadOnly:
      'O relógio deste aparelho voltou, então o cofre está somente leitura. A Frase de Recuperação pode ser regenerada a partir de {date}.',
    recoveryIntro:
      'Digite as 24 palavras que você anotou para confirmar que elas abrem este cofre e os backups dele. Nada do que você digita é guardado.',
    recoveryCheckTitle: 'Conferir se você ainda tem a frase certa',
    recoveryInput: 'Suas 24 palavras',
    recoveryCheck: 'Conferir a Frase de Recuperação',
    recoveryOpens: 'Esta frase abre este cofre e os backups dele.',
    recoveryWrong: 'Esta não é a Frase de Recuperação atual deste cofre.',
    recoveryPublicKey:
      'Esta frase abre o cofre, mas os backups não abrem com ela. Regenere a Frase de Recuperação e depois faça um novo backup.',
    recoveryMasterKey:
      'Esta frase abre um Envelope de Recuperação que não recupera este cofre, então os backups não podem ser restaurados com ela. Regenere a Frase de Recuperação e depois faça um novo backup.',
    recoveryWordCount: 'Uma Frase de Recuperação tem 24 palavras.',
    recoveryUnknownWord: 'A palavra {n} não é uma palavra de Frase de Recuperação.',
    recoveryChecksum:
      'Estas palavras não formam uma Frase de Recuperação válida. Confira cada uma com o que você anotou.',
    recoveryNone:
      'Este cofre não tem Frase de Recuperação: a versão de prévia o criou, e ele não pode ser recuperado. Crie um novo cofre para ter uma.',
    recoveryCorrupt:
      'O Envelope de Recuperação neste aparelho está danificado, então a Frase de Recuperação não pode ser verificada. Regenere a Frase de Recuperação para substituí-lo.',
    backup: 'Backup',
    backupIntro:
      'Um backup é um arquivo criptografado com uma cópia completa deste cofre. A sua Frase de Recuperação sempre o abre. Guarde cópias fora deste aparelho, para poder restaurar se perdê-lo.',
    backupLast: 'Último backup feito neste aparelho: {date}.',
    backupNever: 'Nenhum backup foi feito neste aparelho ainda.',
    backupIncomplete:
      'Registros de {names} foram rejeitados porque precisam de uma versão mais nova do app, então este backup pode estar incompleto. Atualize o app e sincronize com eles antes.',
    backupIncompleteDismiss: 'Dispensar para {name}…',
    backupIncompleteWarning:
      'Os registros de {name} que este app rejeitou não estão neste aparelho, e todo backup feito aqui continuará sem eles. Dispense só para um aparelho perdido ou aposentado.',
    backupIncompleteConfirm: 'Dispensar o aviso para {name}',
    backupIncompleteCancel: 'Cancelar',
    backupNone:
      'Este cofre não tem Frase de Recuperação: a versão de prévia o criou, então nenhum backup dele poderia ser aberto. Crie um novo cofre para ter uma.',
    backupProtect: 'Proteger também com uma senha de exportação',
    backupNotSaved: 'O arquivo do backup não foi salvo. Faça o backup de novo para salvá-lo.',
    backupMissing:
      'Este backup não tem os anexos de: {titles}. Os arquivos deles ainda não estão neste aparelho: sincronize com um aparelho que os tenha e faça um novo backup.',
    backupNotPostQuantum:
      'Este backup não está protegido contra computadores quânticos futuros: a Frase de Recuperação atual foi criada antes dessa proteção. Regenere-a em Configurações → Frase de Recuperação e depois faça um novo backup.',
    backupMasterKey:
      'Quem abrir este backup com a senha de exportação passa a ter a Chave Mestra do cofre para sempre. Se a senha de exportação e uma cópia do backup forem expostas juntas, o cofre precisará ser refundado.',
    exportPassword: 'Senha de exportação',
    exportConfirm: 'Repita a senha de exportação',
    exportGenerate: 'Gerar uma frase-senha',
    exportGenerated:
      'Anote esta frase-senha: ela abre o backup sem a Frase de Recuperação, e o BlindVault não a guarda.',
    exportWeak:
      'Fácil demais de adivinhar para um arquivo que pode ser atacado offline. Use uma senha mais longa ou gere uma frase-senha.',
    exportStrong: 'Forte o bastante para um backup.',
    backupAuth: 'Senha local',
    backupAuthIntro:
      'Um backup contém a Chave Mestra do cofre, então exportar pede a sua senha local de novo.',
    backupExport: 'Exportar',
    backupExporting: 'Exportando…',
    backupPasskey: 'Exportar com a passkey de desbloqueio',
    backupDone:
      'Backup exportado. Ele abre com a Frase de Recuperação {id}, criada em {date}. Guarde-o em outro lugar além deste aparelho.',
    backupWrong: 'Senha incorreta. Nenhum backup foi feito.',
    backupCorrupt:
      'Um registro falhou na verificação, então nenhum backup foi feito: {type} {id}. Nada foi alterado neste aparelho.',
    backupPasskeyCancelled:
      'O pedido da passkey de desbloqueio foi fechado. Nenhum backup foi feito.',
    backupPasskeyRejected: 'Esta passkey não desbloqueia este cofre. Use a senha.',
    backupPasskeyNoVerification:
      'O autenticador não verificou você com PIN, digital ou rosto. Use a senha.',
    backupPasskeyUnavailable:
      'O autenticador não forneceu o que o BlindVault precisa. Use a senha.',
    backupKdfFailed:
      'Este aparelho não conseguiu derivar uma chave, talvez por falta de memória. Feche outras abas e apps e tente de novo.',
    backupHidden:
      'O cofre bloqueia assim que o app fica oculto: se o navegador o ocultar enquanto salva o arquivo, o cofre bloqueia e a exportação precisa ser repetida.',
    devices: 'Aparelhos',
    devicesIntro:
      'Cada aparelho guarda uma cópia completa do cofre. Nenhum servidor guarda seus dados.',
    devicesThis: 'Este aparelho',
    devicesRegistered: 'Registrado em {date}',
    devicesLastSync: 'Última sincronização: {date}',
    devicesNeverSynced: 'Nunca sincronizado',
    devicesSyncing: 'Sincronizando agora',
    devicesLive: 'Ao vivo',
    devicesLiveHint: 'As alterações chegam na hora enquanto o cofre estiver aberto nos dois.',
    devicesAutoTitle: 'Sincronização automática',
    devicesAutoOn:
      'Este aparelho sincroniza sozinho com os outros que estiverem com o cofre aberto. {n} {n|relay configurado|relays configurados}.',
    devicesAutoOff:
      'Hoje você sincroniza pela lista acima, com um código. Com um relay que você escolher, os aparelhos com o cofre aberto sincronizam sozinhos.',
    devicesAutoOpen: 'Relays',
    devicesAutoStateOn: 'Ligada',
    devicesAutoStateOff: 'Desligada',
    devicesAutoSetUp: 'Configurar relays',
    devicesMissing: 'Falta um aparelho nesta lista?',
    devicesMissingWhen:
      'Reconecte um aparelho que já tem este cofre mas voltou de um backup, ou que nunca falou com este. Nenhuma chave sai de nenhum dos dois.',
    devicesAutoResult: 'Sincronizado automaticamente desde o desbloqueio',
    devicesEnd: 'Encerrar',
    devicesMore: 'Mais ações',
    devicesPendingBadge: 'Pareamento não confirmado',
    devicesPending:
      'Pareamento não concluído: este aparelho nunca recebeu a confirmação de que o outro guardou o cofre.',
    devicesPendingRetire:
      'Antes de aposentar {name}, olhe para ele: se ele mostra o cofre, o pareamento deu certo e só a confirmação se perdeu.',
    devicesRetiredCount:
      '{n} {n|aparelho aposentado não aparece|aparelhos aposentados não aparecem} aqui',
    devicesReadmit:
      'Este aparelho não está registrado: ele foi restaurado de um backup, e os outros aparelhos não o conhecem. Até que um dos aparelhos abaixo o reconecte, ele troca dados com eles só por backups.',
    devicesOnlyTitle: 'Só este aparelho tem o cofre',
    devicesOnly:
      'Este é o único aparelho deste cofre. Se este navegador perder o armazenamento, só um backup e a Frase de Recuperação trazem o cofre de volta: faça um backup e pareie outro aparelho.',
    devicesOnlyAndroid:
      'Este é o único aparelho deste cofre. Se o app for desinstalado ou os dados dele forem apagados, só um backup e a Frase de Recuperação trazem o cofre de volta: faça um backup e pareie outro aparelho.',
    devicesRetire: 'Aposentar',
    devicesRetireTitle: 'Aposentar {name}?',
    devicesRetireLead: 'Ele deixa de sincronizar com este cofre, e isso não tem volta.',
    devicesNotRevoked: 'Aposentar não é revogar.',
    devicesNotRevokedWhy:
      'O que esse aparelho já tem continua legível para quem estiver com ele. Se ele pode estar nas mãos de outra pessoa, refunde o cofre.',
    devicesRetireLearns:
      'Ele só descobre que foi aposentado quando sincronizar com um aparelho seu.',
    devicesRetireCancel: 'Cancelar',
    devicesRetired: '{name} foi aposentado.',
    devicesRetiredList: 'Aparelhos aposentados',
    devicesRetiredBadge: 'Aposentado',
    devicesRetiredOn: 'Aposentado em {date}',
    devicesRetiredNotify:
      'Um aparelho aposentado só fica sabendo quando é avisado: sincronize com ele daqui, e ele recebe só o Registro de aparelho dele, marcado como aposentado.',
    devicesNotify: 'Avisar {name}',
    devicesRename: 'Renomear',
    devicesName: 'Nome do aparelho',
    devicesNameSave: 'Salvar',
    devicesNameRequired: 'Digite um nome para o aparelho.',
    devicesNameTooLong: 'O nome passa de 64 caracteres.',
    devicesNameSingleLine: 'O nome aceita uma única linha.',
    devicesRenameBlocked:
      'Este aparelho ainda não pode renomeá-lo: o relógio dele está atrás da última alteração desse nome. Tente mais tarde.',
    devicesRenameRefused: 'Esse aparelho não está mais neste cofre.',
    devicesRefused:
      'Esse aparelho não pode ser aposentado: é este aparelho, ou já está aposentado.',
    recordTypes: {
      item: 'Item',
      folder: 'Pasta',
      itemVersion: 'Versão do Item',
      vaultKey: 'Chave do Cofre',
      recoveryEnvelope: 'Envelope de Recuperação',
      device: 'Registro de aparelho',
    },
  },
  refound: {
    steps: {
      warn: 'Ler os avisos',
      auth: 'Confirmar que é você',
      phrase: 'Anotar a nova frase',
      confirm: 'Confirmar a frase',
      password: 'Escolher a nova senha local',
    },
    title: 'Refundar o cofre',
    intro:
      'Se outra pessoa pode ter a Chave Mestra (uma Frase de Recuperação ou senha de exportação exposta, uma aposentadoria que você não fez, um aparelho que você não pareou), refunde o cofre: o que este aparelho tem passa para um cofre novo, com chaves totalmente novas.',
    start: 'Refundar o cofre…',
    before: 'Antes de refundar',
    warnSync:
      'Antes, sincronize este aparelho com todos os outros que ainda estão com você: as alterações que não estão neste aparelho se perdem. Depois, substitua o cofre de cada um dos outros aparelhos por pareamento com este e destrua os backups do cofre antigo: eles ainda o abrem com a Frase de Recuperação antiga.',
    warnRetired:
      'Este aparelho foi aposentado, então não pode sincronizar antes: as alterações que só existem em outros aparelhos se perdem. Se um aparelho não aposentado ainda está com você, refunde por ele.',
    warnTrash:
      'A lixeira e o histórico de todos os itens são esvaziados. Antes, restaure da lixeira o que você ainda precisar.',
    openTrash: 'Abrir a lixeira',
    warnCorrupt: 'Registros que este aparelho não consegue ler e que não são levados: {n}.',
    warnCopied:
      'Refundar protege só o que acontece depois: quem já copiou o cofre antigo continua com ele.',
    warnRejected:
      'Este aparelho recusou registros de {names}, feitos por uma versão mais nova do app. Eles não estão neste aparelho e serão perdidos: atualize o app e sincronize com esses aparelhos antes.',
    understand:
      'Entendo que as alterações que não estão neste aparelho, a lixeira e o histórico se perdem, e que os outros aparelhos e os backups antigos ficam com o cofre antigo.',
    understandRejected: 'Entendo que os registros de {names} se perdem.',
    continue: 'Continuar',
    authIntro:
      'Confirme que é você com a senha local deste cofre, ou com a passkey de desbloqueio dele.',
    auth: 'Senha local',
    authSubmit: 'Confirmar',
    authPasskey: 'Usar a passkey de desbloqueio',
    wrong: 'Senha incorreta.',
    passkeyCancelled: 'O pedido da passkey de desbloqueio foi fechado.',
    passkeyFailed: 'A passkey de desbloqueio não abriu o cofre. Use a senha.',
    phraseTitle: 'A Frase de Recuperação do cofre novo',
    passwordIntro: 'Escolha a senha local do cofre novo neste aparelho.',
    password: 'Nova senha local',
    confirmPassword: 'Repita a nova senha local',
    submit: 'Refundar',
    working: 'Refundando o cofre…',
    busy: 'O BlindVault está ocupado em outra janela. Tente de novo quando ela terminar.',
    done: 'O cofre foi refundado. Faça agora um backup do cofre novo, substitua por pareamento com este o cofre dos outros aparelhos e destrua os backups do cofre antigo. Uma passkey de desbloqueio pode ser configurada de novo em Configurações.',
  },
  templates: {
    login: 'Login',
    'secure-note': 'Nota segura',
    card: 'Cartão de pagamento',
    identity: 'Identidade',
    'developer-credential': 'Credencial de desenvolvedor',
    'crypto-wallet': 'Carteira de criptomoedas',
    document: 'Documento',
  },
  templateHints: {
    login: 'Usuário, senha, site e 2FA.',
    'secure-note': 'Texto livre e anexos.',
    card: 'Número, validade e código de segurança.',
    identity: 'Seus dados pessoais.',
    'developer-credential': 'Tokens e chaves de acesso.',
    'crypto-wallet': 'Frase-semente e dados da carteira.',
    document: 'Um arquivo guardado no cofre.',
  },
  roles: {
    'login.username': 'Usuário',
    'login.password': 'Senha',
    'login.url': 'Site',
    'card.cardholder': 'Titular',
    'card.number': 'Número do cartão',
    'card.expiry': 'Validade',
    'card.cvv': 'Código de segurança',
    'card.pin': 'PIN',
    'identity.firstName': 'Nome',
    'identity.lastName': 'Sobrenome',
    'identity.birthDate': 'Data de nascimento',
    'identity.email': 'E-mail',
    'identity.phone': 'Telefone',
    'identity.address': 'Endereço',
    'developer-credential.provider': 'Provedor',
    'developer-credential.baseUrl': 'URL base',
    'developer-credential.keyId': 'ID da chave',
    'developer-credential.secret': 'Segredo',
    'crypto-wallet.walletName': 'Nome da carteira',
    'crypto-wallet.network': 'Rede',
    'crypto-wallet.seedPhrase': 'Frase-semente',
    'crypto-wallet.passphrase': 'Frase-senha',
    'crypto-wallet.derivationPath': 'Caminho de derivação',
    'crypto-wallet.address': 'Endereço da carteira',
    'document.documentType': 'Tipo de documento',
    'document.number': 'Número do documento',
    'document.fullName': 'Nome completo',
    'document.issuer': 'Emissor',
    'document.issueDate': 'Data de emissão',
    'document.expiryDate': 'Data de validade',
  },
};

export const LANGUAGES = ['en', 'pt-BR'] as const;
export type Language = (typeof LANGUAGES)[number];

export const MESSAGES: Record<Language, Messages> = { en, 'pt-BR': ptBR };

/** The first supported language of the browser’s list, by primary subtag; `en` otherwise. */
export function pickLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const primary = tag.toLowerCase().split('-')[0];
    if (primary === 'pt') return 'pt-BR';
    if (primary === 'en') return 'en';
  }
  return 'en';
}

/** `text` with each `{name}` replaced by `values[name]`. */
export function format(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(
    /\{(\w+)(?:\|([^|}]*)\|([^|}]*))?\}/g,
    (whole, name: string, one?: string, other?: string) => {
      const value = values[name];
      if (value === undefined) return whole;
      return (value === '1' ? one : other) ?? value;
    },
  );
}

/** The localized name of a template role, or `undefined` for one this app does not know. */
export function roleName(m: Messages, templateId: string, role: string): string | undefined {
  const key = `${templateId}.${role}`;
  return Object.hasOwn(m.roles, key) ? m.roles[key as keyof Messages['roles']] : undefined;
}
