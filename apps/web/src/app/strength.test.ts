import { generatePassphrase, initCrypto } from '@blindvault/crypto';
import { beforeAll, describe, expect, it } from 'vitest';

import { EXPORT_ENTROPY_BITS, EXPORT_GUESSES, estimator, exportStrength } from './strength';

beforeAll(initCrypto);

describe('local password strength (D71)', () => {
  it('requires zxcvbn score 4', async () => {
    const estimate = await estimator('en');
    expect(estimate('password1').acceptable).toBe(false);
    expect(estimate('correct horse battery staple orbit').acceptable).toBe(true);
  });
});

describe('export password strength (D134, D155)', () => {
  it('requires an estimated 10^14 guesses, above the local threshold', async () => {
    const estimate = await estimator('en');
    // Score 4 starts at 10^10 guesses: a password can pass locally and still fail for export.
    const local = 'Tr0ub4dour&3x';
    const strength = estimate(local);
    expect(strength.guesses).toBeGreaterThanOrEqual(1e10);
    expect(strength.guesses).toBeLessThan(EXPORT_GUESSES);
    expect(strength.acceptable).toBe(true);
    expect((await exportStrength('en', local)).acceptable).toBe(false);
    const long = 'correct horse battery staple orbit lantern quiet';
    expect(estimate(long).guesses).toBeGreaterThanOrEqual(EXPORT_GUESSES);
    expect((await exportStrength('en', long)).acceptable).toBe(true);
  });

  it('judges an unchanged generated passphrase by its exact entropy', async () => {
    expect(EXPORT_ENTROPY_BITS).toBeCloseTo(Math.log2(1e14));
    const six = generatePassphrase(6);
    const result = await exportStrength('en', six.value, six);
    expect(result).toMatchObject({ acceptable: true, generated: true });
    const four = generatePassphrase(4);
    expect(four.entropyBits).toBeLessThan(EXPORT_ENTROPY_BITS);
    expect(await exportStrength('en', four.value, four)).toMatchObject({
      acceptable: false,
      generated: true,
    });
  });

  it('falls back to zxcvbn once the generated passphrase is edited', async () => {
    const six = generatePassphrase(6);
    const edited = await exportStrength('en', 'abc', six);
    expect(edited).toMatchObject({ acceptable: false, generated: false });
  });
});

describe('a password the KDF input refuses (R-10)', () => {
  it('is not acceptable, locally or for export, however strong', async () => {
    const strong = 'correct horse battery staple orbit lantern\tquiet';
    expect((await estimator('en'))(strong).acceptable).toBe(false);
    expect((await exportStrength('en', strong)).acceptable).toBe(false);
  });
});

describe('the shared dictionaries', () => {
  it('words the warning in the language asked, back and forth', async () => {
    const [en, pt] = [await estimator('en'), await estimator('pt-BR')];
    const english = en('password').warning;
    const portuguese = pt('password').warning;
    expect(english).not.toBe('');
    expect(portuguese).not.toBe(english);
    expect(en('password').warning).toBe(english);
    expect(pt('password').warning).toBe(portuguese);
  });
});

describe('why a password is weak (D369)', () => {
  it.each([
    ['k7#Qz', 'short'],
    ['x9Kq2mPz', 'short'],
    ['-', 'short'],
    ['password1', 'common'],
    ['12345678', 'common'],
    ['cachorro77', 'word-number'],
    ['dragon2019', 'word-number'],
    ['P@ssw0rd!', 'word-number'],
    ['drowssap', 'word'],
    ['correcthorse', 'word'],
    ['aaaaaaaa', 'repeat'],
    ['abcabcabc', 'repeat'],
    ['abcdefgh', 'sequence'],
    ['19901225', 'date'],
    ['2019', 'date'],
  ])('gives one code of the closed list for %s', async (password, reason) => {
    expect((await estimator('en'))(password).reason).toBe(reason);
    // The code does not depend on the language, which words it.
    expect((await estimator('pt-BR'))(password).reason).toBe(reason);
  });

  it('gives none for a password that is not weak', async () => {
    const strength = (await estimator('en'))('Tulip-Orbit-5528-Granite-Lantern');
    expect(strength.score).toBe(4);
    expect(strength.reason).toBeUndefined();
  });
});
