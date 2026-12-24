import { describe, expect, it, vi } from 'vitest';

import {
  type FrameResult,
  type TabsPort,
  chooseCardFrame,
  chooseFrame,
  declaresCard,
  fillCardTab,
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
    expect(chooseCardFrame([top, third, focused], SITE)).toBe(4);
    expect(chooseCardFrame([third, top], SITE)).toBe(0);
    expect(chooseCardFrame([frame(0, SITE), third], SITE)).toBe(3);
  });

  it('never takes a frame of another origin, nor one that declares no field of a card', () => {
    const payment = frame(4, OTHER, { card: true, focusedCard: true });
    const login = frame(0, SITE, { password: true, focusedPassword: true, focusedText: true });
    expect(chooseCardFrame([login, payment], SITE)).toBeUndefined();
  });

  it('says whether the page declares a card’s field, and a refused script as none', async () => {
    await expect(
      declaresCard(tabs([frame(0, SITE, { card: true })], null).port, 9, SITE),
    ).resolves.toBe(true);
    await expect(
      declaresCard(tabs([frame(2, OTHER, { card: true })], null).port, 9, SITE),
    ).resolves.toBe(false);
    const refused: TabsPort = {
      url: () => Promise.resolve(undefined),
      run: () => Promise.reject(new Error('Cannot access contents of the page')),
    };
    await expect(declaresCard(refused, 9, SITE)).resolves.toBe(false);
  });

  it('fills the chosen frame with the confirmed origin, and names what did not fit', async () => {
    const probed = [frame(0, SITE, { card: true })];
    const { port, orders } = tabs(probed, { wrote: true, left: ['expiry'] });
    await expect(
      fillCardTab(port, 9, SITE, { number: '4242', expiry: '2028-08' }),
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
        fillCardTab(tabs(probed, result).port, 9, SITE, { number: '4242' }),
      ).resolves.toEqual(outcome);
    }
    const none = tabs([frame(0, SITE, { password: true })], null);
    await expect(fillCardTab(none.port, 9, SITE, { number: '4242' })).resolves.toBe('no-target');
    expect(none.orders).toHaveLength(1);
  });
});
