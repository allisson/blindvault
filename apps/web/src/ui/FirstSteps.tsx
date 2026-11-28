import { type VaultSession } from '@blindvault/vault';
import { useId } from 'react';

import { type Navigation, type SettingsFocus } from '../app/nav';
import { useMessages } from '../i18n/context';
import { Button } from './components';
import { Icon, type IconName } from './icons';

/**
 * The empty vault's first steps (D250), in place of "No items yet.": the vault made, then a first
 * item, an import and a pairing, each opening where it is done. A read-only vault leaves out the
 * steps that write. Each step is a card with its action at its end (D315, D316); beside the list
 * (`pane`) they take the detail's place and its heading's level.
 */
export function FirstSteps({
  session,
  nav,
  pane = false,
}: {
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly pane?: boolean;
}) {
  const m = useMessages();
  const id = useId();
  const settings = (focus: SettingsFocus) => () => {
    nav.openSettings(focus);
  };
  const steps = [
    ...(session.writable
      ? [
          {
            key: 'item',
            icon: 'plus' as IconName,
            text: m.vault.stepItem,
            action: m.vault.stepItemAction,
            go: () => {
              nav.select({ name: 'new' });
            },
          },
          {
            key: 'import',
            icon: 'download' as IconName,
            text: m.vault.stepImport,
            action: m.vault.stepImportAction,
            go: settings('import'),
          },
        ]
      : []),
    {
      key: 'pair',
      icon: 'monitor-smartphone' as IconName,
      text: m.ready.pair,
      action: m.ready.pairAction,
      go: settings('pair'),
    },
  ];
  const Heading = pane ? 'h2' : 'h3';
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3" data-testid="first-steps">
      <Heading id={id} className={pane ? 'text-2xl font-semibold' : 'font-semibold'}>
        {m.vault.firstSteps}
      </Heading>
      <p className="text-sm text-muted">{m.vault.firstStepsIntro}</p>
      <ol className="flex flex-col gap-3">
        <li
          className="flex items-center gap-4 rounded-card border border-line bg-raised p-4 text-sm"
          data-done="true"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink">
            <Icon name="check" label={m.ready.done} className="size-3.5!" />
          </span>
          <span className="leading-6 text-muted">{m.vault.stepCreated}</span>
        </li>
        {steps.map((step, i) => (
          <li
            key={step.key}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-raised p-4 text-sm"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line text-xs font-semibold"
            >
              {i + 2}
            </span>
            <span className="min-w-0 flex-1 basis-40 leading-6">{step.text}</span>
            <Button variant="secondary" className="ms-auto shrink-0" onClick={step.go}>
              <Icon name={step.icon} className="me-2" />
              {step.action}
            </Button>
          </li>
        ))}
      </ol>
    </section>
  );
}
