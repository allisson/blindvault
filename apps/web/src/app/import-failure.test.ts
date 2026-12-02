import { describe, expect, it, vi } from 'vitest';

import { readImport } from './import';

// A parser or the mapping failing past `ImportRejectedError`, as a stack overflow or an encoding
// error of an unforeseen value did (IM-02): the wizard still gets an answer (D332).
vi.mock('@blindvault/vault', async (actual) => {
  const real = await actual<typeof import('@blindvault/vault')>();
  return {
    ...real,
    mapImport: () => {
      throw new RangeError('Maximum call stack size exceeded');
    },
  };
});

describe('import file failing unforeseen (D332)', () => {
  it('answers not-this-format and wipes the bytes', async () => {
    const file = new TextEncoder().encode('name,url,username,password\nA,,u,p');
    expect(await readImport('chrome', file)).toEqual({
      kind: 'rejected',
      reason: 'not-this-format',
    });
    expect(file.every((b) => b === 0)).toBe(true);
  });
});
