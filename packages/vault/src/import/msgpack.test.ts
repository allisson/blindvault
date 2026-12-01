import { describe, expect, it } from 'vitest';

import { readMessagePack, wipeMessagePack } from './msgpack';

const bytes = (...b: number[]) => Uint8Array.from(b);
const str = (s: string) => [...new TextEncoder().encode(s)];

describe('readMessagePack (D324)', () => {
  it('reads the types a Proton Pass export uses', () => {
    expect(readMessagePack(bytes(0x00))).toBe(0);
    expect(readMessagePack(bytes(0x7f))).toBe(127);
    expect(readMessagePack(bytes(0xff))).toBe(-1);
    expect(readMessagePack(bytes(0xe0))).toBe(-32);
    expect(readMessagePack(bytes(0xcc, 0xff))).toBe(255);
    expect(readMessagePack(bytes(0xcd, 0x01, 0x00))).toBe(256);
    expect(readMessagePack(bytes(0xce, 0xff, 0xff, 0xff, 0xff))).toBe(0xffffffff);
    expect(readMessagePack(bytes(0xc0))).toBeNull();
    expect(readMessagePack(bytes(0xa3, ...str('abc')))).toBe('abc');
    expect(readMessagePack(bytes(0xd9, 32, ...str('x'.repeat(32))))).toBe('x'.repeat(32));
    expect(readMessagePack(bytes(0x92, 0x01, 0xc0))).toEqual([1, null]);
    expect(readMessagePack(bytes(0xdc, 0x00, 0x02, 0xcc, 0x80, 0x05))).toEqual([128, 5]);
    expect(readMessagePack(bytes(0x82, 0xa1, ...str('c'), 0x90, 0xa1, ...str('v'), 0x01))).toEqual(
      new Map<string, unknown>([
        ['c', []],
        ['v', 1],
      ]),
    );
  });

  it('keeps a key named __proto__ as a key, not a prototype', () => {
    const read = readMessagePack(bytes(0x81, 0xa9, ...str('__proto__'), 0x01));
    expect(read).toEqual(new Map([['__proto__', 1]]));
  });

  it.each([
    ['bin 8', [0xc4, 0x01, 0x00]],
    ['false', [0xc2]],
    ['true', [0xc3]],
    ['float 32', [0xca, 0, 0, 0, 0]],
    ['float 64', [0xcb, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['uint 64', [0xcf, 0, 0, 0, 0, 0, 0, 0, 1]],
    ['int 8', [0xd0, 0x80]],
    ['str 16', [0xda, 0x00, 0x01, 0x61]],
    ['array 32', [0xdd, 0, 0, 0, 0]],
    ['map 16', [0xde, 0x00, 0x00]],
    ['fixext 1', [0xd4, 0x01, 0x00]],
    ['the never-used byte', [0xc1]],
  ])('refuses %s, a type the reader does not take', (_, input) => {
    expect(readMessagePack(bytes(...input))).toBeUndefined();
  });

  it.each([
    ['nothing', []],
    ['trailing bytes', [0x01, 0x02]],
    ['a cut string', [0xa3, 0x61]],
    ['a cut uint 16', [0xcd, 0x01]],
    ['a cut array', [0x92, 0x01]],
    ['a cut array 16 length', [0xdc, 0x00]],
    ['an array 16 longer than its input', [0xdc, 0xff, 0xff, 0x01]],
    ['a map key that is a number', [0x81, 0x01, 0x01]],
    ['a repeated map key', [0x82, 0xa1, 0x61, 0x01, 0xa1, 0x61, 0x02]],
    ['invalid UTF-8', [0xa1, 0xff]],
    ['nesting deeper than 8', [...Array<number>(9).fill(0x91), 0x01]],
  ])('refuses %s', (_, input) => {
    expect(readMessagePack(bytes(...input))).toBeUndefined();
  });

  it('takes nesting 8 deep', () => {
    expect(readMessagePack(bytes(...Array<number>(8).fill(0x91), 0x01))).toEqual([[[[[[[[1]]]]]]]]);
  });
});

describe('wipeMessagePack (D324)', () => {
  it('zero-fills every array of numbers, in arrays and maps, and nothing else', () => {
    const bytes = [1, 2, 3];
    const nested = [[4, 5], 'x'];
    const value = new Map<string, unknown>([
      ['c', bytes],
      ['par', nested],
      ['rid', 'webauthn.io'],
      ['cnt', null],
    ]);
    wipeMessagePack(value as Parameters<typeof wipeMessagePack>[0]);
    expect(bytes).toEqual([0, 0, 0]);
    expect(nested).toEqual([[0, 0], 'x']);
    expect(value.get('rid')).toBe('webauthn.io');
    wipeMessagePack(undefined);
    wipeMessagePack(7);
  });
});
