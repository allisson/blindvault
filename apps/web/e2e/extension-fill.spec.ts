// The function the extension injects to fill a page (extension.md §6.1, D287), run in pages of each
// engine: Playwright cannot load the extension's package in Firefox, so the page side of filling is
// tested here, in Chromium, Firefox and WebKit, and the extension's own pages in apps/extension/e2e.
// The choice of the frame among the probes' results is `fill.ts`'s, unit-tested in `fill.test.ts`.

import { type BrowserContext, type Frame, type Page, expect, test } from '@playwright/test';

import { type InPageOrder, inPage } from '../src/extension/inject';

const SITE = 'https://site.test';
const ADS = 'https://ads.test';

async function serve(context: BrowserContext, pages: Record<string, string>): Promise<void> {
  await context.route(/^https:\/\/(site|ads)\.test\//, (route) => {
    const body = pages[new URL(route.request().url()).href];
    return body === undefined
      ? route.fulfill({ status: 404, body: '' })
      : route.fulfill({ contentType: 'text/html', body: `<!doctype html>${body}` });
  });
}

/** Records the events a fill dispatches, and any submit. */
const RECORDER = `<script>
  window.seen = [];
  addEventListener('input', (e) => seen.push('input:' + e.target.name), true);
  addEventListener('change', (e) => seen.push('change:' + e.target.name), true);
  addEventListener('submit', (e) => { seen.push('submit'); e.preventDefault(); }, true);
  addEventListener('click', () => seen.push('click'), true);
  addEventListener('keydown', () => seen.push('keydown'), true);
</script>`;

async function open(page: Page, body: string): Promise<void> {
  await serve(page.context(), { [`${SITE}/login`]: RECORDER + body });
  await page.goto(`${SITE}/login`);
}

const run = (frame: Frame | Page, order: InPageOrder) => frame.evaluate(inPage, order);
const fill = (
  frame: Frame | Page,
  values: { username?: string; password?: string; code?: string },
) => run(frame, { kind: 'fill', origin: SITE, ...values });
const value = (page: Page, selector: string) => page.locator(selector).inputValue();
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen);

test('fills the user name before the password field and the password, and never submits', async ({
  page,
}) => {
  await open(
    page,
    `<input name="search" type="search">
     <form action="/next"><input name="email" type="email"><input name="pass" type="password">
     <button>Sign in</button></form>`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toEqual({
    origin: SITE,
    password: true,
    focusedPassword: false,
    code: false,
    focusedCode: false,
    focusedText: false,
    card: false,
    focusedCard: false,
    identity: false,
    focusedIdentity: false,
    typed: false,
    asks: true,
    holds: false,
  });
  await expect(fill(page, { username: 'ana@example.com', password: 'hunter2' })).resolves.toBe(
    'filled',
  );
  expect(await value(page, '[name=email]')).toBe('ana@example.com');
  expect(await value(page, '[name=pass]')).toBe('hunter2');
  expect(await value(page, '[name=search]')).toBe('');
  expect(await seen(page)).toEqual(['input:email', 'change:email', 'input:pass', 'change:pass']);
  await expect(page).toHaveURL(`${SITE}/login`);
});

test('takes autocomplete="username", and a field of the password’s form only', async ({ page }) => {
  await open(
    page,
    `<input name="outside" type="text">
     <form><input name="user" autocomplete="username"><input name="nick" type="text">
     <input name="pass" type="password"></form>`,
  );
  await fill(page, { username: 'ana', password: 'p' });
  expect(await value(page, '[name=user]')).toBe('ana');
  expect(await value(page, '[name=nick]')).toBe('');
  expect(await value(page, '[name=outside]')).toBe('');
});

test('skips a field for a new password, and takes the focused password field', async ({ page }) => {
  await open(
    page,
    `<input name="new" type="password" autocomplete="new-password">
     <input name="current" type="password" autocomplete="current-password">
     <input name="other" type="password">`,
  );
  await fill(page, { password: 'p1' });
  expect(await value(page, '[name=current]')).toBe('p1');
  expect(await value(page, '[name=new]')).toBe('');
  await page.locator('[name=other]').focus();
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ focusedPassword: true });
  await fill(page, { password: 'p2' });
  expect(await value(page, '[name=other]')).toBe('p2');
});

