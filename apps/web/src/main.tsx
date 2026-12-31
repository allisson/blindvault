import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  answerLink,
  mailboxes,
  mqttMailbox,
  nostrMailbox,
  offerLink,
  probeRelay,
  startInitiator,
  startResponder,
} from '@blindvault/sync';
import { App, supported } from './App';
import { startAppearance } from './app/appearance';
import { manifestHash } from './app/build-info';
import { cameraAvailable, heldCameraFirst } from './app/camera';
import { clipboard } from './app/clipboard';
import { VaultController } from './app/controller';
import { Navigation } from './app/nav';
import { framed } from './app/frame';
import { startKdfWorker } from './app/kdf';
import { browserPasskeys } from './app/passkey';
import { startPasswordRater } from './app/password-health';
import { loadStunSettings } from './app/stun-settings';
import { preloadStrength } from './app/strength';
import { UpdateMonitor } from './app/updates';
import { VersionLock, vaultExists } from './app/version-lock';
import { extensionTabs } from './extension/fill';
import { focusHost, hostRuntime, serveHost } from './extension/host';
import { browserSiteSwitch, browserWindows, windowToken } from './extension/passkey-browser';
import { AutomaticOffer, tabLoading, watchTabs } from './extension/save-offer';
import { PasskeyHost } from './extension/passkey-host';
import { nextId } from './extension/rpc';
import { LanguageProvider } from './i18n/context';
import { platform } from './platform';
import { extensionLocks } from './platform/extension';
import { Framed } from './ui/Framed';
import './index.css';

/** The camera port, read at each use: WebKit replaces `navigator.mediaDevices` (e2e/camera.ts). */
const camera = () => (cameraAvailable(navigator) ? navigator.mediaDevices : undefined);

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

// Theme and accent apply before the first render, in a frame too (D231).
startAppearance();

// Inside a frame the app opens nothing: no vault database, no Web Lock, no worker, no manifest and no
// service worker, since `frame-ancestors` cannot be set by <meta> (D83, D193).
if (framed(window)) {
  createRoot(root).render(
    <StrictMode>
      <LanguageProvider>
        <Framed />
      </LanguageProvider>
    </StrictMode>,
  );
} else {
  start(root);
}

function start(root: HTMLElement): void {
  // Every piece of code the app may need after the first unlock loads now: the one Argon2id worker
  // of this window, the strength worker and dictionaries and the QR reader's WASM. The start screen waits for
  // them (D142, D191, D334).
  const kdf = supported() ? startKdfWorker() : undefined;
  const rater = supported() ? startPasswordRater() : undefined;
  // The About screen names the bundle this window loaded: its manifest is read now (D192).
  void manifestHash();
  const controller = new VaultController({
    factory: indexedDB,
    locks: navigator.locks,
    kdf: () => {
      if (!kdf) throw new Error('No Argon2id worker');
      return kdf.port();
    },
    preload: async () => {
      await Promise.all([
        kdf?.ready(),
        rater?.ready(),
        preloadStrength(),
        import('./app/qr-wasm').then((qr) => qr.preloadQr()),
      ]);
    },
    ...(rater ? { rater } : {}),
    storage: navigator.storage,
    // The Android app's alternative is the Keystore KEK: WebAuthn does not run on its origin (D271).
    ...(platform.keystore ? { keystore: platform.keystore } : { passkeys: browserPasskeys() }),
    stun: loadStunSettings,
    ...(typeof RTCPeerConnection === 'undefined'
      ? {}
      : {
          // The side that shows the first code holds the camera before it gathers (D296).
          pairing: { startInitiator: heldCameraFirst(camera, startInitiator), startResponder },
          sync: { offerLink: heldCameraFirst(camera, offerLink), answerLink },
          relay: {
            port: { offerLink, answerLink },
            mailbox: (relays) => {
              const of = (kind: string) => relays.filter((r) => r.kind === kind).map((r) => r.url);
              return mailboxes([
                nostrMailbox({ relays: of('nostr') }),
                mqttMailbox({ relays: of('mqtt') }),
              ]);
            },
            probe: (relay) => probeRelay({ kind: relay.kind, url: relay.url }),
          },
        }),
  });
  const monitor = new UpdateMonitor({
    lock: () => {
      controller.lock();
    },
    reload: () => {
      location.reload();
    },
    allowed: () => controller.updateAllowed,
  });

  // Before the first render, so the monitor watches the update flow as early as it can (D191).
  platform.startUpdates(monitor, {
    idle: () => controller.status.kind !== 'unlocked' && controller.updateAllowed,
    subscribe: controller.subscribe,
  });

  // The extension's version lock reads the build this window loaded (extension.md §8.2). The mode
  // is replaced at build time, so the web build carries none of it.
  const versionLock =
    import.meta.env.MODE === 'extension'
      ? new VersionLock({
          storage: localStorage,
          running: async () => {
            const hash = await manifestHash();
            return hash === undefined ? undefined : { version: __APP_VERSION__, hash };
          },
          vaultExists: () => vaultExists(controller),
        })
      : undefined;
  void versionLock?.start();

  // The session host answers the popup, the confirmation window and the service worker (extension.md
  // §4), and holds the pending passkey request (§7.7).
  const nav = new Navigation();
  const runtime = import.meta.env.MODE === 'extension' ? hostRuntime() : undefined;
  if (runtime) {
    const windows = browserWindows();
    const passkeys = windows
      ? new PasskeyHost({
          app: controller,
          windows,
          answer: (answer) => {
            // No service worker listening: the page's call ends at its own timeout.
            runtime
              .sendMessage({ v: 1, type: 'passkey-answer', id: nextId(), ...answer })
              .catch(() => undefined);
          },
          token: windowToken,
          now: Date.now,
        })
      : undefined;
    const tabs = extensionTabs();
    const saving = browserSiteSwitch('offer');
    const offers =
      tabs && saving
        ? new AutomaticOffer({
            session: () =>
              controller.status.kind === 'unlocked' ? controller.status.session : undefined,
            enabled: () => saving.on(),
            browser: {
              ...tabs,
              loading: tabLoading,
              mark: async (tabId, on, open) => {
                const message = { v: 1, type: 'save-mark', id: nextId(), tabId, on, open };
                const answer = (await runtime.sendMessage(message)) as { opened?: unknown };
                return answer.opened === true;
              },
            },
            now: Date.now,
          })
        : undefined;
    if (offers) {
      watchTabs(offers);
      // The offer ends with this page, and so does its mark.
      addEventListener('pagehide', () => {
        offers.drop();
      });
    }
    // A registration lost in an update comes back at start, and a revoked permission turns both
    // switches off (§7.1, D289, D372).
    void browserSiteSwitch('passkeys')
      ?.restore()
      .catch(() => undefined);
    serveHost(runtime, {
      app: controller,
      activity: () => {
        extensionLocks.touch();
      },
      copied: (seconds) => {
        clipboard.copied(seconds);
      },
      cleared: () => {
        clipboard.clearNow();
      },
      written: () => {
        controller.writtenOutside();
      },
      now: Date.now,
      tabs,
      passkeys,
      offers,
      newItem: (page) => {
        // Under "Vault ready" a new item would open unseen (D198): the tab only comes forward.
        if (!controller.ready) nav.select(page ? { name: 'new', prefill: page } : { name: 'new' });
        focusHost().catch(() => undefined);
      },
    });
  }

  createRoot(root).render(
    <StrictMode>
      <App controller={controller} monitor={monitor} versionLock={versionLock} nav={nav} />
    </StrictMode>,
  );
}
