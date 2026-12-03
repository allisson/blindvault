import { useEffect, useState } from 'react';

import { manifestHash } from '../app/build-info';
import { useMessages } from '../i18n/context';
import type { Messages } from '../i18n/messages';
import { platform } from '../platform';
import type { Platform } from '../platform/platform';
import { Icon } from './icons';

export const RELEASES_URL = 'https://github.com/allisson/blindvault/releases';

/** A value read once, `null` while it is read. */
export function useRead(
  read: (() => Promise<string | undefined>) | undefined,
): string | undefined | null {
  const [value, setValue] = useState<string | undefined | null>(read ? null : undefined);
  useEffect(() => {
    if (!read) return;
    let live = true;
    void read().then((v) => {
      if (live) setValue(v);
    });
    return () => {
      live = false;
    };
  }, [read]);
  return value;
}

/**
 * How to check a release outside the app: the served files on the web, the unzipped APK's
 * `assets/web` in the Android app (android.md §10, D300), the unpacked store package in the
 * extension (extension.md §8.2). The command is the same.
 */
export function aboutVerify(m: Messages, kind: Platform['kind']): string {
  if (kind === 'android') return m.about.verifyApk;
  if (kind === 'extension') return m.about.verifyPackage;
  return m.about.verify;
}

/**
 * The running build's version and manifest hash, and on Android the signing certificate's SHA-256,
 * informational only (§11, D192, android.md §10).
 */
export function AboutBuild() {
  const m = useMessages();
  const hash = useRead(manifestHash);
  const certificate = useRead(platform.signingCertificate);
  return (
    <div data-testid="about" className="flex flex-col gap-4 text-sm">
      {/* The version beside its name, each hash under its own (D317). */}
      <dl className="divide-y divide-line rounded-card border border-line bg-raised px-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
          <dt className="text-muted">{m.about.version}</dt>
          <dd data-testid="about-version" className="font-mono text-base">
            {__APP_VERSION__}
          </dd>
        </div>
        <div className="flex flex-col gap-1 py-3">
          <dt className="text-muted">{m.about.hash}</dt>
          <dd>
            {hash === null ? (
              m.start.starting
            ) : hash === undefined ? (
              m.about.unavailable
            ) : (
              <code data-testid="about-hash" className="text-xs break-all select-all">
                {hash}
              </code>
            )}
          </dd>
        </div>
        {platform.signingCertificate && (
          <div className="flex flex-col gap-1 py-3">
            <dt className="text-muted">{m.about.certificate}</dt>
            <dd>
              {certificate === null ? (
                m.start.starting
              ) : certificate === undefined ? (
                m.about.unavailable
              ) : (
                <code data-testid="about-certificate" className="text-xs break-all select-all">
                  {certificate}
                </code>
              )}
            </dd>
          </div>
        )}
      </dl>
      {/* The claim of D337, never without what it does not cover. */}
      <div data-testid="about-post-quantum" className="flex flex-col gap-2 px-1">
        <p>{m.about.postQuantum}</p>
        <p className="text-muted">{m.about.postQuantumLimits}</p>
      </div>
      <div className="flex flex-col gap-2 rounded-card bg-subtle p-4">
        <p>{m.about.informational}</p>
        <p>
          {aboutVerify(m, platform.kind)}{' '}
          {/* It breaks between its words where it does not fit, as with the system's text at 115 % (D320). */}
          <code>shasum -a 256 -c asset-manifest.txt</code>
        </p>
      </div>
      <a
        href={RELEASES_URL}
        target="_blank"
        rel="noopener noreferrer"
        // An outlined button, as the prototype draws it (D316).
        className="flex min-h-10 items-center justify-center gap-2 rounded-control border border-control bg-raised px-4 font-semibold text-fg pointer-coarse:min-h-11 hover:bg-subtle"
      >
        <Icon name="external-link" />
        {m.about.releases}
      </a>
    </div>
  );
}
