import { describe, expect, it, vi } from 'vitest';

import {
  type FrameResult,
  type TabsPort,
  chooseDeclaredFrame,
  chooseFrame,
  declares,
  fillDeclaredTab,
  fillTab,
} from './fill';
import { type InPageOrder } from './inject';

const SITE = 'https://site.example';
const OTHER = 'https://ads.example';

function frame(
  frameId: number,
  origin: string,
  fields: {
    password?: boolean;
    focusedPassword?: boolean;
    code?: boolean;
    focusedCode?: boolean;
    focusedText?: boolean;
    card?: boolean;
    focusedCard?: boolean;
    identity?: boolean;
    focusedIdentity?: boolean;
    typed?: boolean;
    asks?: boolean;
    holds?: boolean;
  } = {},
): FrameResult<unknown> {
  return {
    frameId,
    result: {
      origin,
      password: fields.password ?? false,
      focusedPassword: fields.focusedPassword ?? false,
      code: fields.code ?? false,
      focusedCode: fields.focusedCode ?? false,
      focusedText: fields.focusedText ?? false,
      card: fields.card ?? false,
      focusedCard: fields.focusedCard ?? false,
      identity: fields.identity ?? false,
      focusedIdentity: fields.focusedIdentity ?? false,
      typed: fields.typed ?? false,
      asks: fields.asks ?? false,
      holds: fields.holds ?? false,
    },
  };
}

describe('chooseFrame (extension.md §6.1 step 6, D287)', () => {
  it('takes the frame whose password field has the focus', () => {
    const frames = [
      frame(0, SITE, { password: true }),
      frame(4, SITE, { password: true, focusedPassword: true }),
    ];
    expect(chooseFrame(frames, SITE)).toBe(4);
  });

  it('never takes a frame of another origin, even with the focus', () => {
    const frames = [
      frame(0, SITE),
      frame(4, OTHER, { password: true, focusedPassword: true }),
      frame(5, OTHER, { focusedText: true }),
    ];
    expect(chooseFrame(frames, SITE)).toBeUndefined();
  });

  it('takes the top frame with a password field, before another frame with one', () => {
    const frames = [frame(3, SITE, { password: true }), frame(0, SITE, { password: true })];
    expect(chooseFrame(frames, SITE)).toBe(0);
  });

  it('takes the first frame with a password field when the top frame has none', () => {
    const frames = [
      frame(0, SITE),
      frame(3, SITE, { password: true }),
      frame(4, SITE, { password: true }),
    ];
    expect(chooseFrame(frames, SITE)).toBe(3);
  });

  it('takes a focused text field for a user name alone, only with no password field', () => {
    expect(chooseFrame([frame(0, SITE, { focusedText: true })], SITE)).toBe(0);
    const frames = [frame(0, SITE, { focusedText: true }), frame(2, SITE, { password: true })];
    expect(chooseFrame(frames, SITE)).toBe(2);
  });

  it('takes a declared code field after a password field, and before a focused text field (D371)', () => {
    const code = [frame(0, SITE, { focusedText: true }), frame(2, SITE, { code: true })];
    expect(chooseFrame(code, SITE)).toBe(2);
    expect(chooseFrame([...code, frame(3, SITE, { password: true })], SITE)).toBe(3);
    const focused = [
      frame(0, SITE, { code: true }),
      frame(2, SITE, { code: true, focusedCode: true }),
    ];
    expect(chooseFrame(focused, SITE)).toBe(2);
    expect(
      chooseFrame([frame(2, SITE, { code: true }), frame(0, SITE, { code: true })], SITE),
    ).toBe(0);
  });

  it('never takes a code field of another origin (D371)', () => {
    const frames = [frame(0, SITE), frame(4, OTHER, { code: true, focusedCode: true })];
    expect(chooseFrame(frames, SITE)).toBeUndefined();
  });

  it('ignores a result that is not a probe’s', () => {
    expect(chooseFrame([{ frameId: 0, result: 'filled' }], SITE)).toBeUndefined();
    expect(chooseFrame([{ frameId: 0, result: null }], SITE)).toBeUndefined();
  });
});

function tabs(probed: FrameResult<unknown>[], filled: unknown) {
  const orders: { frames: 'all' | readonly number[]; order: InPageOrder }[] = [];
  const port: TabsPort = {
    url: () => Promise.resolve(`${SITE}/login`),
    run: vi.fn((_tabId: number, frames: 'all' | readonly number[], order: InPageOrder) => {
      orders.push({ frames, order });
      return Promise.resolve(order.kind === 'probe' ? probed : [{ frameId: 0, result: filled }]);
    }),
  };
  return { port, orders };
}

describe('fillTab (extension.md §6.1)', () => {
  it('probes every frame, then fills the chosen one with the top frame’s origin', async () => {
    const { port, orders } = tabs([frame(0, SITE, { password: true })], 'filled');
    await expect(fillTab(port, 9, SITE, { username: 'ana', password: 'hunter2' })).resolves.toBe(
      'filled',
    );
    expect(orders).toEqual([
      { frames: 'all', order: { kind: 'probe' } },
      {
        frames: [0],
        order: { kind: 'fill', origin: SITE, username: 'ana', password: 'hunter2' },
      },
    ]);
  });

  it('fills nothing on a page with no sign-in field', async () => {
    const { port, orders } = tabs([frame(0, SITE)], 'filled');
    await expect(fillTab(port, 9, SITE, { password: 'x' })).resolves.toBe('no-target');
    expect(orders).toHaveLength(1);
  });

  it('reports a page that navigated between the probe and the fill', async () => {
    const { port } = tabs([frame(0, SITE, { password: true })], 'moved');
    await expect(fillTab(port, 9, SITE, { password: 'x' })).resolves.toBe('moved');
  });

  it('reads an unexpected result, or a script the browser refused, as no target', async () => {
    const { port } = tabs([frame(0, SITE, { password: true })], { done: true });
    await expect(fillTab(port, 9, SITE, { password: 'x' })).resolves.toBe('no-target');
    const refused: TabsPort = {
      url: () => Promise.resolve(undefined),
      run: () => Promise.reject(new Error('Cannot access contents of the page')),
    };
    await expect(fillTab(refused, 9, SITE, { password: 'x' })).resolves.toBe('no-target');
  });
});

