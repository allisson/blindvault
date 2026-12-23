// The Password health worker (D362): one password per message, answered with its score
// and, for a weak one, a code of a closed list that says why (D369), never a part of it. It keeps
// nothing and logs nothing: a failure is answered as `null`, never thrown.

import { estimator } from './strength';

// Neither depends on the language, which only words the warning; the dictionaries hold both.
const estimate = estimator('en');

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  void estimate
    .then((rate) => {
      if (typeof data !== 'string') return null;
      const { score, reason } = rate(data);
      return { score, reason: reason ?? null };
    })
    .catch(() => null)
    .then((rating) => {
      self.postMessage(rating);
    });
};
