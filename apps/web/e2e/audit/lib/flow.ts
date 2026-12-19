// Opening a copy of a saved state, unlocked, and putting it back after a part failed.

import { type Page } from '@playwright/test';

import { type Open, type OpenOptions } from './audit';
import { PASSWORD_A } from './env';
import { unlock } from './ui';

export async function unlocked(
  open: Open,
  state = 'vault',
  password = PASSWORD_A,
  options?: OpenOptions,
): Promise<Page> {
  const page = await open(state, options);
  await unlock(page, password);
  return page;
}

/** Reloads the page and unlocks it again: the list, from wherever the part left it. */
export function reopen(page: Page, password = PASSWORD_A): () => Promise<void> {
  return async () => {
    await page.reload();
    await unlock(page, password);
  };
}
