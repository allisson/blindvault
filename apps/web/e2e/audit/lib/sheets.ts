// The contact sheets of the three screen audits (web, extension, Android): for each state and theme,
// the runs and the prototype's artboards side by side at a common height, on grey. The PNGs are read
// from disk and laid out in a page that is set by hand, so nothing is added to the project. A sheet
// with a panel missing reads as a screen that matches, so `plan` refuses the capture instead (D365).

import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';

import { type Page } from '@playwright/test';

export interface Capture {
  /** The capture's folder, with a final slash. */
  readonly out: string;
  /** The prototypes' folders, the one that prevails first, each with a final slash. */
  readonly prototypes: readonly string[];
  readonly runs: readonly string[];
  readonly themes: readonly string[];
  /** The runs of a state that only some of them show; any other state needs every run. */
  readonly only: Readonly<Record<string, readonly string[]>>;
}

export interface Sheet {
  readonly state: string;
  readonly theme: string;
  readonly panels: readonly { readonly label: string; readonly file: string }[];
}

function lines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as T);
}

/** Every sheet of a finished capture. Throws with each PNG that is missing, a run's or an artboard's. */
export function plan({ out, prototypes, runs, themes, only }: Capture): Sheet[] {
  const states = new Set<string>();
  for (const run of runs) {
    if (!existsSync(`${out}${run}`)) continue;
    for (const file of readdirSync(`${out}${run}`)) {
      const state = /^(.*)-(?:light|dark)\.png$/.exec(file)?.[1];
      if (state) states.add(state);
    }
  }
  for (const { state } of lines<{ state: string }>(`${out}skips.jsonl`)) states.add(state);
  const artboards = new Map<string, Set<string>>();
  for (const entry of lines<{ state: string; artboard: string | null }>(`${out}checks.jsonl`)) {
    if (!entry.artboard) continue;
    artboards.set(entry.state, (artboards.get(entry.state) ?? new Set()).add(entry.artboard));
  }

  const missing: string[] = states.size === 0 ? [`any capture in ${out}`] : [];
  const sheets = [...states].sort().flatMap((state) =>
    themes.map((theme) => {
      const panels = (only[state] ?? runs).map((run) => {
        const file = `${out}${run}/${state}-${theme}.png`;
        if (!existsSync(file)) missing.push(`${run}/${state}-${theme}.png`);
        return { label: run, file };
      });
      for (const artboard of [...(artboards.get(state) ?? [])].sort()) {
        // `phase-11/Main` names the phase of an artboard whose name a later phase reuses.
        const [name, phase] = artboard.split('/').reverse();
        const file = prototypes
          .filter((dir) => !phase || dir.endsWith(`/${phase}/`))
          .map((dir) => `${dir}${theme}/${name ?? ''}.png`)
          .find((path) => existsSync(path));
        if (file) panels.push({ label: `prototype: ${artboard}`, file });
        else missing.push(`artboard ${theme}/${artboard}.png, which ${state} names`);
      }
      return { state, theme, panels };
    }),
  );
  if (missing.length > 0) throw new Error(`The capture is not whole:\n${missing.join('\n')}`);
  return sheets;
}

/** Lays `sheet` out in `page` and writes it to `sheets/<theme>/<state>.png`. */
export async function draw(page: Page, out: string, sheet: Sheet, height: number): Promise<void> {
  const panels = sheet.panels.map(({ label, file }) => {
    const png = readFileSync(file);
    // A PNG's size, from its header.
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    return {
      label: `${label} · ${String(w)}×${String(h)}`,
      url: `data:image/png;base64,${png.toString('base64')}`,
      width: Math.round((w * height) / h),
    };
  });
  const gap = 24;
  const width = 2 * gap + panels.reduce((sum, p) => sum + p.width, 0) + gap * (panels.length - 1);
  const html = `<!doctype html><body style="margin:0;background:#8a8a8a;font:13px sans-serif;display:flex;gap:${String(gap)}px;padding:${String(gap)}px;align-items:flex-start;width:${String(width - 2 * gap)}px">${panels
    .map(
      (p) =>
        `<figure style="margin:0"><figcaption style="color:#fff;margin-bottom:6px;white-space:nowrap">${p.label}</figcaption><img style="display:block;height:${String(height)}px;width:${String(p.width)}px" src="${p.url}"></figure>`,
    )
    .join('')}</body>`;
  await page.setViewportSize({ width, height: height + 2 * gap + 24 });
  await page.setContent(html);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  const dir = `${out}sheets/${sheet.theme}/`;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}${sheet.state}.png`, animations: 'disabled' });
}
