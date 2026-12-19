import { expect, test } from '@playwright/test';
import { startScreen } from './create';

// The policy of overview §11 (D83, D91, D350), written out here rather than imported from the build.
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "connect-src 'self' wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "require-trusted-types-for 'script'",
].join('; ');

// A 1×1 transparent PNG, so an image request that got through would load.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test('ships the CSP and the referrer policy by <meta>, before any script (D83, D91, D147)', async ({
  page,
}) => {
  await page.goto('/');
  const csp = page.locator('meta[http-equiv="Content-Security-Policy"]');
  await expect(csp).toHaveAttribute('content', POLICY);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  const order = await page.evaluate(() => {
    const all = [...document.head.children];
    const meta = all.findIndex((e) => e.getAttribute('http-equiv') === 'Content-Security-Policy');
    const script = all.findIndex((e) => e.tagName === 'SCRIPT' || e.tagName === 'LINK');
    return { meta, script };
  });
  expect(order.meta).toBeGreaterThanOrEqual(0);
  expect(order.meta).toBeLessThan(order.script);
});

// Code run by page.evaluate escapes the CSP's eval check, so `eval` is covered by the policy above
// (no 'unsafe-eval'), not here.
test('blocks an inline script, and a connection and an image to another origin (D91)', async ({
  page,
}) => {
  const outside: string[] = [];
  await page.route(/^https?:\/\/outside\.test\//, (route) => {
    outside.push(route.request().url());
    return route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' },
      body: PNG,
    });
  });
  await page.goto('/');
  await startScreen(page);
  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      violations.push(e.effectiveDirective);
    });
    const flags = window as unknown as { inlineRan?: boolean };
    try {
      const script = document.createElement('script');
      script.textContent = 'window.inlineRan = true';
      document.head.append(script);
    } catch {
      // Trusted Types refuse the script text itself where they are enforced.
    }
    // `http:`, since WebKit lets `wss:` match `https:` (D353): the test below covers that.
    const fetched = await fetch('http://outside.test/connect').then(
      () => true,
      () => false,
    );
    const image = await new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => {
        resolve(true);
      };
      img.onerror = () => {
        resolve(false);
      };
      img.src = 'https://outside.test/image.png';
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { inline: flags.inlineRan === true, fetched, image, violations };
  });
  expect(result).toMatchObject({ inline: false, fetched: false, image: false });
  expect(result.violations).toEqual(expect.arrayContaining(['connect-src', 'img-src']));
  expect(outside).toEqual([]);
});

test('loads its fonts from its own origin and blocks a font from another (D316)', async ({
  page,
  baseURL,
}) => {
  const fonts: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'font') fonts.push(r.url());
  });
  const outside: string[] = [];
  await page.route('https://outside.test/**', (route) => {
    outside.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  await startScreen(page);
  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      violations.push(e.effectiveDirective);
    });
    await document.fonts.load('16px "Instrument Sans"');
    await document.fonts.load('500 16px "IBM Plex Mono"');
    const own = {
      sans: document.fonts.check('16px "Instrument Sans"'),
      mono: document.fonts.check('500 16px "IBM Plex Mono"'),
    };
    const foreign = await new FontFace('Outside', 'url(https://outside.test/font.woff2)')
      .load()
      .then(
        () => true,
        () => false,
      );
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { own, foreign, violations };
  });
  expect(result).toMatchObject({ own: { sans: true, mono: true }, foreign: false });
  expect(result.violations).toContain('font-src');
  // Chromium reports the blocked request as a font request; it never reaches the network.
  expect(outside).toEqual([]);
  const loaded = fonts.filter((url) => !url.startsWith('https://outside.test/'));
  expect(loaded.length).toBeGreaterThan(0);
  for (const url of loaded) expect(new URL(url).origin).toBe(new URL(baseURL ?? '').origin);
});

// The relays are the user's (D349), so `connect-src` allows any `wss:` host (D350). CSP Level 3 also
// matches `wss:` against `https:`, which WebKit follows and Chromium and Firefox do not (D353): the
// test pins each engine, so a change in one fails here. `ws:` and `http:` stay closed everywhere.
// No `routeWebSocket`: it replaces the page's WebSocket, which the CSP would then never see.
test('allows wss: and refuses ws: and http: to another host; https: only in WebKit (D350, D353)', async ({
  page,
  browserName,
}) => {
  const outside: string[] = [];
  await page.route(/^https?:\/\/outside\.test\//, (route) => {
    outside.push(route.request().url());
    return route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      body: 'ok',
    });
  });
  await page.goto('/');
  await startScreen(page);
  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      violations.push(`${e.effectiveDirective} ${e.blockedURI}`);
    });
    const fetched = (url: string) =>
      fetch(url).then(
        () => true,
        () => false,
      );
    const http = await fetched('http://outside.test/connect');
    const https = await fetched('https://outside.test/connect');
    const open = (url: string) => {
      try {
        new WebSocket(url).onerror = () => undefined;
      } catch {
        // Some engines throw on a connection the CSP refuses; the violation is reported either way.
      }
    };
    open('ws://outside.test/');
    open('wss://relay.invalid/');
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { http, https, violations };
  });
  const refused = (prefix: string) =>
    result.violations.some((each) => each.startsWith(`connect-src ${prefix}`));
  const webkit = browserName === 'webkit';
  expect(result.http).toBe(false);
  expect(refused('http://outside.test')).toBe(true);
  expect(result.https).toBe(webkit);
  expect(refused('https://outside.test')).toBe(!webkit);
  expect(refused('ws://outside.test'), result.violations.join(', ')).toBe(true);
  expect(refused('wss://relay.invalid'), result.violations.join(', ')).toBe(false);
  expect(outside).toEqual(webkit ? ['https://outside.test/connect'] : []);
});

test('requires Trusted Types where the browser supports them (D83)', async ({ page }) => {
  await page.goto('/');
  await startScreen(page);
  const result = await page.evaluate(() => {
    if (!('trustedTypes' in window)) return 'unsupported';
    try {
      document.createElement('div').innerHTML = '<b>x</b>';
      return 'accepted';
    } catch {
      return 'refused';
    }
  });
  test.skip(result === 'unsupported', 'this browser has no Trusted Types');
  expect(result).toBe('refused');
});

test('sends no Referer header, even to its own origin (D147)', async ({ page }) => {
  await page.goto('/');
  await startScreen(page);
  const request = page.waitForRequest((r) => r.url().endsWith('/referrer-probe'));
  await page.evaluate(() => {
    void fetch('/referrer-probe').catch(() => undefined);
  });
  expect(await (await request).headerValue('referer')).toBeNull();
});
