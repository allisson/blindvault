import { describe, expect, it } from 'vitest';

import { type ReadyInput, readyAdvice, readyLinks } from './ready';

const CREATED: ReadyInput = {
  ready: { start: 'created' },
  devices: 'only-device',
  passkeys: true,
  exportable: true,
};
const RESTORED: ReadyInput = {
  ready: { start: 'restored', openedWith: 'phrase' },
  devices: 'readmit',
  passkeys: true,
  exportable: true,
};

describe('Vault ready steps (§13.3, D198, D316)', () => {
  it('after a creation: the phrase written down, a backup, then pairing another device', () => {
    expect(readyAdvice(CREATED)).toEqual(['phrase', 'backup', 'pair']);
  });

  it('after a restore by the phrase with other devices: re-admission, backup', () => {
    expect(readyAdvice(RESTORED)).toEqual(['readmit', 'backup']);
  });

  it('recommends Check Recovery Phrase only after a restore by the export password (D43)', () => {
    expect(
      readyAdvice({ ...RESTORED, ready: { start: 'restored', openedWith: 'password' } }),
    ).toEqual(['check-phrase', 'readmit', 'backup']);
    expect(readyAdvice(RESTORED)).not.toContain('check-phrase');
    expect(readyAdvice(CREATED)).not.toContain('check-phrase');
  });

  it('recommends pairing instead of re-admission when no other device is left (D119, D186)', () => {
    expect(readyAdvice({ ...RESTORED, devices: 'only-device' })).toEqual(['pair', 'backup']);
  });

  it('recommends neither when the device is registered among others', () => {
    expect(readyAdvice({ ...RESTORED, devices: undefined })).toEqual(['backup']);
  });

  it('never offers re-admission after a creation', () => {
    expect(readyAdvice({ ...CREATED, devices: 'readmit' })).toEqual(['phrase', 'backup', 'pair']);
  });

  it('offers no backup where the vault cannot export', () => {
    expect(readyAdvice({ ...CREATED, exportable: false })).toEqual(['phrase', 'pair']);
    expect(
      readyAdvice({
        ...RESTORED,
        ready: { start: 'restored', openedWith: 'password' },
        exportable: false,
      }),
    ).toEqual(['check-phrase', 'readmit']);
  });

  it('after a pairing: a backup, as the pair start of section 13.3 lists (D203)', () => {
    const paired: ReadyInput = { ...CREATED, ready: { start: 'paired' }, devices: undefined };
    expect(readyAdvice(paired)).toEqual(['backup']);
    expect(readyAdvice({ ...paired, exportable: false })).toEqual([]);
  });
});

describe('Vault ready links (D316)', () => {
  it('after a creation: passkey unlock, then an import', () => {
    expect(readyLinks(CREATED)).toEqual(['passkey', 'import']);
  });

  it('offers biometric unlock in the passkey’s place on Android, with a strong biometric (D292)', () => {
    expect(readyLinks({ ...CREATED, passkeys: false, keystore: true })).toEqual([
      'keystore',
      'import',
    ]);
    expect(readyLinks({ ...CREATED, passkeys: false, keystore: false })).toEqual(['import']);
  });

  it('offers the import only after a creation', () => {
    expect(readyLinks(RESTORED)).toEqual(['passkey']);
    expect(readyLinks({ ...CREATED, ready: { start: 'paired' }, passkeys: false })).toEqual([]);
  });
});
