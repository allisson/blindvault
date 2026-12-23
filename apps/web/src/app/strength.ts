// Password strength: zxcvbn score 4 for the local password (D71), an estimated 10^14 guesses for
// the export password (D134, D155). The dictionaries are chunks of their own, loaded at startup
// (`preloadStrength`) before the first unlock, since no code loads after it (D142, D191). A strength
// check is not cryptographic protection.

// `import type` drops the whole import: the strength worker must not load libsodium (D362).
import type { Generated } from '@blindvault/crypto';

import type { Language } from '../i18n/messages';

/**
 * Why a password is weak (D369): a closed list, so that no part of the password can be in it
 * (CRYPTO-INV-035).
 */
export const WEAK_REASONS = [
  'short',
  'common',
  'word',
  'word-number',
  'repeat',
  'sequence',
  'date',
] as const;
export type WeakReason = (typeof WEAK_REASONS)[number];

export interface Strength {
  readonly score: 0 | 1 | 2 | 3 | 4;
  /** Whether it is acceptable as a local password. */
  readonly acceptable: boolean;
  readonly warning: string;
  /** zxcvbn's estimate of the guesses needed. */
  readonly guesses: number;
  /** Only for a weak password, a score of 0 to 2. */
  readonly reason: WeakReason | undefined;
}

/** The export password threshold (D134): a backup can be attacked offline wherever it is copied. */
export const EXPORT_GUESSES = 1e14;
export const EXPORT_ENTROPY_BITS = Math.log2(EXPORT_GUESSES);

export const REQUIRED_SCORE = 4;

/** A control character, which `normalizePassword` refuses: no strength makes it a password (R-10). */
const CONTROL = /\p{Cc}/u;

/** The part of a zxcvbn match that `weakReason` reads. */
interface Match {
  readonly pattern: string;
  readonly token: string;
  readonly dictionaryName?: string;
  readonly l33t?: boolean;
  readonly reversed?: boolean;
}

/** Characters of no pattern, or a separator between two. */
const unnamed = ({ pattern }: Match) => pattern === 'bruteforce' || pattern === 'separator';

/** What the longest part zxcvbn found in a weak password is; the first pattern found, on a tie. */
function weakReason(password: string, sequence: readonly Match[]): WeakReason {
  let main: Match | undefined;
  for (const match of sequence) {
    if (unnamed(match)) continue;
    if (!main || match.token.length > main.token.length) main = match;
  }
  const random = Math.max(0, ...sequence.filter(unnamed).map((s) => s.token.length));
  // Mostly of no pattern, a password is weak only for its length.
  if (!main || random > main.token.length) return 'short';
  switch (main.pattern) {
    case 'repeat':
      return 'repeat';
    // The only expression zxcvbn has is a recent year.
    case 'regex':
    case 'date':
      return 'date';
    case 'dictionary': {
      const listed =
        main.dictionaryName === 'passwords' &&
        main.token === password &&
        !main.l33t &&
        !main.reversed;
      if (listed || !/\p{L}/u.test(main.token)) return 'common';
      return /\d/.test(password) ? 'word-number' : 'word';
    }
    default:
      // Keys side by side, letters or digits in order.
      return 'sequence';
  }
}

type Estimator = (password: string) => Strength;

const estimators = new Map<Language, Promise<Estimator>>();

function importModules() {
  return Promise.all([
    import('@zxcvbn-ts/core'),
    import('@zxcvbn-ts/language-common'),
    import('@zxcvbn-ts/language-en'),
    import('@zxcvbn-ts/language-pt-br'),
  ]);
}

let modules: ReturnType<typeof importModules> | undefined;

/** The language whose options zxcvbn-ts 3 holds: it keeps them globally. */
let applied: Language | undefined;

/** Loads the dictionaries once; the start screen waits for it (D191). */
export async function preloadStrength(): Promise<void> {
  modules ??= importModules();
  await modules;
}

async function load(language: Language): Promise<Estimator> {
  modules ??= importModules();
  const [core, common, en, pt] = await modules;
  const options = {
    translations: language === 'pt-BR' ? pt.translations : en.translations,
    graphs: common.adjacencyGraphs,
    dictionary: { ...common.dictionary, ...en.dictionary, ...pt.dictionary },
  };
  return (password) => {
    // Setting them costs more than most ratings (D362), so only for another language.
    if (applied !== language) core.zxcvbnOptions.setOptions(options);
    applied = language;
    const result = core.zxcvbn(password);
    const score = result.score;
    return {
      score,
      acceptable: score >= REQUIRED_SCORE && !CONTROL.test(password),
      warning: result.feedback.warning ?? '',
      guesses: result.guesses,
      reason: score < 3 ? weakReason(password, result.sequence) : undefined,
    };
  };
}

export function estimator(language: Language): Promise<Estimator> {
  let e = estimators.get(language);
  if (!e) {
    e = load(language);
    estimators.set(language, e);
  }
  return e;
}

export interface ExportStrength {
  readonly acceptable: boolean;
  readonly warning: string;
  /** Judged by the generator's exact entropy, not by zxcvbn (D155). */
  readonly generated: boolean;
}

/**
 * The export password check. A passphrase taken unchanged from the generator is judged by its exact
 * entropy, since zxcvbn can rate common BIP39 words lower and would reject the UI's own suggestion
 * (D155); once edited, zxcvbn's guess estimate applies (D134).
 */
export async function exportStrength(
  language: Language,
  password: string,
  generated?: Generated,
): Promise<ExportStrength> {
  if (generated?.value === password) {
    return {
      acceptable: generated.entropyBits >= EXPORT_ENTROPY_BITS,
      warning: '',
      generated: true,
    };
  }
  const strength = (await estimator(language))(password);
  return {
    acceptable: strength.guesses >= EXPORT_GUESSES && !CONTROL.test(password),
    warning: strength.warning,
    generated: false,
  };
}
