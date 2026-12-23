import { type ItemView } from '@blindvault/vault';
import { describe, expect, it, vi } from 'vitest';

import {
  CheckFailedError,
  PasswordRater,
  type RaterWorker,
  alsoUsedIn,
  loginsOf,
  repeated,
} from './password-health';

const compare = (a: string, b: string) => a.localeCompare(b);

let next = 0;
function view(title: string, password: string, over: object = {}, item: object = {}): ItemView {
  return {
    id: new Uint8Array(16).fill(++next),
    inTrash: false,
    item: {
      templateId: 'login',
      title,
      fields: [{ role: 'password', type: 'secret', value: password }],
      ...item,
    },
    ...over,
  } as unknown as ItemView;
}
const vault = (...views: ItemView[]) => ({ items: () => views });
const titles = (list: readonly { readonly item: { readonly title: string } }[]) =>
  list.map((l) => l.item.title);

const rating = (score: number) => ({ score, reason: score < 3 ? 'short' : null });

/** A worker answered by hand. */
class FakeWorker implements RaterWorker {
  onmessage: RaterWorker['onmessage'] = null;
  onerror: RaterWorker['onerror'] = null;
  readonly sent: string[] = [];
  postMessage(...args: [string]): void {
    expect(args).toHaveLength(1);
    this.sent.push(args[0]);
  }
  /** Answers with a score, weak ones for being short, or with `data` as it is. */
  answer(data: unknown): Promise<void> {
    if (typeof data === 'number') return this.answer(rating(data));
    this.onmessage?.({ data });
    return flush();
  }
  fail(): Promise<void> {
    this.onerror?.({ preventDefault: () => undefined });
    return flush();
  }
}
const flush = () => new Promise<void>((resolve) => setTimeout(resolve));

describe('which logins are checked', () => {
  it('takes the logins outside the trash that hold a password, by title', () => {
    const list = vault(
      view('Zed', 'a'),
      view('Bin', 'a', { inTrash: true }),
      view('Newer', 'a', { item: undefined }),
      view('Empty', ''),
      view('Card', 'a', {}, { templateId: 'card' }),
      view('Acme', 'b'),
    );
    expect(titles(loginsOf(list, compare))).toEqual(['Acme', 'Zed']);
  });
});

describe('repeated passwords', () => {
  it('groups only exactly equal values', () => {
    const logins = loginsOf(
      vault(view('A', 'same'), view('B', 'Same'), view('C', 'same'), view('D', 'same ')),
      compare,
    );
    expect(repeated(logins).map(titles)).toEqual([['A', 'C']]);
  });

  it('names the other logins of an item, never for one in the trash', () => {
    const a = view('A', 'same');
    const trashed = view('T', 'same', { inTrash: true });
    const list = vault(a, view('B', 'same'), view('C', 'other'), trashed);
    expect(alsoUsedIn(list, a, compare)).toEqual(['B']);
    expect(alsoUsedIn(list, trashed, compare)).toEqual([]);
    expect(alsoUsedIn(vault(a, trashed), a, compare)).toEqual([]);
  });
});

describe('the rater (D362, CRYPTO-INV-035)', () => {
  const start = (
    passwords: string[],
    worker = new FakeWorker(),
    rater = new PasswordRater(worker),
  ) => {
    const abort = new AbortController();
    const onRating = vi.fn();
    const done = rater.check(passwords, onRating, abort.signal);
    return { worker, rater, abort, onRating, done };
  };

  it('sends one password alone, and the next only after the answer', async () => {
    const { worker, onRating, done } = start(['one', 'two']);
    await flush();
    expect(worker.sent).toEqual(['one']);
    await worker.answer(1);
    expect(worker.sent).toEqual(['one', 'two']);
    await worker.answer(4);
    await done;
    expect(onRating.mock.calls).toEqual([
      [0, rating(1)],
      [1, rating(4)],
    ]);
  });

  it('sends nothing more once aborted, and drops the late answer', async () => {
    const { worker, abort, onRating, done } = start(['one', 'two']);
    await flush();
    abort.abort();
    // Ends without waiting for the worker.
    await done;
    await worker.answer(0);
    expect(worker.sent).toEqual(['one']);
    expect(onRating).not.toHaveBeenCalled();
  });

  it('drops an answer that comes in the same turn as the lock', async () => {
    const { worker, abort, onRating, done } = start(['one', 'two']);
    await flush();
    void worker.answer(0);
    abort.abort();
    await done;
    await flush();
    expect(worker.sent).toEqual(['one']);
    expect(onRating).not.toHaveBeenCalled();
  });

  it('sends nothing when aborted before it starts', async () => {
    const worker = new FakeWorker();
    const abort = new AbortController();
    abort.abort();
    await new PasswordRater(worker).check(['one'], vi.fn(), abort.signal);
    expect(worker.sent).toEqual([]);
  });

  it('waits for the password of an earlier check, and never takes its answer', async () => {
    const first = start(['old', 'older']);
    await flush();
    first.abort.abort();
    const second = start(['new'], first.worker, first.rater);
    await flush();
    expect(first.worker.sent).toEqual(['old']);
    await first.worker.answer(0);
    expect(first.worker.sent).toEqual(['old', 'new']);
    expect(second.onRating).not.toHaveBeenCalled();
    await first.worker.answer(3);
    await second.done;
    expect(second.onRating.mock.calls).toEqual([[0, rating(3)]]);
    expect(first.onRating).not.toHaveBeenCalled();
  });

  it.each([
    null,
    undefined,
    '3',
    [3, null],
    { score: 3 },
    { score: 5, reason: null },
    { score: -1, reason: 'short' },
    { score: '3', reason: null },
    // A weak password always has a reason, and another never has one.
    { score: 0, reason: null },
    { score: 3, reason: 'short' },
    // Only a code of the list, never a part of the password.
    { score: 0, reason: 'one' },
    { score: 0, reason: 'toString' },
    { score: 0, reason: ['short'] },
    { score: 0, reason: 'short', word: 'one' },
  ])('refuses the answer %j', async (answer) => {
    const { worker, onRating, done } = start(['one', 'two']);
    const failed = expect(done).rejects.toThrow(CheckFailedError);
    await flush();
    await worker.answer(answer);
    await failed;
    expect(worker.sent).toEqual(['one']);
    expect(onRating).not.toHaveBeenCalled();
  });

  it('fails every check once the worker stopped, and still lets the app start', async () => {
    const worker = new FakeWorker();
    const rater = new PasswordRater(worker);
    const ready = rater.ready();
    await worker.fail();
    await ready;
    await expect(start(['one'], worker, rater).done).rejects.toThrow(CheckFailedError);
    expect(worker.sent).toEqual(['']);
  });

  it('is ready once the worker answers', async () => {
    const worker = new FakeWorker();
    const settled = vi.fn();
    void new PasswordRater(worker).ready().then(settled);
    await flush();
    expect(settled).not.toHaveBeenCalled();
    await worker.answer(0);
    expect(settled).toHaveBeenCalled();
  });
});
