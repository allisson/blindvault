// The vault steps the audit and the Firefox suite share (capture.audit.ts, e2e/firefox/): a
// creation through the phrase and the password, and a new Login item, in the run's language.

import { variants } from '../../../../web/e2e/audit/lib/i18n';
import { type Driver, type Tab, button, tid, waitFor, waitGone } from './driver';
import { PASSWORD, SECRET } from './env';

/** A field of the item editor, by its label in the run's language. */
export const field = (en: string): string =>
  variants(en)
    .map((label) => tid(`input-${label}`))
    .join(', ');

export async function createVault(d: Driver, host: Tab): Promise<void> {
  // The page's load comes before the app renders its first screen.
  await waitFor(d, host, button('Create a new vault'));
  await d.click(host, button('Create a new vault'));
  await waitFor(d, host, tid('recovery-phrase'));
  const words = await d.run(host, () =>
    Array.from(
      { length: 24 },
      (_, i) =>
        document.querySelector(`[data-testid="phrase-word-${String(i + 1)}"]`)?.textContent ?? '',
    ),
  );
  await d.click(host, button('I wrote them down'));
  await waitFor(d, host, '[data-testid^="confirm-word-"]');
  const positions = await d.run(host, () =>
    Array.from(document.querySelectorAll('[data-testid^="confirm-word-"]'), (el) =>
      Number((el.getAttribute('data-testid') ?? '').replace('confirm-word-', '')),
    ),
  );
  for (const n of positions)
    await d.fill(host, tid(`confirm-word-${String(n)}`), words[n - 1] ?? '');
  await d.click(host, button('Confirm'));
  await waitFor(d, host, tid('new-password'));
  await d.fill(host, tid('new-password'), PASSWORD);
  await d.fill(host, tid('confirm-password'), PASSWORD);
  await d.click(host, button('Create vault'));
  await waitFor(d, host, button('Open the vault'), 90_000);
  await d.click(host, button('Open the vault'));
  await waitGone(d, host, tid('ready'));
}

/** A new item of `template`, its `fields` by their labels in English. */
export async function newItem(
  d: Driver,
  host: Tab,
  template: string,
  title: string,
  fields: Readonly<Record<string, string>>,
): Promise<void> {
  await d.click(host, button('New item'));
  await d.click(host, button(template));
  await waitFor(d, host, tid('item-title'));
  await d.fill(host, tid('item-title'), title);
  for (const [name, value] of Object.entries(fields)) await d.fill(host, field(name), value);
  await d.click(host, button('Save'));
  await waitFor(d, host, `xpath=//h1[normalize-space(.)='${title}']`);
}

export async function newLogin(
  d: Driver,
  host: Tab,
  title: string,
  website: string,
): Promise<void> {
  await d.click(host, button('New item'));
  await d.click(host, button('Login'));
  await waitFor(d, host, tid('item-title'));
  await d.fill(host, tid('item-title'), title);
  await d.fill(host, field('Username'), 'ana.lima');
  await d.fill(host, field('Password'), SECRET);
  await d.fill(host, field('Website'), website);
  await d.click(host, button('Save'));
  await waitFor(d, host, `xpath=//h1[normalize-space(.)='${title}']`);
}