test('finds no target on a sign-up page with new-password fields only', async ({ page }) => {
  await open(
    page,
    `<input name="a" type="password" autocomplete="new-password">
     <input name="b" type="password" autocomplete="new-password">`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ password: false });
  await expect(fill(page, { password: 'p' })).resolves.toBe('no-target');
});

test('skips hidden, invisible, disabled and read-only fields', async ({ page }) => {
  await open(
    page,
    `<input name="h1" type="password" style="display:none">
     <input name="h2" type="password" style="visibility:hidden">
     <input name="h3" type="password" disabled>
     <input name="h4" type="password" readonly>
     <input name="ok" type="password">`,
  );
  await fill(page, { password: 'p' });
  for (const name of ['h1', 'h2', 'h3', 'h4']) expect(await value(page, `[name=${name}]`)).toBe('');
  expect(await value(page, '[name=ok]')).toBe('p');
});

test('skips transparent and zero-size fields, but fills one below the fold (E-03)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="t1" type="password" style="opacity:0">
     <div style="opacity:0"><input name="t2" type="password"></div>
     <input name="z1" type="password" style="width:0;height:0;padding:0;border:0">
     <input name="ok" type="password" style="margin-top:3000px">`,
  );
  await expect(fill(page, { password: 'p' })).resolves.toBe('filled');
  for (const name of ['t1', 't2', 'z1']) expect(await value(page, `[name=${name}]`)).toBe('');
  expect(await value(page, '[name=ok]')).toBe('p');
});

test('finds the fields of an open shadow root', async ({ page }) => {
  await open(
    page,
    `<div id="host"></div><script>
       const root = document.getElementById('host').attachShadow({ mode: 'open' });
       root.innerHTML = '<form><input name="u"><input name="p" type="password"></form>';
     </script>`,
  );
  await expect(fill(page, { username: 'ana', password: 'p' })).resolves.toBe('filled');
  const values = await page.evaluate(() => {
    const root = document.getElementById('host')?.shadowRoot;
    return ['u', 'p'].map((n) => root?.querySelector<HTMLInputElement>(`[name=${n}]`)?.value);
  });
  expect(values).toEqual(['ana', 'p']);
});

test('fills a user name alone into the focused field of a page with no password field (D287)', async ({
  page,
}) => {
  await open(page, `<input name="email" type="email"><input name="other" type="text">`);
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({
    password: false,
    focusedText: false,
    card: false,
    focusedCard: false,
    identity: false,
    focusedIdentity: false,
    typed: false,
  });
  await expect(fill(page, { username: 'ana', password: 'p' })).resolves.toBe('no-target');
  await page.locator('[name=email]').focus();
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ focusedText: true });
  await expect(fill(page, { username: 'ana', password: 'p' })).resolves.toBe('filled');
  expect(await value(page, '[name=email]')).toBe('ana');
  expect(await value(page, '[name=other]')).toBe('');
});

test('writes nothing when the page’s origin is no longer the expected one', async ({ page }) => {
  await open(page, `<input name="u"><input name="p" type="password">`);
  await expect(
    run(page, { kind: 'fill', origin: ADS, username: 'ana', password: 'p' }),
  ).resolves.toBe('moved');
  expect(await value(page, '[name=p]')).toBe('');
  expect(await seen(page)).toEqual([]);
});

test('never targets a cross-origin iframe, even with its password field focused', async ({
  page,
}) => {
  await serve(page.context(), {
    [`${SITE}/login`]: `<p>No sign-in here.</p><iframe src="${ADS}/frame"></iframe>`,
    [`${ADS}/frame`]: `<input name="p" type="password" autofocus>`,
  });
  await page.goto(`${SITE}/login`);
  const ads = page.frames().find((f) => f.url().startsWith(ADS));
  if (!ads) throw new Error('no iframe');
  await ads.locator('[name=p]').focus();
  // The probe reports the iframe's own origin, which `chooseFrame` never takes for the top
  // frame's; the top frame has no field to fill.
  await expect(run(ads, { kind: 'probe' })).resolves.toMatchObject({
    origin: ADS,
    focusedPassword: true,
  });
  await expect(run(page, { kind: 'probe' })).resolves.toEqual({
    origin: SITE,
    password: false,
    focusedPassword: false,
    code: false,
    focusedCode: false,
    focusedText: false,
    card: false,
    focusedCard: false,
    identity: false,
    focusedIdentity: false,
    typed: false,
    asks: false,
    holds: false,
  });
  await expect(fill(page, { password: 'p' })).resolves.toBe('no-target');
});

test('fills a declared code field alone, focused or not, and never submits (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<form><input name="other" type="text"><input name="otp" autocomplete="one-time-code"></form>`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({
    code: true,
    focusedCode: false,
  });
  const values = { username: 'ana', password: 'p', code: '012345' };
  await expect(fill(page, values)).resolves.toBe('filled');
  expect(await value(page, '[name=otp]')).toBe('012345');
  expect(await value(page, '[name=other]')).toBe('');
  expect(await seen(page)).toEqual(['input:otp', 'change:otp']);
});

