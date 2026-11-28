// The "Vault ready" screen after a creation, a restore or a pairing (overview §13.3, D198): which
// steps it lists, in the order of section 13.3 as D316 amends it, and which links follow them.

import { type BlobRestore } from '@blindvault/vault';

import { type DeviceAdvice } from './devices';

/** How the vault came to this device, set by the controller until the screen is closed. */
export type Ready =
  | { readonly start: 'created' }
  | {
      readonly start: 'restored';
      readonly openedWith: 'phrase' | 'password';
      /** What step 11 did with the backup's blobs, once it ends (backup-format.md §8, D279). */
      readonly blobs?: BlobRestore;
    }
  /** Joined a pairing (§13.3, D203). */
  | { readonly start: 'paired' };

export type ReadyAdvice = 'phrase' | 'check-phrase' | 'readmit' | 'pair' | 'backup';

/** What "Vault ready" offers as links under its steps (D316). */
export type ReadyLink = 'passkey' | 'keystore' | 'import';

export interface ReadyInput {
  readonly ready: Ready;
  /** `devicesOf(session).advice`. */
  readonly devices: DeviceAdvice | undefined;
  /** Whether this browser can set up passkey unlock. */
  readonly passkeys: boolean;
  /** Whether the Android app can set up the Keystore KEK: a strong biometric enrolled (D292). */
  readonly keystore?: boolean;
  /** Whether the vault can export a backup: it holds its Recovery Envelope (D179). */
  readonly exportable: boolean;
}

/** The steps, in order: after a creation, the phrase written down, a backup, then pairing (D316). */
export function readyAdvice({
  ready,
  devices,
  exportable,
}: Pick<ReadyInput, 'ready' | 'devices' | 'exportable'>): ReadyAdvice[] {
  const advice: ReadyAdvice[] = [];
  if (ready.start === 'created') {
    // Confirmed at its step: shown done.
    advice.push('phrase');
    if (exportable) advice.push('backup');
    // A vault just created is on its only device.
    advice.push('pair');
    return advice;
  }
  // A paired device holds the vault with its pairing peer: a backup is what is left (§13.3).
  if (ready.start === 'paired') {
    if (exportable) advice.push('backup');
    return advice;
  }
  if (ready.openedWith === 'password') advice.push('check-phrase');
  if (devices === 'readmit') advice.push('readmit');
  else if (devices === 'only-device') advice.push('pair');
  if (exportable) advice.push('backup');
  return advice;
}

/**
 * The links under the steps: passkey unlock where the browser has it, biometric unlock in its
 * place on Android (D292), and after a creation, an import into the new vault (D316).
 */
export function readyLinks({
  ready,
  passkeys,
  keystore = false,
}: Pick<ReadyInput, 'ready' | 'passkeys' | 'keystore'>): ReadyLink[] {
  const links: ReadyLink[] = passkeys ? ['passkey'] : keystore ? ['keystore'] : [];
  if (ready.start === 'created') links.push('import');
  return links;
}
