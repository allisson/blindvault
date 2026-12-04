// Test-only: the Argon2id worker run in the calling thread, for tests outside this package that
// need real derivations (D335), and the raw X-Wing operations, which return a shared secret or take
// a seed as bytes (CR-02). Not part of the package API (`index.ts`): keys never leave
// `packages/crypto` as bytes, and the app runs the worker in `kdf.worker.ts` only.

import { type KdfPort, handleKdfRequest } from './kdf-worker';

export { xwingDecapsulate, xwingEncapsulate, xwingKeyPairFromSeed } from './xwing';

/** A `KdfPort` that derives in this thread and answers asynchronously, like the real worker. */
export function inProcessKdfPort(now: () => number = () => performance.now()): KdfPort {
  const port: KdfPort = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      const data = handleKdfRequest(message, now);
      queueMicrotask(() => port.onmessage?.({ data }));
    },
    terminate() {
      // nothing runs in the background
    },
  };
  return port;
}