test('fills the user name, the password and the code of one form (D371)', async ({ page }) => {
  await open(
    page,
    `<form><input name="user"><input name="otp" autocomplete="one-time-code">
     <input name="pass" type="password"></form>`,
  );
  await fill(page, { username: 'ana', password: 'p', code: '012345' });
  expect(await value(page, '[name=user]')).toBe('ana');
  expect(await value(page, '[name=pass]')).toBe('p');
  expect(await value(page, '[name=otp]')).toBe('012345');
});

test('never writes the password or the user name into a declared code field (D371)', async ({
  page,
}) => {
  await open(page, `<input name="otp" type="password" autocomplete="one-time-code">`);
  await page.locator('[name=otp]').focus();
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({
    password: false,
    focusedPassword: false,
    focusedCode: true,
  });
  await expect(fill(page, { username: 'ana', password: 'p' })).resolves.toBe('no-target');
  expect(await value(page, '[name=otp]')).toBe('');
  await expect(fill(page, { username: 'ana', password: 'p', code: '012345' })).resolves.toBe(
    'filled',
  );
  expect(await value(page, '[name=otp]')).toBe('012345');
});

for (const [declares, attributes] of [
  ['a number', 'type="number"'],
  ['a numeric keyboard', 'type="text" inputmode="numeric"'],
  ['the code’s length', 'type="tel" maxlength="6"'],
] as const) {
  test(`fills the focused field that declares ${declares} with the code (D371)`, async ({
    page,
  }) => {
    await open(page, `<input name="otp" ${attributes}>`);
    await expect(fill(page, { username: 'ana', code: '012345' })).resolves.toBe('no-target');
    await page.locator('[name=otp]').focus();
    await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ focusedText: true });
    await expect(fill(page, { username: 'ana', code: '012345' })).resolves.toBe('filled');
    expect(await value(page, '[name=otp]')).toBe('012345');
  });
}

for (const [field, attributes, username] of [
  ['a plain text field', 'type="text"', 'ana'],
  ['an email field', 'type="email" inputmode="numeric"', 'ana@example.com'],
  ['a declared user name', 'inputmode="numeric" autocomplete="username"', 'ana'],
  ['a longer numeric field', 'inputmode="numeric" maxlength="14"', 'ana'],
  [
    'a numeric field, for a user name of digits',
    'type="tel" inputmode="numeric"',
    '111.444.777-35',
  ],
] as const) {
  test(`never writes the code into ${field}, which takes the user name (D371)`, async ({
    page,
  }) => {
    await open(page, `<input name="user" ${attributes}>`);
    await page.locator('[name=user]').focus();
    await expect(fill(page, { username, code: '012345' })).resolves.toBe('filled');
    expect(await value(page, '[name=user]')).toBe(username);
  });
}

