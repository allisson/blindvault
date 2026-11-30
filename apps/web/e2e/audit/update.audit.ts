// The update dialog and the changed service worker of the screen audit (see seed.setup.ts), served by
// a host of their own whose deployment the test switches, as e2e/update.spec.ts does.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

import { type Page, expect } from '@playwright/test';

import { MANIFEST, writeManifest } from '../../build/asset-manifest';
import { attempt, snap, test } from './lib/audit';
import { PASSWORD_A } from './lib/env';
import { L } from './lib/i18n';
import { createVault, tid } from './lib/ui';

const DIST = new URL('../../dist/', import.meta.url).pathname;

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.txt': 'text/plain',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

class Host {
  root = '';
  #server: Server | undefined;
  url = '';

  async start(): Promise<void> {
    this.#server = createServer((request, response) => {
      const path = new URL(request.url ?? '/', 'http://host').pathname;
      const file = normalize(join(this.root, path === '/' ? 'index.html' : path));
      readFile(file).then(
        (body) => {
          response.writeHead(200, {
            'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
            'cache-control': 'no-cache',
          });
          response.end(body);
        },
        () => {
          response.writeHead(404).end();
        },
      );
    });
    await new Promise<void>((resolve) => this.#server?.listen(0, 'localhost', resolve));
    const address = this.#server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    this.url = `http://localhost:${String(address.port)}/`;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.#server?.close(resolve));
  }
}

let work = '';
const host = new Host();

test.beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'blindvault-audit-'));
  await host.start();
});

test.afterAll(async () => {
  await host.stop();
  await rm(work, { recursive: true, force: true });
});

/** A deployment derived from the build: another version, maybe a changed sw.js. */
async function deploy(
  name: string,
  change: { version?: string; worker?: boolean } = {},
): Promise<{ root: string; hash: string }> {
  const root = join(work, name);
  await cp(DIST, root, { recursive: true });
  if (change.version) {
    await writeFile(join(root, 'version.txt'), `${change.version}\n`);
    const index = join(root, 'index.html');
    const html = await readFile(index, 'utf8');
    await writeFile(
      index,
      html.replace('<head>', `<head><meta name="e2e-deploy" content="${change.version}">`),
    );
  }
  if (change.worker) {
    await writeFile(
      join(root, 'sw.js'),
      `${await readFile(join(root, 'sw.js'), 'utf8')}\n// next\n`,
    );
  }
  await writeManifest(root);
  const manifest = await readFile(join(root, MANIFEST));
  return { root, hash: createHash('sha256').update(manifest).digest('hex') };
}

/** Opens the app under its service worker, which serves it from the cache from then on. */
async function openControlled(page: Page): Promise<void> {
  await page.goto(host.url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

/** The app comes back into view: it looks for a changed sw.js and an asset update (D162). */
async function becomeVisible(page: Page): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

test('an update is offered', async ({ open }) => {
  const page = await open(undefined, { goto: false });
  await attempt(['update'], async () => {
    host.root = (await deploy('first')).root;
    await openControlled(page);
    await createVault(page, PASSWORD_A);
    const version = (
      JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
        version: string;
      }
    ).version;
    host.root = (await deploy('next', { version: `${version}-next` })).root;
    await becomeVisible(page);
    await expect(page.getByRole('dialog', { name: L('Update available') })).toBeVisible({
      timeout: 60_000,
    });
    await expect(tid(page, 'update-hash')).toBeVisible();
    await snap(page, 'update', 'Atualizar');
  });
});

test('the host serves a changed service worker', async ({ open }) => {
  const page = await open(undefined, { goto: false });
  await attempt(['sw-changed'], async () => {
    host.root = (await deploy('first')).root;
    await openControlled(page);
    await createVault(page, PASSWORD_A);
    host.root = (await deploy('worker', { version: '0.0.3-worker', worker: true })).root;
    await becomeVisible(page);
    await expect(tid(page, 'changed-worker')).toBeVisible({ timeout: 60_000 });
    await snap(page, 'sw-changed', 'Service-worker');
  });
});
