// The contact sheets of the Android app's audit (see capture.audit.ts).
// It fails when the capture is not whole (see the web's lib/sheets.ts).

import { test } from '@playwright/test';

import { draw, plan } from '../../../web/e2e/audit/lib/sheets';
import { ONLY, OUT, PROTOTYPES, RUNS, THEMES } from './lib/env';

const HEIGHT = 750;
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