test('writes no code into one box per digit, a transparent field or an undeclared one (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="d1" maxlength="1" autocomplete="one-time-code"><input name="d2" maxlength="1">`,
  );
  await page.locator('[name=d1]').focus();
  await expect(fill(page, { username: 'ana', code: '012345' })).resolves.toBe('no-target');
  expect(await value(page, '[name=d1]')).toBe('');
  await page.setContent(
    `<input name="t" autocomplete="one-time-code" style="opacity:0"><input name="n" inputmode="numeric">`,
  );
  await expect(fill(page, { code: '012345' })).resolves.toBe('no-target');
  // A password field asks for the password: a numeric field beside it is not guessed to be the code's.
  await page.setContent(`<input name="p" type="password"><input name="n" inputmode="numeric">`);
  await page.locator('[name=n]').focus();
  await fill(page, { password: 'p', code: '012345' });
  expect(await value(page, '[name=n]')).toBe('');
});

test('writes no code when the page’s origin is no longer the expected one (D371)', async ({
  page,
}) => {
  await open(page, `<input name="otp" autocomplete="one-time-code">`);
  await expect(run(page, { kind: 'fill', origin: ADS, code: '012345' })).resolves.toBe('moved');
  expect(await value(page, '[name=otp]')).toBe('');
});

const CARD = { number: '4242424242424242', cardholder: 'ANA LIMA', expiry: '2028-08', cvv: '012' };
const fillCard = (frame: Frame | Page, values: Partial<typeof CARD> = CARD) =>
  run(frame, { kind: 'fill-card', origin: SITE, ...values });

test('fills the declared fields of a card, never submits, and guesses none (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<form><input name="cardnumber"><input name="n" autocomplete="section-a billing cc-number">
     <input name="who" autocomplete="CC-NAME"><input name="exp" autocomplete="cc-exp">
     <input name="csc" type="password" autocomplete="cc-csc webauthn">
     <input name="pin" type="password"><input name="given" autocomplete="cc-given-name"></form>`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({
    card: true,
    focusedCard: false,
  });
  await expect(fillCard(page)).resolves.toEqual({ wrote: true, left: [] });
  for (const [name, written] of [
    ['cardnumber', ''],
    ['n', '4242424242424242'],
    ['who', 'ANA LIMA'],
    ['exp', '08/28'],
    ['csc', '012'],
    ['pin', ''],
    ['given', ''],
  ] as const) {
    expect(await value(page, `[name=${name}]`), name).toBe(written);
  }
  expect(await seen(page)).not.toContain('submit');
  expect(await seen(page)).toContain('change:exp');
});

for (const [attributes, written] of [
  ['placeholder="MM/YYYY"', '08/2028'],
  ['placeholder="MM / AAAA"', '08/2028'],
  ['placeholder="MM / YY" maxlength="7"', '08/28'],
  ['maxlength="7"', '08/2028'],
  ['maxlength="5"', '08/28'],
  ['type="month"', '2028-08'],
] as const) {
  test(`writes the expiry as ${written} into a field with ${attributes} (D371)`, async ({
    page,
  }) => {
    await open(page, `<input name="exp" autocomplete="cc-exp" ${attributes}>`);
    await expect(fillCard(page)).resolves.toEqual({ wrote: true, left: [] });
    expect(await value(page, '[name=exp]')).toBe(written);
  });
}

test('picks the one option of a month and a year, by number (D371)', async ({ page }) => {
  const options = (all: string[]) => all.map((o) => `<option>${o}</option>`).join('');
  await open(
    page,
    `<select name="m" autocomplete="cc-exp-month"><option value="">Month</option>
       <option value="7">July</option><option value="8">August</option></select>
     <select name="y" autocomplete="cc-exp-year">${options(['Year', '27', '28', '29'])}</select>`,
  );
  await expect(fillCard(page)).resolves.toEqual({ wrote: true, left: [] });
  expect(await value(page, '[name=m]')).toBe('8');
  expect(await value(page, '[name=y]')).toBe('28');
  expect(await seen(page)).toEqual(['input:m', 'change:m', 'input:y', 'change:y']);
  await page.setContent(
    `<select name="y" autocomplete="cc-exp-year">${options(['2027', '2028'])}</select>
     <input name="m" type="number" autocomplete="cc-exp-month">`,
  );
  await fillCard(page);
  expect(await value(page, '[name=y]')).toBe('2028');
  expect(await value(page, '[name=m]')).toBe('08');
  await page.setContent(`<input name="y" maxlength="2" autocomplete="cc-exp-year">`);
  await fillCard(page);
  expect(await value(page, '[name=y]')).toBe('28');
});

test('leaves and names a value that does not fit, or an option that is missing or not alone (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="n" maxlength="4" autocomplete="cc-number">
     <input name="exp" type="number" autocomplete="cc-exp">
     <input name="csc" autocomplete="cc-csc">
     <select name="y" autocomplete="cc-exp-year"><option>2026</option></select>
     <select name="m" autocomplete="cc-exp-month"><option value=""></option><option value="7">08</option><option value="8">09</option></select>`,
  );
  await expect(fillCard(page)).resolves.toEqual({ wrote: true, left: ['number', 'expiry'] });
  expect(await value(page, '[name=n]')).toBe('');
  expect(await value(page, '[name=exp]')).toBe('');
  expect(await value(page, '[name=m]')).toBe('');
  expect(await value(page, '[name=csc]')).toBe('012');
  // A number that is not one is never written.
  await page.setContent(`<input name="n" autocomplete="cc-number">`);
  await expect(fillCard(page, { number: 'seethesafe' })).resolves.toEqual({
    wrote: false,
    left: ['number'],
  });
  // A value the card lacks is not one that did not fit.
  await expect(fillCard(page, { cvv: '012' })).resolves.toEqual({ wrote: false, left: [] });
});

