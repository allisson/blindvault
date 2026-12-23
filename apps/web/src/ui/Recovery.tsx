// Recovery (§13.1, D361): what is left if this device is lost, a page of Settings › Data also opened
// from the last backup line. Facts and what the app cannot know, with no score.

import { type VaultSession } from '@blindvault/vault';
import { type ReactNode, useId, useSyncExternalStore } from 'react';

import { type VaultController } from '../app/controller';
import { peerSyncState } from '../app/devices';
import { hex } from '../app/ids';
import { type Navigation } from '../app/nav';
import { type RecoveryFacts, recoveryOf } from '../app/recovery';
import { datedYear, shortDate } from '../app/short-date';
import { useLanguage } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { Badge, Button, Tile } from './components';
import { Icon, type IconName } from './icons';

/** The facts, read again as a sync goes live, commits or ends (D225, D349). */
export function useRecovery(controller: VaultController, session: VaultSession): RecoveryFacts {
  // The live peers' IDs joined: a snapshot that compares by value.
  const live = useSyncExternalStore(controller.subscribe, () => {
    const ids = controller.meshSessions
      .filter((s) => peerSyncState(s.stage) === 'live')
      .map((s) => hex(s.peer.deviceId));
    const peer = controller.syncPeer;
    if (peer && peerSyncState(controller.sync) === 'live') ids.push(hex(peer.deviceId));
    return ids.join(' ');
  });
  useSyncExternalStore(controller.subscribe, () => controller.sync);
  useSyncExternalStore(controller.subscribe, () => controller.meshTotal);
  return recoveryOf(session, new Set(live.split(' ')), Date.now());
}

/** The line under the headline: the facts it rests on. */
function reason(m: Messages, language: string, { headline, backup, devices }: RecoveryFacts) {
  const r = m.recovery;
  const date = backup ? shortDate(language, backup.at) : '';
  switch (headline) {
    case 'copy': {
      const good = backup?.recent && backup.phrase === 'current';
      const device = devices.find((d) => d.recent);
      if (!device) return format(r.backupOnly, { date });
      const { name } = device;
      if (device.live || device.at === undefined)
        return format(good ? r.liveBackup : r.live, { name, date });
      const sync = shortDate(language, device.at);
      return format(good ? r.syncedBackup : r.synced, { name, sync, date });
    }
    case 'earlier-phrase':
      return format(r.asksEarlier, { date });
    case 'unsure-phrase':
      return format(r.mayAskEarlier, { date });
    case 'only-this':
      return backup || devices.length > 0 ? r.nothingRecent : r.nothing;
  }
}

/** `text` with its date in bold. */
function Dated({ text, at }: { readonly text: string; readonly at: number }) {
  const { language } = useLanguage();
  const [before, after] = text.split('{date}');
  return (
    <p>
      {before}
      <strong className="font-semibold text-fg">{datedYear(language, at)}</strong>
      {after}
    </p>
  );
}

function FactCard({
  icon,
  title,
  testId,
  action,
  children,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly testId: string;
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-raised p-5"
    >
      <div className="flex items-center gap-3">
        <Tile icon={icon} tone="neutral" />
        <h2 id={id} className="text-heading">
          {title}
        </h2>
      </div>
      <div className="flex flex-1 flex-col items-start gap-2 text-copy text-action">{children}</div>
      <div>{action}</div>
    </section>
  );
}

export function Recovery({
  controller,
  session,
  nav,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
}) {
  const { messages: m, language } = useLanguage();
  const r = m.recovery;
  const facts = useRecovery(controller, session);
  const { headline, backup, devices, phraseCreatedAt } = facts;
  const good = headline === 'copy';
  const unknown = useId();
  return (
    <div className="@container flex flex-col gap-4" data-testid="copies">
      <div
        data-testid="copies-headline"
        data-headline={headline}
        className={`flex gap-3 rounded-card p-5 ${good ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning-text'}`}
      >
        <span className="flex h-7 shrink-0 items-center">
          <Icon name={good ? 'check' : 'triangle-alert'} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold">{r.headline[headline]}</h2>
          <p className="break-words">
            {/* A Portuguese date ends in a period of its own: "21 dez.". */}
            {reason(m, language, facts).replace(/\.\.$/, '.')}
          </p>
        </div>
      </div>
      <div className="grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-3">
        <FactCard
          icon="upload"
          title={r.backup}
          testId="copies-backup"
          action={
            <Button
              small
              variant={good ? 'secondary' : 'primary'}
              className="inline-flex items-center gap-2"
              onClick={() => {
                // Over this page, so Back returns to it.
                nav.open({ name: 'settings', page: 'backup', focus: 'backup' });
              }}
            >
              <Icon name="upload" />
              {r.makeBackup}
            </Button>
          }
        >
          {backup ? (
            <>
              {backup.phrase === 'earlier' ? <Badge tone="warning">{r.earlierBadge}</Badge> : null}
              <Dated
                at={backup.at}
                text={
                  { current: r.madeCurrent, earlier: r.madeEarlier, unsure: r.madeUnsure }[
                    backup.phrase
                  ]
                }
              />
              {backup.changed > 0 ? (
                <p>{format(r.changed, { count: String(backup.changed) })}</p>
              ) : null}
            </>
          ) : (
            <p>{r.madeNever}</p>
          )}
        </FactCard>
        <FactCard
          icon="devices"
          title={r.others}
          testId="copies-devices"
          action={
            devices.length > 0 ? (
              <Button
                small
                variant="secondary"
                onClick={() => {
                  nav.openSettings('devices');
                }}
              >
                {r.showDevices}
              </Button>
            ) : (
              <Button
                small
                variant="secondary"
                className="inline-flex items-center gap-2"
                onClick={() => {
                  nav.openSettings('pair');
                }}
              >
                <Icon name="plus" />
                {r.pair}
              </Button>
            )
          }
        >
          {devices.length > 0 ? (
            <ul className="flex w-full flex-col gap-2">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold break-words text-fg">{d.name}</span>
                    <span>
                      {d.live
                        ? r.liveNow
                        : d.at === undefined
                          ? r.neverSynced
                          : format(r.syncedOn, { date: shortDate(language, d.at) })}
                    </span>
                  </span>
                  {!d.recent && d.at !== undefined ? (
                    <Badge tone="warning" className="shrink-0">
                      {r.overdue}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>{r.noOthers}</p>
          )}
        </FactCard>
        <FactCard
          icon="shield-check"
          title={m.settings.pages.recovery}
          testId="copies-phrase"
          action={
            <Button
              small
              variant="secondary"
              onClick={() => {
                nav.open({ name: 'settings', page: 'recovery', focus: 'recovery' });
              }}
            >
              {r.check}
            </Button>
          }
        >
          {phraseCreatedAt === undefined ? (
            // None, or damaged: the phrase's page says which, and what to do (D179).
            <p>
              {controller.recoveryEnvelope() === 'corrupt'
                ? m.settings.recoveryCorrupt
                : m.settings.recoveryNone}
            </p>
          ) : (
            <Dated
              at={phraseCreatedAt}
              text={
                !backup ? r.createdAlone : backup.phrase === 'current' ? r.createdOpens : r.created
              }
            />
          )}
        </FactCard>
      </div>
      <section aria-labelledby={unknown} className="flex flex-col gap-2 p-1">
        <h2 id={unknown} className="flex items-center gap-2 text-heading">
          <Icon name="info" className="size-4" />
          {r.unknownTitle}
        </h2>
        <ul className="flex list-disc flex-col gap-1 ps-10 text-copy text-action">
          {r.unknown.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
