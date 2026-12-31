// The test site the popup and the passkey window are opened over: `https://site.test:<port>/login`,
// a sign-in form with a frame of another origin, `https://ads.test:<port>/frame`, served from this
// computer with a certificate made for the run; each browser maps both names here and takes the
// certificate (chrome.ts, firefox.ts). The driver runs no code in the page's world, so the page
// itself makes the WebAuthn calls when the driver posts it `{ audit: kind }`, and records how each
// ended in `data-result`; `data-patched` says the extension's MAIN-world script replaced the calls.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FRAME_HOST, SITE_HOST } from './env';

/** The page's script: what the driver may ask, and the frame's own create. */
const CALLS = `
  const credentials = navigator.credentials;
  document.documentElement.dataset.patched = String(Object.hasOwn(credentials, 'get'));
  const user = { id: new Uint8Array([1, 2, 3]), name: 'ana@site.test', displayName: 'Ana' };
  const calls = {
    create: () => credentials.create({ publicKey: {
      rp: { name: 'Site' }, user, challenge: new Uint8Array(32).fill(1),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }] } }),
    get: () => credentials.get({ publicKey: {
      challenge: new Uint8Array(32).fill(2), rpId: '${SITE_HOST}' } }),
  };
  addEventListener('message', (event) => {
    const kind = event.data && event.data.audit;
    if (!kind) return;
    if (kind === 'frame-create') {
      document.querySelector('iframe').contentWindow.postMessage({ audit: 'create' }, '*');
      return;
    }
    const call = calls[kind];
    if (!call) return;
    document.documentElement.dataset.result = 'waiting';
    call().then(() => 'ok', (e) => e.name).then((r) => { document.documentElement.dataset.result = r; });
  });
`;

/** The pages that declare a card's or an identity's fields (D371); each leaves one that cannot fit. */
const CARD = `<label>Card number <input autocomplete="cc-number"></label>
  <label>Expiry <input autocomplete="cc-exp" maxlength="4"></label>
  <label>Security code <input autocomplete="cc-csc"></label>`;
const IDENTITY = `<label>Name <input autocomplete="name"></label>
  <label>Email <input type="email" autocomplete="email"></label>
  <label>Address <input autocomplete="address-line1"></label>`;
/** A login's pages (D372): a sign-in with no navigation, and a change with no telling the new password. */
const SIGN_IN = `<div id="app"><label>Email <input name="email" type="email"></label>
  <label>Password <input name="pass" type="password"></label>
  <button onclick="setTimeout(() => { app.textContent = 'Welcome'; }, 700)">Sign in</button></div>`;
const CHANGE = `<form><label>Old <input name="old" type="password"></label>
  <label>New <input name="new" type="password"></label></form>`;
const FORMS: Readonly<Record<string, string>> = {
  '/pay': `<title>Pay</title><form>${CARD}</form>`,
  '/sign-up': `<title>Sign up</title><form>${IDENTITY}</form>`,
  '/checkout': `<title>Checkout</title><form>${IDENTITY}${CARD}</form>`,
  '/app': `<title>Harbor Credit Union</title>${SIGN_IN}`,
  '/change': `<title>Change</title>${CHANGE}`,
};

export interface Site {
  /** `https://site.test:<port>`. */
  readonly origin: string;
  readonly close: () => Promise<void>;
}

function certificate(): { key: Buffer; cert: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), 'blindvault-audit-site-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-keyout',
    key,
    '-out',
    cert,
    '-days',
    '2',
    '-subj',
    `/CN=${SITE_HOST}`,
    '-addext',
    `subjectAltName=DNS:${SITE_HOST},DNS:${FRAME_HOST}`,
  ]);
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

export async function serveSite(): Promise<Site> {
  let port = 0;
  const server = createServer(certificate(), (request, response) => {
    const host = (request.headers.host ?? '').split(':')[0];
    const body =
      host === FRAME_HOST
        ? `<p>ad</p><script>${CALLS}</script>`
        : (FORMS[request.url ?? ''] ??
          `<title>Harbor Credit Union</title>
           <form><label>Email <input name="email" type="email"></label>
           <label>Password <input name="pass" type="password"></label></form>
           <iframe src="https://${FRAME_HOST}:${String(port)}/frame"
             allow="publickey-credentials-create *; publickey-credentials-get *"></iframe>
           <script>${CALLS}</script>`);
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="en"><body>${body}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as AddressInfo).port;
  return {
    origin: `https://${SITE_HOST}:${String(port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