test('writes each value once: the focused field, else its form’s, else the first (D371)', async ({
  page,
}) => {
  const form = (n: string) =>
    `<form><input name="n${n}" autocomplete="cc-number"><input name="c${n}" autocomplete="cc-csc"></form>`;
  await open(page, form('1') + form('2'));
  await page.locator('[name=c2]').focus();
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ focusedCard: true });
  await fillCard(page);
  expect(await value(page, '[name=n1]')).toBe('');
  expect(await value(page, '[name=c1]')).toBe('');
  expect(await value(page, '[name=n2]')).toBe('4242424242424242');
  expect(await value(page, '[name=c2]')).toBe('012');
});

test('writes no card into a hidden, transparent, read-only or undeclared field (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="a" autocomplete="cc-number" style="opacity:0">
     <input name="b" autocomplete="cc-number" style="display:none">
     <input name="c" autocomplete="cc-number" readonly>
     <input name="d" autocomplete="off" placeholder="Card number">
     <input name="e" type="hidden" autocomplete="cc-csc">
     <select name="f" autocomplete="cc-exp-month" style="opacity:0"><option></option><option>08</option></select>`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ card: false });
  await page.locator('[name=d]').focus();
  await expect(fillCard(page)).resolves.toEqual({ wrote: false, left: [] });
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
    expect(await value(page, `[name=${name}]`), name).toBe('');
  }
});

test('writes no card when the page’s origin is no longer the confirmed one (D371)', async ({
  page,
}) => {
  await open(page, `<input name="n" autocomplete="cc-number">`);
  await expect(run(page, { kind: 'fill-card', origin: ADS, ...CARD })).resolves.toBe('moved');
  expect(await value(page, '[name=n]')).toBe('');
  expect(await seen(page)).toEqual([]);
});

test('never writes a login into a card’s field, a security code of type password included (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="who" autocomplete="cc-name"><input name="csc" type="password" autocomplete="cc-csc">
     <input name="month" type="number" autocomplete="cc-exp-month">`,
  );
  const values = { username: 'ana', password: 'p', code: '012345' };
  for (const name of ['who', 'csc', 'month']) {
    await page.locator(`[name=${name}]`).focus();
    await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({
      password: false,
      focusedText: false,
    });
    await expect(fill(page, values)).resolves.toBe('no-target');
  }
  for (const name of ['who', 'csc', 'month']) expect(await value(page, `[name=${name}]`)).toBe('');
});

