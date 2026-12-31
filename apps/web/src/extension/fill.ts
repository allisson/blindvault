// Filling a tab from the session host (extension.md §6.1, D283, D287, D371). The session host reads the
// tab's URL from the browser, never from a message; probes every frame the browser lets it reach;
// picks the target frame among those of the top frame's origin; and fills it, the injected function
// checking the origin again at the write.

import {
  type CardField,
  type CardValues,
  type DeclaredFill,
  type FillResult,
  type IdentityField,
  type IdentityValues,
  type InPageOrder,
  type ProbeResult,
  inPage,
} from './inject';
import { CARD_FIELDS, IDENTITY_FIELDS } from './rpc';

/** One frame's result of a script run in a tab. */
export interface FrameResult<T> {
  readonly frameId: number;
  readonly result: T;
}

/** The browser's tabs, as the session host uses them (`tabs.get`, `scripting.executeScript`). */
export interface TabsPort {
  /** The tab's URL, `undefined` when the browser does not give it (no `activeTab` grant). */
  url(tabId: number): Promise<string | undefined>;
  /** Runs `inPage` in every frame it may reach, or in `frameIds`. */
  run(
    tabId: number,
    frames: 'all' | readonly number[],
    order: InPageOrder,
  ): Promise<readonly FrameResult<unknown>[]>;
}

const TOP_FRAME = 0;

/** The probes of the frames of `origin`, the top frame's: no other frame is ever a target. */
function sameOrigin(
  frames: readonly FrameResult<unknown>[],
  origin: string,
): FrameResult<ProbeResult>[] {
  return frames.filter(
    (f): f is FrameResult<ProbeResult> => probeResult(f.result) && f.result.origin === origin,
  );
}

function probeResult(value: unknown): value is ProbeResult {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.origin === 'string' &&
    typeof p.password === 'boolean' &&
    typeof p.focusedPassword === 'boolean' &&
    typeof p.code === 'boolean' &&
    typeof p.focusedCode === 'boolean' &&
    typeof p.focusedText === 'boolean' &&
    typeof p.card === 'boolean' &&
    typeof p.focusedCard === 'boolean' &&
    typeof p.identity === 'boolean' &&
    typeof p.focusedIdentity === 'boolean' &&
    typeof p.typed === 'boolean' &&
    typeof p.asks === 'boolean' &&
    typeof p.holds === 'boolean'
  );
}

/**
 * The frame to fill (§6.1 step 6, D287), among the frames of `origin`, the top frame's: the one whose
 * password field has the focus, else the top frame with a password field, else the first frame with
 * one, else a frame with a declared code field, in the same order (D371), else the one whose text
 * field has the focus, for a user name or a code alone. A frame of another
 * origin is never a target.
 */
export function chooseFrame(
  frames: readonly FrameResult<unknown>[],
  origin: string,
): number | undefined {
  const same = sameOrigin(frames, origin);
  return (
    same.find((f) => f.result.focusedPassword) ??
    same.find((f) => f.frameId === TOP_FRAME && f.result.password) ??
    same.find((f) => f.result.password) ??
    same.find((f) => f.result.focusedCode) ??
    same.find((f) => f.frameId === TOP_FRAME && f.result.code) ??
    same.find((f) => f.result.code) ??
    same.find((f) => f.result.focusedText)
  )?.frameId;
}

/** The frame a login is read from, in the same order, by its typed password (§6.5, D372). */
export function chooseTypedFrame(
  frames: readonly FrameResult<unknown>[],
  origin: string,
): number | undefined {
  const same = sameOrigin(frames, origin).filter((f) => f.result.typed);
  return (
    same.find((f) => f.result.focusedPassword) ??
    same.find((f) => f.frameId === TOP_FRAME) ??
    same[0]
  )?.frameId;
}

/**
 * Whether the tab's page, of `origin`, still asks for a password, in any of its frames of that
 * origin: in no field, in empty ones alone, or in one that holds a value; `undefined` when it cannot
 * tell (§6.5, D373, D379).
 */
export async function asksPassword(
  tabs: TabsPort,
  tabId: number,
  origin: string,
): Promise<'no' | 'empty' | 'holds' | undefined> {
  try {
    const same = sameOrigin(await tabs.run(tabId, 'all', { kind: 'probe' }), origin);
    if (same.length === 0) return undefined;
    if (same.some((f) => f.result.holds)) return 'holds';
    return same.some((f) => f.result.asks) ? 'empty' : 'no';
  } catch {
    // The browser refused the script: a page it does not let the extension reach.
    return undefined;
  }
}

/** What goes into declared fields alone: a card or an identity (§6.4, D371). */
export type Declared = 'card' | 'identity';

