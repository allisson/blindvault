// Password health (§13.1, D361, D362): the logins with a repeated or a weak password, computed while
// this page is open and held only by its state. It shows titles, never a password (CRYPTO-INV-035).

import { type VaultSession } from '@blindvault/vault';
import { type ReactNode, useEffect, useId, useState } from 'react';

import { type VaultController } from '../app/controller';
import { type Navigation } from '../app/nav';
import { type Login, type Rating, loginsOf, repeated } from '../app/password-health';
import { subtitle } from '../app/row';
import { useLanguage } from '../i18n/context';
import { format } from '../i18n/messages';
import { Alert, Button, TARGET } from './components';
import { Icon, type IconName } from './icons';
import { Avatar } from './ItemRow';
import { level } from './Strength';

/** How many titles the detail's note names before it only counts them. */
const NAMED = 3;

/** Under a repeated password on the detail: the other logins that hold it, and the page. */
export function RepeatedNote({
  titles,
  nav,
}: {
  readonly titles: readonly string[];
  readonly nav: Navigation;
}) {
  const { messages: m, language } = useLanguage();
  return (
    <div
      data-testid="repeated-note"
      className="mt-2 flex flex-wrap items-center gap-x-3 rounded-control bg-warning-soft px-3 py-1 text-copy text-warning-text"
    >
      <Icon name="triangle-alert" className="size-4" />
      <span className="min-w-0 flex-1 basis-40 break-words">
        {titles.length > NAMED
          ? format(m.health.alsoInMany, { count: String(titles.length) })
          : format(m.health.alsoIn, { titles: new Intl.ListFormat(language).format(titles) })}
      </span>
      <button
        type="button"
        className={`${TARGET} font-semibold underline underline-offset-2`}
        onClick={() => {
          nav.openSettings('health');
        }}
      >
        {m.health.show}
      </button>
    </div>
  );
}

/** A login of a list, and why its password is weak in the list of the weak ones (D369). */
type Row = Login & Partial<Pick<Rating, 'reason'>>;

function Rows({ logins, nav }: { readonly logins: readonly Row[]; readonly nav: Navigation }) {
  const m = useLanguage().messages;
  return (
    <ul className="mx-5 divide-y divide-line">
      {logins.map(({ id, item, reason }) => (
        <li key={id.join()} className="flex items-center gap-3 py-rail">
          <Avatar title={item.title} />
          <span className="flex min-w-0 flex-1 flex-col gap-[0.125rem]">
            <span className="text-base font-semibold break-words">{item.title}</span>
            <span className="text-sm break-words text-muted">{subtitle(item)}</span>
            {reason ? (
              <span className="text-sm text-warning-text">{m.health.reasons[reason]}</span>
            ) : null}
          </span>
          <Button
            small
            variant="secondary"
            className="shrink-0"
            aria-label={`${m.health.open}: ${item.title}`}
            onClick={() => {
              // Over this page, so Back returns to it.
              nav.open({ name: 'item', id });
            }}
          >
            {m.health.open}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Group({
  title,
  intro,
  testId,
  children,
}: {
  readonly title: string;
  readonly intro: string;
  readonly testId: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-testid={testId} className="flex flex-col gap-2">
      <h2 id={id} className="text-heading">
        {title}
      </h2>
      <p className="text-sm text-action">{intro}</p>
      {children}
    </section>
  );
}

const CARD = 'rounded-card border border-line bg-raised';

function Empty({
  icon,
  title,
  children,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center">
      <span
        aria-hidden="true"
        className="flex size-14 items-center justify-center rounded-card bg-success-soft text-success"
      >
        <Icon name={icon} className="size-6!" />
      </span>
      <h2 className="text-title">{title}</h2>
      {children}
    </div>
  );
}

export function PasswordHealth({
  controller,
  session,
  nav,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
}) {
  const { messages: m, language } = useLanguage();
  const h = m.health;
  // The logins as the page opened; opening it again checks them again.
  const [logins] = useState(() => loginsOf(session, new Intl.Collator(language).compare));
  const [groups] = useState(() => repeated(logins));
  const [check, setCheck] = useState<{
    readonly done: number;
    readonly weak: readonly Row[];
    readonly failed: boolean;
  }>({ done: 0, weak: [], failed: false });

  useEffect(() => {
    const stop = new AbortController();
    // At the lock itself, not at the render that follows it (CRYPTO-INV-035).
    const unsubscribe = controller.subscribe(() => {
      if (controller.status.kind !== 'unlocked') stop.abort();
    });
    setCheck({ done: 0, weak: [], failed: false });
    const fail = () => {
      if (!stop.signal.aborted) setCheck((c) => ({ ...c, failed: true }));
    };
    if (!controller.rater) fail();
    controller.rater
      ?.check(
        logins.map((l) => l.password),
        (index, { score, reason }) => {
          setCheck((c) => {
            const login = logins[index];
            const weak =
              login && level(score) === 'weak' ? [...c.weak, { ...login, reason }] : c.weak;
            return { ...c, done: index + 1, weak };
          });
        },
        stop.signal,
      )
      .catch(fail);
    return () => {
      unsubscribe();
      stop.abort();
    };
  }, [controller, logins]);

  const { done, weak, failed } = check;
  const total = logins.length;
  const running = !failed && done < total;
  const checked = format(h.checked, { count: String(total) });
  const progress = format(h.progress, { done: String(done), total: String(total) });
  const clean = !running && !failed && groups.length === 0 && weak.length === 0;

  return (
    <div className="flex flex-col gap-[1.375rem]" data-testid="health" data-running={running}>
      <p className="flex gap-chip rounded-[0.75rem] bg-accent-soft px-rail py-3 text-sm">
        <span className="flex h-5 items-center">
          <Icon name="lock" className="size-4" />
        </span>
        <span>{h.note}</span>
      </p>
      {groups.length > 0 ? (
        <Group title={h.repeated} intro={h.repeatedIntro} testId="health-repeated">
          {groups.map((group) => (
            <div key={group[0]?.id.join()} className={CARD}>
              <h3 className="flex items-center gap-2 px-5 pt-rail pb-1 text-sm font-[650] text-warning-text">
                <Icon name="copy" className="size-4" />
                {format(h.group, { count: String(group.length) })}
              </h3>
              <Rows logins={group} nav={nav} />
            </div>
          ))}
        </Group>
      ) : null}
      {weak.length > 0 ? (
        <Group title={h.weak} intro={h.weakIntro} testId="health-weak">
          <div className={CARD}>
            <Rows logins={weak} nav={nav} />
          </div>
        </Group>
      ) : null}
      {running ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted" data-testid="health-progress">
            {progress}
          </p>
          <progress
            className="h-2 w-full appearance-none overflow-hidden rounded-full border border-control bg-subtle [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-subtle [&::-webkit-progress-value]:bg-accent"
            aria-label={progress}
            max={total}
            value={done}
          />
        </div>
      ) : null}
      {failed ? <Alert data-testid="health-failed">{h.failed}</Alert> : null}
      {/* Always in the page, so a screen reader hears the end of the check and not each step. */}
      <div role="status">
        {running || failed ? null : total === 0 ? (
          <Empty icon="key-round" title={h.noLogins}>
            <p className="text-action">{h.noLoginsHint}</p>
          </Empty>
        ) : clean ? (
          <Empty icon="check" title={h.none}>
            <p className="text-action">{checked}</p>
            <p className="max-w-md text-sm text-muted">{h.noBreaches}</p>
          </Empty>
        ) : (
          <p className="text-sm text-muted" data-testid="health-checked">
            {checked}
          </p>
        )}
      </div>
    </div>
  );
}