const IDENTITY = {
  firstName: 'Ana',
  lastName: 'Lima',
  email: 'ana@example.com',
  phone: '+55 11 91234-5678',
  birthDate: '1990-05-17',
  address: 'Rua A, 1\nSão Paulo',
};
const fillIdentity = (frame: Frame | Page, values: Partial<typeof IDENTITY> = IDENTITY) =>
  run(frame, { kind: 'fill-identity', origin: SITE, ...values });

test('fills the declared fields of an identity, never submits, and guesses none (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<form><input name="full" autocomplete="name"><input name="first" autocomplete="shipping given-name">
     <input name="last" autocomplete="FAMILY-NAME"><input name="mail" type="email" autocomplete="email">
     <input name="tel" type="tel" autocomplete="mobile tel"><input name="bday" type="date" autocomplete="bday">
     <textarea name="address" autocomplete="street-address"></textarea>
     <input name="email" type="email"><input name="phone" type="tel" placeholder="Phone">
     <input name="nick" autocomplete="nickname"><input name="n" autocomplete="cc-number">
     <input name="zip" autocomplete="postal-code"></form>`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({
    identity: true,
    focusedIdentity: false,
    typed: false,
  });
  await expect(fillIdentity(page)).resolves.toEqual({ wrote: true, left: [] });
  for (const [name, written] of [
    ['full', 'Ana Lima'],
    ['first', 'Ana'],
    ['last', 'Lima'],
    ['mail', 'ana@example.com'],
    ['tel', '+55 11 91234-5678'],
    ['bday', '1990-05-17'],
    ['address', 'Rua A, 1\nSão Paulo'],
    ['email', ''],
    ['phone', ''],
    ['nick', ''],
    ['n', ''],
    ['zip', ''],
  ] as const) {
    expect(await value(page, `[name=${name}]`), name).toBe(written);
  }
  expect(await seen(page)).not.toContain('submit');
  expect(await seen(page)).toContain('change:address');
  // Half a name is the whole of it; a value the identity lacks is not one that did not fit.
  await page.setContent(`<input name="full" autocomplete="name">
    <input name="mail" autocomplete="email">`);
  await expect(fillIdentity(page, { lastName: 'Lima' })).resolves.toEqual({
    wrote: true,
    left: [],
  });
  expect(await value(page, '[name=full]')).toBe('Lima');
});

test('writes an address of one line, and leaves one of several out of a single line (D371)', async ({
  page,
}) => {
  const line = `<input name="line" autocomplete="address-line1">`;
  await open(page, line);
  await expect(fillIdentity(page, { address: 'Rua A, 1' })).resolves.toEqual({
    wrote: true,
    left: [],
  });
  expect(await value(page, '[name=line]')).toBe('Rua A, 1');
  for (const field of [
    line,
    `<textarea name="line" autocomplete="address-line1"></textarea>`,
    `<input name="line" autocomplete="street-address">`,
  ]) {
    await page.setContent(field);
    await expect(fillIdentity(page)).resolves.toEqual({ wrote: false, left: ['address'] });
    expect(await value(page, '[name=line]')).toBe('');
  }
});

test('leaves and names an identity’s value longer than its field, or not a number (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="full" maxlength="5" autocomplete="name"><input name="tel" maxlength="11" autocomplete="tel">
     <textarea name="address" maxlength="8" autocomplete="street-address"></textarea>
     <input name="mail" autocomplete="email"><input name="num" type="number" autocomplete="bday">`,
  );
  await expect(fillIdentity(page)).resolves.toEqual({
    wrote: true,
    left: ['firstName', 'lastName', 'phone', 'address'],
  });
  for (const name of ['full', 'tel', 'address', 'num']) {
    expect(await value(page, `[name=${name}]`), name).toBe('');
  }
});