/** The frame a card or an identity goes into, in the same order, by its declared fields (§6.4, D371). */
export function chooseDeclaredFrame(
  frames: readonly FrameResult<unknown>[],
  origin: string,
  kind: Declared,
): number | undefined {
  const same = sameOrigin(frames, origin).filter((f) => f.result[kind]);
  return (
    same.find((f) => f.result[kind === 'card' ? 'focusedCard' : 'focusedIdentity']) ??
    same.find((f) => f.frameId === TOP_FRAME) ??
    same[0]
  )?.frameId;
}

export interface Values {
  readonly username?: string;
  readonly password?: string;
  readonly code?: string;
}

/** Fills `values` into the tab whose top frame has `origin`. */
export async function fillTab(
  tabs: TabsPort,
  tabId: number,
  origin: string,
  values: Values,
): Promise<FillResult> {
  try {
    const probed = await tabs.run(tabId, 'all', { kind: 'probe' });
    const frameId = chooseFrame(probed, origin);
    if (frameId === undefined) return 'no-target';
    const [done] = await tabs.run(tabId, [frameId], { kind: 'fill', origin, ...values });
    const result = done?.result;
    return result === 'filled' || result === 'moved' ? result : 'no-target';
  } catch {
    // The browser refused the script: a page it does not let the extension reach.
    return 'no-target';
  }
}

/**
 * What the tab's page, of `origin`, declares a field for (§6.4, D371), and `typed` when it holds a
 * password the user may save (§6.5, D372).
 */
export async function declares(
  tabs: TabsPort,
  tabId: number,
  origin: string,
): Promise<ReadonlySet<Declared | 'typed'>> {
  try {
    const probed = await tabs.run(tabId, 'all', { kind: 'probe' });
    const kinds: readonly Declared[] = ['card', 'identity'];
    const typed = chooseTypedFrame(probed, origin) !== undefined;
    return new Set([
      ...kinds.filter((kind) => chooseDeclaredFrame(probed, origin, kind) !== undefined),
      ...(typed ? (['typed'] as const) : []),
    ]);
  } catch {
    return new Set();
  }
}

function declaredFill(value: unknown, fields: readonly string[]): value is DeclaredFill {
  if (typeof value !== 'object' || value === null) return false;
  const { wrote, left } = value as Record<string, unknown>;
  return (
    typeof wrote === 'boolean' &&
    Array.isArray(left) &&
    left.every((f) => (fields as readonly unknown[]).includes(f))
  );
}

/**
 * Fills a card or an identity into the tab whose top frame has `origin`, the one the user was shown:
 * the declared fields whose value did not fit, or why nothing was written.
 */
export async function fillDeclaredTab(
  tabs: TabsPort,
  tabId: number,
  origin: string,
  what:
    | { readonly kind: 'card'; readonly values: CardValues }
    | { readonly kind: 'identity'; readonly values: IdentityValues },
): Promise<readonly (CardField | IdentityField)[] | 'no-target' | 'moved'> {
  try {
    const probed = await tabs.run(tabId, 'all', { kind: 'probe' });
    const frameId = chooseDeclaredFrame(probed, origin, what.kind);
    if (frameId === undefined) return 'no-target';
    const [done] = await tabs.run(tabId, [frameId], {
      kind: `fill-${what.kind}`,
      origin,
      ...what.values,
    });
    const result = done?.result;
    if (result === 'moved') return result;
    const fields = what.kind === 'card' ? CARD_FIELDS : IDENTITY_FIELDS;
    if (!declaredFill(result, fields) || (!result.wrote && result.left.length === 0)) {
      return 'no-target';
    }
    return result.left;
  } catch {
    return 'no-target';
  }
}

interface ExtensionTabs {
  tabs: { get(tabId: number): Promise<{ url?: string }> };
  scripting: {
    executeScript(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
      func: typeof inPage;
      args: [InPageOrder];
    }): Promise<{ frameId: number; result?: unknown }[]>;
  };
}

/** The browser's tabs in an extension page; `undefined` elsewhere (the tests, the dev server). */
export function extensionTabs(): TabsPort | undefined {
  const api = (globalThis as { chrome?: Partial<ExtensionTabs> }).chrome;
  const tabs = api?.tabs;
  const scripting = api?.scripting;
  if (!tabs || !scripting) return undefined;
  return {
    url: async (tabId) => {
      try {
        return (await tabs.get(tabId)).url;
      } catch {
        return undefined;
      }
    },
    run: async (tabId, frames, order) => {
      const target =
        frames === 'all' ? { tabId, allFrames: true } : { tabId, frameIds: [...frames] };
      const results = await scripting.executeScript({ target, func: inPage, args: [order] });
      return results.map((r) => ({ frameId: r.frameId, result: r.result }));
    },
  };
}
