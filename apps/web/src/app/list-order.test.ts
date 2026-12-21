import { afterEach, expect, test, vi } from 'vitest';

import { comparator, loadListOrder, saveListOrder } from './list-order';

const row = (name: string, physicalMs: number, counter = 0) => ({
  name,
  hlc: { physicalMs, counter, deviceId: new Uint8Array(16) },
});
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

afterEach(() => {
  vi.unstubAllGlobals();
});

test('sorts by name, or the last changed first with the counter breaking a tie', () => {
  const rows = [row('b', 5, 1), row('c', 5, 2), row('a', 1)];
  const names = (order: 'name' | 'changed') =>
    [...rows].sort(comparator(order, byCodePoint)).map((r) => r.name);
  expect(names('name')).toEqual(['a', 'b', 'c']);
  expect(names('changed')).toEqual(['c', 'b', 'a']);
});

test('keeps the choice, and falls back to the name on an unknown value or no storage', () => {
  const held = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => held.set(k, v),
  });
  expect(loadListOrder()).toBe('name');
  saveListOrder('changed');
  expect(loadListOrder()).toBe('changed');
  expect([...held]).toEqual([['blindvault.list-order', 'changed']]);
  held.set('blindvault.list-order', 'size');
  expect(loadListOrder()).toBe('name');

  const refuse = () => {
    throw new Error('denied');
  };
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
  expect(loadListOrder()).toBe('name');
  expect(() => {
    saveListOrder('changed');
  }).not.toThrow();
});