test('writes an identity once: the focused field’s form, a text area’s included (D371)', async ({
  page,
}) => {
  const form = (n: string) =>
    `<form><input name="m${n}" autocomplete="email"><textarea name="a${n}" autocomplete="street-address"></textarea></form>`;
  await open(page, form('1') + form('2'));
  await page.locator('[name=a2]').focus();
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ focusedIdentity: true });
  await fillIdentity(page);
  for (const name of ['m1', 'a1']) expect(await value(page, `[name=${name}]`)).toBe('');
  expect(await value(page, '[name=m2]')).toBe('ana@example.com');
  expect(await value(page, '[name=a2]')).toBe('Rua A, 1\nSão Paulo');
});

test('writes no identity into a hidden, transparent, read-only or undeclared field (D371)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="a" autocomplete="email" style="opacity:0">
     <div style="opacity:0"><textarea name="b" autocomplete="street-address"></textarea></div>
     <textarea name="c" autocomplete="street-address" readonly></textarea>
     <input name="d" autocomplete="off" placeholder="Email">
     <input name="e" type="hidden" autocomplete="tel">
     <input name="f" type="password" autocomplete="name">
     <input name="g" autocomplete="bday" disabled>`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ identity: false });
  await page.locator('[name=d]').focus();
  await expect(fillIdentity(page)).resolves.toEqual({ wrote: false, left: [] });
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    expect(await value(page, `[name=${name}]`), name).toBe('');
  }
});

test('writes no identity when the page’s origin is no longer the one shown (D371)', async ({
  page,
}) => {
  await open(page, `<input name="m" autocomplete="email">`);
  await expect(run(page, { kind: 'fill-identity', origin: ADS, ...IDENTITY })).resolves.toBe(
    'moved',
  );
  expect(await value(page, '[name=m]')).toBe('');
  expect(await seen(page)).toEqual([]);
});

// Saving a login (extension.md §6.5, D372): what a read takes from the page.
const read = (frame: Frame | Page, origin = SITE) => run(frame, { kind: 'read', origin });

test('reads the user name and the password typed, changing nothing on the page (D372)', async ({
  page,
}) => {
  await open(
    page,
    `<input name="search" type="text" value="shoes">
     <form><input name="email" type="email"><input name="phone" type="tel">
     <input name="pass" type="password"></form>`,
  );
  await expect(read(page)).resolves.toBe('none');
  await page.locator('[name=email]').fill('ana@example.com');
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ typed: false });
  await page.locator('[name=pass]').fill('hunter2');
  await page.evaluate(() => {
    (window as unknown as { seen: string[] }).seen = [];
  });
  const probed = await run(page, { kind: 'probe' });
  expect(probed).toMatchObject({ typed: true });
  expect(JSON.stringify(probed)).not.toContain('hunter2');
  await expect(read(page)).resolves.toEqual({
    userName: 'ana@example.com',
    password: 'hunter2',
    changed: false,
  });
  expect(await seen(page)).toEqual([]);
});

test('reads nothing when the page’s origin is no longer the tab’s (D372)', async ({ page }) => {
  await open(page, `<input name="pass" type="password" value="hunter2">`);
  await expect(read(page, 'https://other.test')).resolves.toBe('moved');
});

test('takes the new password of several, or says it is unclear (D372)', async ({ page }) => {
  const field = (value: string, extra = '') => `<input type="password" value="${value}" ${extra}>`;
  const NEW = 'autocomplete="new-password"';
  for (const [body, expected] of [
    [field('old', 'autocomplete="current-password"') + field('n3w', NEW), 'n3w'],
    [field('old') + field('n3w', NEW) + field('n3w', NEW), 'n3w'],
    [field('old') + field('n3w') + field('n3w'), 'n3w'],
    [field('old') + field('n3w', NEW) + field('n3x', NEW) + field('n3x'), 'n3x'],
    [field('same') + field('same'), 'same'],
    [field('n3w') + field(''), 'n3w'],
    [field('old') + field('n3w'), 'unclear'],
    [field('old') + field('n3w', NEW) + field('n3x', NEW), 'unclear'],
    [field('a') + field('a') + field('b') + field('b'), 'unclear'],
    [field('a') + field('a') + field('a'), 'unclear'],
  ] as const) {
    await page.unrouteAll();
    await open(page, `<form><input name="user" value="ana">${body}</form>`);
    expect(await read(page), body).toEqual(
      expected === 'unclear'
        ? expected
        : { userName: 'ana', password: expected, changed: body.includes('value="old"') },
    );
  }
});

test('reads no code, card, hidden, transparent, disabled or read-only password (D372)', async ({
  page,
}) => {
  await open(
    page,
    `<input type="password" value="123456" autocomplete="one-time-code">
     <input type="password" value="123" autocomplete="cc-csc">
     <input type="password" value="h1" hidden>
     <input type="password" value="h2" style="visibility:hidden">
     <div style="opacity:0"><input type="password" value="h3"></div>
     <input type="password" value="h4" disabled>
     <input type="password" value="h5" readonly>
     <input type="password" value="h6" style="width:0;height:0;border:0;padding:0">`,
  );
  await expect(run(page, { kind: 'probe' })).resolves.toMatchObject({ typed: false });
  await expect(read(page)).resolves.toBe('none');
});

test('still sees a password field disabled, read-only or shown as text, none hidden (D373)', async ({
  page,
}) => {
  for (const [body, asks] of [
    ['<input type="password">', true],
    ['<input type="password" autocomplete="new-password">', true],
    ['<input type="password" disabled>', true],
    ['<input type="password" readonly>', true],
    ['<input type="text" autocomplete="current-password">', true],
    ['<input type="password" hidden>', false],
    ['<div style="opacity:0"><input type="password"></div>', false],
    ['<input type="password" autocomplete="one-time-code">', false],
    ['<input type="password" autocomplete="cc-csc">', false],
    ['<input type="text" value="ana">', false],
    ['', false],
  ] as const) {
    await page.unrouteAll();
    await open(page, body);
    expect(await run(page, { kind: 'probe' }), body).toMatchObject({ asks });
  }
});

test('tells whether a shown password field holds a value, one disabled included (D379)', async ({
  page,
}) => {
  for (const [body, holds] of [
    ['<input type="password">', false],
    ['<input type="password"><input type="password" value="x">', true],
    ['<input type="password" value="x" disabled>', true],
    ['<input type="text" value="x" autocomplete="new-password">', true],
    ['<input type="password"><input type="password" value="x" hidden>', false],
    ['<input value="ana"><input type="password">', false],
  ] as const) {
    await page.unrouteAll();
    await open(page, `<form>${body}</form>`);
    expect(await run(page, { kind: 'probe' }), body).toMatchObject({ asks: true, holds });
  }
});

test('finds the user name of that password’s form, read-only ones included (D372)', async ({
  page,
}) => {
  for (const [body, expected] of [
    ['<input value="ana" readonly>', 'ana'],
    ['<input value="ana" autocomplete="username"><input value="nick">', 'ana'],
    ['<input value="ana"><input type="tel" value="">', 'ana'],
    // A password the page shows as text is never taken for a user name.
    ['<input value="ana"><input value="secret" autocomplete="new-password">', 'ana'],
    ['<input value="123456" autocomplete="one-time-code">', ''],
    ['<input value="ana" hidden>', ''],
    ['', ''],
  ] as const) {
    await page.unrouteAll();
    await open(
      page,
      `<input value="outside"><form>${body}<input type="password" value="hunter2"></form>`,
    );
    expect(await read(page), body).toEqual({
      userName: expected,
      password: 'hunter2',
      changed: false,
    });
  }
});
