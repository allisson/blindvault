// Password health (overview §13.1, D361, D362): which logins hold a weak password or a repeated one.
// Computed in memory while its screen is open; nothing here is stored, sent or logged
// (CRYPTO-INV-035).

import { type Item, type ItemView, type VaultSession } from '@blindvault/vault';

import workerUrl from './strength.worker?worker&url';
import { type Strength, WEAK_REASONS, type WeakReason } from './strength';
import { rowPassword } from './row';
import { trustedWorkerUrl } from './kdf';

/** The worker's whole answer: `reason` is `null` unless the password is weak (D369). */
export interface Rating {
  readonly score: Strength['score'];
  readonly reason: WeakReason | null;
}

/** An answer as a rating; `undefined` for anything else, so nothing but the two passes (CRYPTO-INV-035). */
function rating(data: unknown): Rating | undefined {
  if (typeof data !== 'object' || data === null || Object.keys(data).length !== 2) return undefined;
  const { score, reason } = data as { readonly score?: unknown; readonly reason?: unknown };
  if (score === 3 || score === 4) return reason === null ? { score, reason } : undefined;
  if (score !== 0 && score !== 1 && score !== 2) return undefined;
  const code = WEAK_REASONS.find((r) => r === reason);
  return code && { score, reason: code };
}

export interface Login {
  readonly id: Uint8Array;
  readonly item: Item;
  readonly password: string;
}

function login({ id, item, inTrash }: ItemView): Login | undefined {
  if (!item || inTrash || item.templateId !== 'login') return undefined;
  const password = rowPassword(item);
  return password === undefined ? undefined : { id, item, password };
}

/** The logins outside the trash that hold a password, by title. */
export function loginsOf(
  session: Pick<VaultSession, 'items'>,
  compare: (a: string, b: string) => number,
): Login[] {
  return session
    .items()
    .flatMap((view) => login(view) ?? [])
    .sort((a, b) => compare(a.item.title, b.item.title));
}

/** The groups of two or more logins with exactly the same password, compared on this thread only. */
export function repeated(logins: readonly Login[]): Login[][] {
  const groups = new Map<string, Login[]>();
  for (const l of logins) {
    const group = groups.get(l.password);
    if (group) group.push(l);
    else groups.set(l.password, [l]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** The titles of the other logins that hold `view`'s password; none for an item not checked. */
export function alsoUsedIn(
  session: Pick<VaultSession, 'items'>,
  view: ItemView,
  compare: (a: string, b: string) => number,
): string[] {
  const own = login(view);
  if (!own) return [];
  return loginsOf(session, compare)
    .filter((l) => l.password === own.password && l.id.some((b, i) => b !== own.id[i]))
    .map((l) => l.item.title);
}

/** The part of a `Worker` the rater uses. */
export interface RaterWorker {
  postMessage(message: string): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: { preventDefault(): void }) => void) | null;
}

/** The passwords could not be checked: never read as "none is weak" (D362). */
export class CheckFailedError extends Error {
  constructor() {
    super('The passwords could not be checked.');
  }
}

/**
 * The window's one strength worker, started at startup and never terminated nor replaced, since a
 * new one would load code after the first unlock (D142, D362): once it fails, every check fails until
 * a reload. It holds one password at a time, across checks too.
 */
export class PasswordRater {
  readonly #worker: RaterWorker;
  #pending:
    { readonly promise: Promise<unknown>; readonly settle: (data: unknown) => void } | undefined;
  #failed = false;

  constructor(worker: RaterWorker) {
    this.#worker = worker;
    worker.onmessage = ({ data }) => {
      this.#settle(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.#failed = true;
      this.#settle(undefined);
    };
  }

  /** Resolves once the worker loaded its dictionaries, or failed: a failure is the screen's to say. */
  async ready(): Promise<void> {
    await this.#ask('').catch(() => undefined);
  }

  /**
   * Rates `passwords` in order, each sent only after the answer to the one before. Aborted, it sends
   * nothing more, reports nothing more and resolves at once. Rejects with `CheckFailedError`.
   */
  async check(
    passwords: readonly string[],
    onRating: (index: number, rating: Rating) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const aborted = new Promise<undefined>((resolve) => {
      signal.addEventListener(
        'abort',
        () => {
          resolve(undefined);
        },
        { once: true },
      );
    });
    for (const [index, password] of passwords.entries()) {
      // An earlier check, left or locked, may still have its last password in the worker.
      while (this.#pending && !signal.aborted) await Promise.race([this.#pending.promise, aborted]);
      if (signal.aborted) return;
      const answer = await Promise.race([this.#ask(password), aborted]);
      // Read again: the signal can abort during the await.
      if (answer === undefined || (signal as { readonly aborted: boolean }).aborted) return;
      onRating(index, answer);
    }
  }

  async #ask(password: string): Promise<Rating> {
    if (this.#failed) throw new CheckFailedError();
    let settle: (data: unknown) => void = () => undefined;
    const promise = new Promise<unknown>((resolve) => {
      settle = resolve;
    });
    this.#pending = { promise, settle };
    this.#worker.postMessage(password);
    const answer = rating(await promise);
    if (!answer) throw new CheckFailedError();
    return answer;
  }

  #settle(data: unknown): void {
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.settle(data);
  }
}

/** Starts the window's strength worker; call it once, at startup. */
export function startPasswordRater(): PasswordRater {
  const url = trustedWorkerUrl('blindvault-strength-worker', workerUrl);
  return new PasswordRater(new Worker(url, { type: 'module' }) as unknown as RaterWorker);
}
