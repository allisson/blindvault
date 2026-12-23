import { useSyncExternalStore } from 'react';

import { type Build, type VersionLock } from '../app/version-lock';
import { useMessages } from '../i18n/context';
import { RELEASES_URL } from './About';
import { Button, Card, TARGET } from './components';
import { Icon } from './icons';

/**
 * The extension's changed build, before any vault opens (extension.md §8.2): the last confirmed
 * build and the running one in a card, the running one in the accent, then its release and Confirm
 * (D316).
 */
export function VersionLockScreen({ versionLock }: { readonly versionLock: VersionLock }) {
  const m = useMessages();
  const state = useSyncExternalStore(versionLock.subscribe, versionLock.getState);
  if (state.kind !== 'changed') {
    return <Card title={m.app.name}>{m.start.starting}</Card>;
  }
  return (
    <Card title={m.versionLock.title}>
      <div data-testid="version-lock" className="flex flex-col gap-4">
        <p className="text-muted">{m.versionLock.intro}</p>
        <dl className="overflow-hidden rounded-card border border-line bg-raised text-copy">
          <div className="flex flex-col gap-1 px-4 py-3">
            <dt className="text-muted">{m.versionLock.previous}</dt>
            <dd data-testid="version-lock-previous">
              {state.previous ? <BuildText build={state.previous} /> : m.versionLock.unknown}
            </dd>
          </div>
          <div className="flex flex-col gap-1 border-t border-line bg-accent-soft px-4 py-3">
            <dt className="font-semibold text-accent-text">{m.versionLock.running}</dt>
            <dd data-testid="version-lock-running">
              <BuildText build={state.running} />
            </dd>
          </div>
        </dl>
        <p className="text-sm text-muted">{m.versionLock.verify}</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <a
            href={`${RELEASES_URL}/tag/v${state.running.version}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`${TARGET} inline-flex items-center gap-2 text-sm font-semibold text-accent-text underline`}
          >
            <Icon name="globe" />
            {m.versionLock.release}
          </a>
          <Button
            onClick={() => {
              versionLock.confirm();
            }}
          >
            {m.versionLock.confirm}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function BuildText({ build }: { readonly build: Build }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="font-mono text-base font-semibold">{build.version}</span>
      <code className="text-xs break-all select-all">{build.hash}</code>
    </span>
  );
}
