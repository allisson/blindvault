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

/** A worker answered by hand. */
class FakeWorker implements RaterWorker {
  onmessage: RaterWorker['onmessage'] = null;
  onerror: RaterWorker['onerror'] = null;
  readonly sent: string[] = [];
  postMessage(...args: [string]): void {
    expect(args).toHaveLength(1);
    this.sent.push(args[0]);
  }
  answer(data: unknown): Promise<void> {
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
    const onScore = vi.fn();
    const done = rater.check(passwords, onScore, abort.signal);
    return { worker, rater, abort, onScore, done };
  };

  it('sends one password alone, and the next only after the answer', async () => {
    const { worker, onScore, done } = start(['one', 'two']);
    await flush();
    expect(worker.sent).toEqual(['one']);
    await worker.answer(1);
    expect(worker.sent).toEqual(['one', 'two']);
    await worker.answer(4);
    await done;
    expect(onScore.mock.calls).toEqual([
      [0, 1],
      [1, 4],
    ]);
  });

  it('sends nothing more once aborted, and drops the late answer', async () => {
    const { worker, abort, onScore, done } = start(['one', 'two']);
    await flush();
    abort.abort();
    // Ends without waiting for the worker.
    await done;
    await worker.answer(0);
    expect(worker.sent).toEqual(['one']);
    expect(onScore).not.toHaveBeenCalled();
  });

  it('drops an answer that comes in the same turn as the lock', async () => {
    const { worker, abort, onScore, done } = start(['one', 'two']);
    await flush();
    void worker.answer(0);
    abort.abort();
    await done;
    await flush();
    expect(worker.sent).toEqual(['one']);
    expect(onScore).not.toHaveBeenCalled();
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
    expect(second.onScore).not.toHaveBeenCalled();
    await first.worker.answer(3);
    await second.done;
    expect(second.onScore.mock.calls).toEqual([[0, 3]]);
    expect(first.onScore).not.toHaveBeenCalled();
  });

  it.each([null, undefined, 5, -1, '3', { score: 3 }])('refuses the answer %j', async (answer) => {
    const { worker, onScore, done } = start(['one', 'two']);
    const failed = expect(done).rejects.toThrow(CheckFailedError);
    await flush();
    await worker.answer(answer);
    await failed;
    expect(worker.sent).toEqual(['one']);
    expect(onScore).not.toHaveBeenCalled();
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
