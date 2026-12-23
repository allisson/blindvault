// The storage state (overview §7, §13.2, D55, D119, D196): the "This device" section of Settings,
// with the last backup and the last sync (D34, D226), and the storage warnings the vault notices
// show (`Notices.tsx`, D316). The Safari warning before unlock is in `components.tsx`, with the
// cards.

import { type StorageStatus } from '@blindvault/storage';
import { type VaultSession } from '@blindvault/vault';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { type VaultController } from '../app/controller';
import { devicesOf, lastSyncOf } from '../app/devices';
import { type StorageWarning, safariTab, storageWarnings } from '../app/storage-state';
import { useLanguage } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { platform } from '../platform';
import type { Platform } from '../platform/platform';
import { Button, Notice } from './components';
import { Icon } from './icons';

const KB = 1000;

/** `n` bytes in decimal units, as the storage state shows them. */
export function bytes(language: string, n: number): string {
  const [value, unit] =
    n >= KB ** 3
      ? [n / KB ** 3, 'gigabyte']
      : n >= KB ** 2
        ? [n / KB ** 2, 'megabyte']
        : n >= KB
          ? [n / KB, 'kilobyte']
          : [n, 'byte'];
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit,
    // The short "byte" has no plural ("42 byte"); the long one does, in both languages (D318).
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: 1,
  }).format(value);
}

export function percent(language: string, usage: number, quota: number): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(
    usage / quota,
  );
}

/**
 * The storage state's texts on a platform. The Android app's data is never evicted: it goes only
 * with the app or its data, and `persist()` always answers `false` there (android.md §11, D298).
 */
export function storageTexts(m: Messages, kind: Platform['kind']) {
  const android = kind === 'android';
  return {
    notKeptOnly: android ? m.storage.androidNotKeptOnly : m.storage.notKeptOnly,
    nearlyFull: android ? m.storage.androidNearlyFull : m.storage.nearlyFull,
    persistence: (persisted: boolean | null): string =>
      android
        ? m.storage.androidKept
        : persisted === true
          ? m.storage.kept
          : persisted === false
            ? m.storage.notKept
            : m.storage.unknown,
    /** Whether asking the browser to keep the storage can change anything. */
    canAsk: !android,
  };
}

export function warningText(
  m: Messages,
  language: string,
  warning: StorageWarning,
  status: StorageStatus | undefined,
): string {
  const texts = storageTexts(m, platform.kind);
  switch (warning) {
    case 'safari-tab':
      return m.storage.safariTab;
    case 'not-kept':
      return texts.notKeptOnly;
    case 'nearly-full':
      return format(texts.nearlyFull, {
        percent: percent(language, status?.usage ?? 0, status?.quota ?? 1),
      });
  }
}

function useStorage(controller: VaultController): StorageStatus | undefined {
  return useSyncExternalStore(controller.storage.subscribe, controller.storage.getState);
}

/** Every warning that applies to the unlocked vault, the most serious first. */
export function useWarnings(controller: VaultController, session: VaultSession) {
  const status = useStorage(controller);
  const warnings = storageWarnings({
    safariTab: safariTab(),
    persisted: status?.persisted ?? null,
    onlyDevice: devicesOf(session).advice === 'only-device',
    usage: status?.usage ?? null,
    quota: status?.quota ?? null,
  });
  return { status, warnings };
}

/** Reads the storage status at unlock and on every return to visible, never by polling (D196). */
export function useStorageRefresh(controller: VaultController): void {
  useEffect(() => {
    void controller.storage.refresh();
    const visible = () => {
      if (document.visibilityState === 'visible') void controller.storage.refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      document.removeEventListener('visibilitychange', visible);
    };
  }, [controller]);
}

/** "This device" in Settings: persistence, storage used, last backup and sync, and every warning (D196, D226). */
export function DeviceStorage({
  controller,
  session,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
}) {
  const { messages: m, language } = useLanguage();
  const { status, warnings } = useWarnings(controller, session);
  const [refused, setRefused] = useState(false);
  const [asking, setAsking] = useState(false);
  const persisted = status?.persisted ?? null;
  const last = session.lastBackupAt;
  // Read again as a sync commits (D225).
  useSyncExternalStore(controller.subscribe, () => controller.sync);
  const lastSync = lastSyncOf(session);
  const when = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' });
  const usage = status?.usage ?? null;
  const quota = status?.quota ?? null;
  const texts = storageTexts(m, platform.kind);
  const known = usage !== null && quota !== null && quota > 0;
  return (
    <section className="flex flex-col gap-4" data-testid="device-storage">
      {/* The page's line: whether the browser keeps this vault's storage (D317). */}
      <p className="-mt-4 text-muted" data-testid="storage-persistence">
        {texts.persistence(persisted)}
      </p>
      <div className="flex flex-col gap-3 rounded-card border border-line bg-raised p-4">
        <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="font-semibold">{m.storage.usageTitle}</span>
          <span className="text-sm text-muted" data-testid="storage-usage">
            {known
              ? format(m.storage.usageValue, {
                  used: bytes(language, usage),
                  quota: bytes(language, quota),
                  percent: percent(language, usage, quota),
                })
              : m.storage.usageUnknown}
          </span>
        </p>
        {/* The text above says it; the bar only shows it (D315). */}
        {known ? (
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-subtle">
            <div
              data-testid="storage-bar"
              className={`h-full rounded-full ${warnings.includes('nearly-full') ? 'bg-warning' : 'bg-accent'}`}
              style={{ width: `${String(Math.min(100, (usage / quota) * 100))}%` }}
            />
          </div>
        ) : null}
        {persisted === false && texts.canAsk ? (
          <Button
            small
            variant="secondary"
            className="self-start"
            disabled={asking}
            onClick={() => {
              setAsking(true);
              setRefused(false);
              // Called in the click itself: Firefox may prompt, and wants the user activation.
              void controller.storage.keep().then((kept) => {
                setAsking(false);
                setRefused(!kept);
              });
            }}
          >
            {m.storage.ask}
          </Button>
        ) : null}
        {refused && persisted === false ? <Notice>{m.storage.refused}</Notice> : null}
      </div>
      <dl className="divide-y divide-line rounded-card border border-line bg-raised px-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
          <dt className="flex flex-1 items-center gap-3">
            <Icon name="upload" className="text-muted" />
            {m.storage.lastBackup}
          </dt>
          <dd className="text-sm text-muted" data-testid="device-last-backup">
            {last === undefined ? m.settings.hintNever : when.format(last)}
          </dd>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
          <dt className="flex flex-1 items-center gap-3">
            <Icon name="refresh-cw" className="text-muted" />
            {m.storage.lastSync}
          </dt>
          <dd className="text-sm text-muted" data-testid="device-last-sync-any">
            {lastSync === undefined
              ? m.settings.hintNever
              : lastSync.name === undefined
                ? when.format(lastSync.at)
                : format(m.storage.lastSyncWith, {
                    date: when.format(lastSync.at),
                    name: lastSync.name,
                  })}
          </dd>
        </div>
      </dl>
      {warnings.length > 0 ? (
        <div className="flex flex-col gap-2" data-testid="storage-warnings">
          {warnings.map((w) => (
            <Notice key={w}>{warningText(m, language, w, status)}</Notice>
          ))}
        </div>
      ) : null}
    </section>
  );
}