describe('the frame of a card (extension.md §6.4, D371)', () => {
  it('takes the focused one, else the top one, else the first that declares a card’s field', () => {
    const [top, third, focused] = [
      frame(0, SITE, { card: true }),
      frame(3, SITE, { card: true }),
      frame(4, SITE, { card: true, focusedCard: true }),
    ];
    expect(chooseDeclaredFrame([top, third, focused], SITE, 'card')).toBe(4);
    expect(chooseDeclaredFrame([third, top], SITE, 'card')).toBe(0);
    expect(chooseDeclaredFrame([frame(0, SITE), third], SITE, 'card')).toBe(3);
  });

  it('never takes a frame of another origin, nor one that declares no field of a card', () => {
    const payment = frame(4, OTHER, { card: true, focusedCard: true });
    const login = frame(0, SITE, { password: true, focusedPassword: true, focusedText: true });
    expect(chooseDeclaredFrame([login, payment], SITE, 'card')).toBeUndefined();
  });

  it('says whether the page declares a card’s field, and a refused script as none', async () => {
    await expect(
      declares(tabs([frame(0, SITE, { card: true })], null).port, 9, SITE),
    ).resolves.toEqual(new Set(['card']));
    await expect(
      declares(tabs([frame(2, OTHER, { card: true, identity: true })], null).port, 9, SITE),
    ).resolves.toEqual(new Set());
    const refused: TabsPort = {
      url: () => Promise.resolve(undefined),
      run: () => Promise.reject(new Error('Cannot access contents of the page')),
    };
    await expect(declares(refused, 9, SITE)).resolves.toEqual(new Set());
  });

  it('fills the chosen frame with the confirmed origin, and names what did not fit', async () => {
    const probed = [frame(0, SITE, { card: true })];
    const { port, orders } = tabs(probed, { wrote: true, left: ['expiry'] });
    await expect(
      fillDeclaredTab(port, 9, SITE, {
        kind: 'card',
        values: { number: '4242', expiry: '2028-08' },
      }),
    ).resolves.toEqual(['expiry']);
    expect(orders[1]).toEqual({
      frames: [0],
      order: { kind: 'fill-card', origin: SITE, number: '4242', expiry: '2028-08' },
    });
    for (const [result, outcome] of [
      ['moved', 'moved'],
      [{ wrote: false, left: [] }, 'no-target'],
      [{ wrote: false, left: ['number'] }, ['number']],
      [{ wrote: true, left: ['pin'] }, 'no-target'],
      [{ wrote: true }, 'no-target'],
      ['filled', 'no-target'],
    ] as const) {
      await expect(
        fillDeclaredTab(tabs(probed, result).port, 9, SITE, {
          kind: 'card',
          values: { number: '4242' },
        }),
      ).resolves.toEqual(outcome);
    }
    const none = tabs([frame(0, SITE, { password: true })], null);
    await expect(
      fillDeclaredTab(none.port, 9, SITE, { kind: 'card', values: { number: '4242' } }),
    ).resolves.toBe('no-target');
    expect(none.orders).toHaveLength(1);
  });
});

describe('the frame of an identity (extension.md §6.4, D371)', () => {
  it('takes the focused one, else the top one, else the first, never one of another origin', () => {
    const top = frame(0, SITE, { identity: true });
    const inner = frame(3, SITE, { identity: true });
    const focused = frame(4, SITE, { identity: true, focusedIdentity: true });
    const ad = frame(5, OTHER, { identity: true, focusedIdentity: true });
    expect(chooseDeclaredFrame([ad, top, inner, focused], SITE, 'identity')).toBe(4);
    expect(chooseDeclaredFrame([ad, inner, top], SITE, 'identity')).toBe(0);
    expect(chooseDeclaredFrame([frame(0, SITE, { card: true }), inner], SITE, 'identity')).toBe(3);
    expect(
      chooseDeclaredFrame([frame(0, SITE, { card: true }), ad], SITE, 'identity'),
    ).toBeUndefined();
  });

  it('fills the chosen frame with the origin shown, and takes only an identity’s fields as left', async () => {
    const probed = [frame(0, SITE, { card: true }), frame(3, SITE, { identity: true })];
    await expect(declares(tabs(probed, null).port, 9, SITE)).resolves.toEqual(
      new Set(['card', 'identity']),
    );
    const what = { kind: 'identity', values: { email: 'ana@example.com' } } as const;
    const { port, orders } = tabs(probed, { wrote: true, left: ['email'] });
    await expect(fillDeclaredTab(port, 9, SITE, what)).resolves.toEqual(['email']);
    expect(orders[1]).toEqual({
      frames: [3],
      order: { kind: 'fill-identity', origin: SITE, email: 'ana@example.com' },
    });
    const odd = tabs(probed, { wrote: true, left: ['number'] });
    await expect(fillDeclaredTab(odd.port, 9, SITE, what)).resolves.toBe('no-target');
    await expect(fillDeclaredTab(tabs(probed, 'moved').port, 9, SITE, what)).resolves.toBe('moved');
  });
});
