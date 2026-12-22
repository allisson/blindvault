// The contact sheets of the Android app's audit (see capture.audit.ts), as the web's: for each state
// and theme, the two runs and the prototype's artboard side by side at a common height, on grey. The PNGs are read
// from disk and laid out in a page that is set by hand, so nothing is added to the project. The
// states are only known once the runs are done, so four tests each take every fourth one.

import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';

import { type Page, test } from '@playwright/test';

import { OUT, PROTOTYPES, RUNS, THEMES, type Theme } from './lib/env';

const HEIGHT = 750;
const PARTS = 4;

interface Panel {
  readonly label: string;
  readonly url: string;
  readonly width: number;
}

/** A PNG's size, from its header. */
function size(png: Buffer): { width: number; height: number } {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

function panel(file: string, label: string): Panel | undefined {
  if (!existsSync(file)) return undefined;
  const png = readFileSync(file);
  const { width, height } = size(png);
  return {
    label: `${label} · ${String(width)}×${String(height)}`,
    url: `data:image/png;base64,${png.toString('base64')}`,
    width: Math.round((width * HEIGHT) / height),
  };
}

/** Every state some run captured, and the artboard each names. */
function collect(): { states: string[]; artboards: Map<string, string> } {
  const states = new Set<string>();
  for (const run of RUNS) {
    const dir = `${OUT}${run.name}/`;
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir)) {
      const match = /^(.*)-(?:light|dark)\.png$/.exec(file);
      if (match?.[1]) states.add(match[1]);
    }
  }
  const artboards = new Map<string, string>();
  const checks = `${OUT}checks.jsonl`;
  if (existsSync(checks)) {
    for (const line of readFileSync(checks, 'utf8').split('\n')) {
      if (line.trim() === '') continue;
      const entry = JSON.parse(line) as { state: string; artboard: string | null };
      if (entry.artboard) artboards.set(entry.state, entry.artboard);
    }
  }
  return { states: [...states].sort(), artboards };
}

async function sheet(
  page: Page,
  state: string,
  theme: Theme,
  artboard: string | undefined,
): Promise<void> {
  const panels = RUNS.flatMap((run) => {
    const found = panel(`${OUT}${run.name}/${state}-${theme}.png`, run.name);
    return found ? [found] : [];
  });
  if (artboard) {
    const [found] = PROTOTYPES.flatMap(
      (dir) => panel(`${dir}${theme}/${artboard}.png`, `prototype: ${artboard}`) ?? [],
    );
    if (found) panels.push(found);
  }
  if (panels.length === 0) return;
  const gap = 24;
  const width = 2 * gap + panels.reduce((sum, p) => sum + p.width, 0) + gap * (panels.length - 1);
  const html = `<!doctype html><body style="margin:0;background:#8a8a8a;font:13px sans-serif;display:flex;gap:${String(gap)}px;padding:${String(gap)}px;align-items:flex-start;width:${String(width - 2 * gap)}px">${panels
    .map(
      (p) =>
        `<figure style="margin:0"><figcaption style="color:#fff;margin-bottom:6px;white-space:nowrap">${p.label}</figcaption><img style="display:block;height:${String(HEIGHT)}px;width:${String(p.width)}px" src="${p.url}"></figure>`,
    )
    .join('')}</body>`;
  await page.setViewportSize({ width, height: HEIGHT + 2 * gap + 24 });
  await page.setContent(html);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  const dir = `${OUT}sheets/${theme}/`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}${state}.png`, animations: 'disabled' });
}

for (let part = 0; part < PARTS; part++) {
  test(`contact sheets, part ${String(part + 1)} of ${String(PARTS)}`, async ({ page }) => {
    const { states, artboards } = collect();
    for (const [index, state] of states.entries()) {
      if (index % PARTS !== part) continue;
      for (const theme of THEMES) await sheet(page, state, theme, artboards.get(state));
    }
  });
}
