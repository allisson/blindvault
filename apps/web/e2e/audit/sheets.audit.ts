// The contact sheets of the screen audit (see seed.setup.ts).
// It fails when the capture is not whole (see lib/sheets.ts).

import { test } from '@playwright/test';

import { ONLY, OUT, PROTOTYPES, RUNS, THEMES } from './lib/env';
import { draw, plan } from './lib/sheets';

const HEIGHT = 760;
const PARTS = 4;

// The states are only known once the runs are done, so four tests each take every fourth sheet.
for (let part = 0; part < PARTS; part++) {
  test(`contact sheets, part ${String(part + 1)} of ${String(PARTS)}`, async ({ page }) => {
    const sheets = plan({
      out: OUT,
      prototypes: PROTOTYPES,
      runs: RUNS.map((run) => run.name),
      themes: THEMES,
      only: ONLY,
    });
    for (const [index, sheet] of sheets.entries()) {
      if (index % PARTS === part) await draw(page, OUT, sheet, HEIGHT);
    }
  });
}
