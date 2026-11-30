import { describe, expect, it } from 'vitest';

import { bytes } from './StorageState';

describe('bytes (D318)', () => {
  it('writes a byte count in the plural: "1 byte", "42 bytes"', () => {
    expect(bytes('en', 1)).toBe('1 byte');
    expect(bytes('en', 42)).toBe('42 bytes');
    expect(bytes('en', 0)).toBe('0 bytes');
    expect(bytes('pt-BR', 1)).toBe('1 byte');
    expect(bytes('pt-BR', 42)).toBe('42 bytes');
    expect(bytes('pt-BR', 999)).toBe('999 bytes');
  });

  it('keeps the short units from a kilobyte up', () => {
    expect(bytes('en', 1000)).toBe('1 kB');
    expect(bytes('en', 1_500_000)).toBe('1.5 MB');
    expect(bytes('pt-BR', 2_000_000_000)).toBe('2 GB');
  });
});
