import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { type Capture, plan } from './sheets';

let root = '';
let capture: Capture;

function write(path: string, text = ''): void {
  mkdirSync(`${root}${path}`.replace(/\/[^/]*$/, ''), { recursive: true });
  writeFileSync(`${root}${path}`, text);
}

beforeEach(() => {
  root = `${mkdtempSync(`${tmpdir()}/sheets-`)}/`;
  capture = {
    out: `${root}out/`,
    prototypes: [`${root}new/`, `${root}old/`],
    runs: ['phone', 'desktop'],
    themes: ['light'],
    only: { drawer: ['phone'] },
  };
  write('out/phone/list-light.png');
  write('out/desktop/list-light.png');
  write('out/phone/drawer-light.png');
  write(
    'out/checks.jsonl',
    '{"state":"list","artboard":"Lista"}\n{"state":"list","artboard":"Lista-celular"}\n{"state":"drawer","artboard":null}\n',
  );
  write('new/light/Lista.png');
  write('old/light/Lista.png');
  write('old/light/Lista-celular.png');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it('puts every run and every artboard a state names on its sheet', () => {
  const [drawer, list] = plan(capture);
  expect(drawer?.panels.map((p) => p.label)).toEqual(['phone']);
  expect(list?.panels.map((p) => p.file.slice(root.length))).toEqual([
    'out/phone/list-light.png',
    'out/desktop/list-light.png',
    'new/light/Lista.png',
    'old/light/Lista-celular.png',
  ]);
});

it('refuses a capture with a run missing', () => {
  rmSync(`${root}out/desktop`, { recursive: true });
  expect(() => plan(capture)).toThrow('desktop/list-light.png');
});

it('refuses a state no run reached', () => {
  write('out/skips.jsonl', '{"run":"phone","state":"health","reason":"timeout"}\n');
  expect(() => plan(capture)).toThrow('phone/health-light.png');
});

it('refuses an artboard no prototype has', () => {
  rmSync(`${root}old/light/Lista-celular.png`);
  expect(() => plan(capture)).toThrow('artboard light/Lista-celular.png, which list names');
});

it('refuses an empty capture', () => {
  rmSync(`${root}out`, { recursive: true });
  expect(() => plan(capture)).toThrow('any capture');
});
