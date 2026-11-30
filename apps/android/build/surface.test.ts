import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// The shell paints the window, behind the system bars and before the page loads, in the page's
// surface color (D314, D316): ShellWebView.kt's constants are apps/web's `--bv-surface`.

const root = join(import.meta.dirname, '..');
const kotlin = readFileSync(
  join(root, 'app/src/main/java/io/github/allisson/blindvault/ShellWebView.kt'),
  'utf8',
);
const css = readFileSync(join(root, '../web/src/index.css'), 'utf8');

function shell(name: string): string | undefined {
  return new RegExp(`${name} = 0xFF([0-9A-F]{6})\\.toInt\\(\\)`).exec(kotlin)?.[1]?.toLowerCase();
}

function surface(selector: string): string | undefined {
  const at = css.indexOf(selector);
  return /--bv-surface: #([0-9a-f]{6});/.exec(css.slice(at))?.[1];
}

describe('the shell window color', () => {
  it('is the light theme surface', () => {
    expect(shell('SURFACE_LIGHT')).toBe(surface("[data-theme='light'] {"));
  });
  it('is the dark theme surface', () => {
    expect(shell('SURFACE_DARK')).toBe(surface("[data-theme='dark'] {"));
  });
});
