import { describe, expect, it } from 'vitest';

import { hex } from './ids';
import { type RecoverySource, recoveryOf } from './recovery';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 21);
const id = (n: number) => new Uint8Array(16).fill(n);
const OWN = id(1);
const NONE: ReadonlySet<string> = new Set();

function device(n: number, { retired = false, registeredAt = NOW - 100 * DAY } = {}) {
  return {
    deviceId: id(n),
    hlc: { physicalMs: 0, counter: 0, deviceId: id(n) },
    device: {
      publicKey: new Uint8Array(32),
      displayName: `Device ${String(n)}`,
      retired,
      registeredAt,
    },
    unknownKeys: [],
  };
}

function source({
  others = [],
  syncs = [],
  items = [],
  backup,
  phrase = { phraseCreatedAt: NOW - 100 * DAY, writtenBy: OWN },
}: {
  others?: ReturnType<typeof device>[];
  syncs?: [Uint8Array, number][];
  items?: number[];
  backup?: number;
  phrase?: RecoverySource['recovery'] | null;
} = {}): RecoverySource {
  return {
    deviceId: OWN,
    registered: true,
    retired: false,
    devices: () => [device(1), ...others],
    lastSyncByPeer: syncs,
    lastBackupAt: backup,
    recovery: phrase ?? undefined,
    items: () => items.map((physicalMs) => ({ hlc: { physicalMs, counter: 0, deviceId: OWN } })),
  };
}

const read = (s: RecoverySource, live = NONE) => recoveryOf(s, live, NOW);

describe('the headline (D361)', () => {
  it('says only this device has the recent data with no backup and no other device', () => {
    expect(read(source())).toMatchObject({ headline: 'only-this', devices: [] });
    expect(read(source()).backup).toBeUndefined();
  });

  it('counts a backup of the last 30 days that opens with the current phrase', () => {
    expect(read(source({ backup: NOW - 30 * DAY + 1 })).headline).toBe('copy');
    expect(read(source({ backup: NOW - 30 * DAY })).headline).toBe('only-this');
  });

  it('counts another device synced in the last 30 days, or live now', () => {
    const others = [device(2)];
    const at = (ago: number) => source({ others, syncs: [[id(2), NOW - ago]] });
    expect(read(at(30 * DAY - 1)).headline).toBe('copy');
    expect(read(at(30 * DAY)).headline).toBe('only-this');
    expect(read(at(30 * DAY), new Set([hex(id(2))])).headline).toBe('copy');
  });

  it('never counts a device paired but not synced, nor a retired one', () => {
    expect(read(source({ others: [device(2)] })).headline).toBe('only-this');
    const retired = source({ others: [device(2, { retired: true })], syncs: [[id(2), NOW]] });
    expect(read(retired)).toMatchObject({ headline: 'only-this', devices: [] });
  });

  it('says no recent copy opens with the current phrase when the backup is for an earlier one', () => {
    const phrase = { phraseCreatedAt: NOW - DAY, writtenBy: OWN };
    expect(read(source({ phrase, backup: NOW - 2 * DAY }))).toMatchObject({
      headline: 'earlier-phrase',
      backup: { phrase: 'earlier' },
    });
    // An old one is no recent copy at all, and a synced device is one whatever the backup.
    expect(read(source({ phrase, backup: NOW - 40 * DAY })).headline).toBe('only-this');
    const synced = source({
      phrase,
      backup: NOW - 2 * DAY,
      others: [device(2)],
      syncs: [[id(2), NOW]],
    });
    expect(read(synced).headline).toBe('copy');
  });
});

describe('whether the backup opens with the current phrase', () => {
  const others = [device(2)];
  // Another device changed the phrase 40 days ago, after this one registered.
  const phrase = { phraseCreatedAt: NOW - 40 * DAY, writtenBy: id(2) };

  it('is unsure when the phrase of another device may have arrived after the backup', () => {
    const s = source({ others, phrase, backup: NOW - 35 * DAY, syncs: [[id(2), NOW - 31 * DAY]] });
    expect(read(s).backup?.phrase).toBe('unsure');
    // Recent, with that device retired since: never "another recent copy".
    const alone = source({ phrase, backup: NOW - 5 * DAY, syncs: [[id(2), NOW - DAY]] });
    expect(read(alone)).toMatchObject({ headline: 'unsure-phrase', backup: { phrase: 'unsure' } });
  });

  it('is current with no sync since the backup', () => {
    const s = source({ others, phrase, backup: NOW - DAY, syncs: [[id(2), NOW - 2 * DAY]] });
    expect(read(s).backup?.phrase).toBe('current');
  });

  it('is current for a phrase older than this device', () => {
    const old = { phraseCreatedAt: NOW - 200 * DAY, writtenBy: id(2) };
    const s = source({ others, phrase: old, backup: NOW - 2 * DAY, syncs: [[id(2), NOW]] });
    expect(read(s).backup?.phrase).toBe('current');
  });

  it('is unsure without a readable Recovery Envelope', () => {
    const s = source({ phrase: null, backup: NOW });
    expect(read(s)).toMatchObject({ headline: 'unsure-phrase', backup: { phrase: 'unsure' } });
  });
});

it('counts the items written after the backup', () => {
  const at = NOW - DAY;
  expect(read(source({ backup: at, items: [at - 1, at, at + 1, NOW] })).backup?.changed).toBe(2);
});

it('lists the live devices first, then the latest synced', () => {
  const s = source({
    others: [device(2), device(3), device(4), device(5)],
    syncs: [
      [id(3), NOW - 40 * DAY],
      [id(4), NOW - DAY],
    ],
  });
  expect(read(s, new Set([hex(id(5))])).devices.map((d) => [d.name, d.recent])).toEqual([
    ['Device 5', true],
    ['Device 4', true],
    ['Device 3', false],
    ['Device 2', false],
  ]);
});
