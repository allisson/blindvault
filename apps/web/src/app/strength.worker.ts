// The Password health worker (D362): one password per message, answered with its score alone. It
// keeps neither, and logs nothing: a failure is answered as `null`, never thrown.

import { estimator } from './strength';

// The score does not depend on the language, which only words the warning; the dictionaries hold both.
const estimate = estimator('en');

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  void estimate
    .then((rate) => (typeof data === 'string' ? rate(data).score : null))
    .catch(() => null)
    .then((score) => {
      self.postMessage(score);
    });
};
