import { useState } from 'react';

import { wordMatches } from '../app/phrase-check';
import { useMessages } from '../i18n/context';
import { format } from '../i18n/messages';
import { Button, Field, Notice } from './components';
import { WizardActions } from './Wizard';

// The Recovery Phrase shown once, then confirmed at three positions drawn at random (§5.4, D179):
// at creation and at regeneration (D185). The words live only in the caller's state.

export function PhraseWords({
  title,
  words,
  wrong,
  onWritten,
}: {
  readonly title: string;
  readonly words: readonly string[];
  readonly wrong: boolean;
  readonly onWritten: () => void;
}) {
  const m = useMessages();
  return (
    <>
      <h2 className="text-lg font-semibold">{title}</h2>
      {wrong ? (
        <p role="alert" className="text-sm text-danger">
          {m.create.confirmWrong}
        </p>
      ) : null}
      <p className="text-sm">{m.create.phraseIntro}</p>
      {/* No copy or download: the clipboard and downloaded files are outside the app (D179). Three
          columns, numbered, in a card, at every width (D316); a word never breaks, and the longest
          of the list, eight letters, fits at 320 px (D237). */}
      <ol
        data-testid="recovery-phrase"
        className="grid grid-cols-3 gap-x-1 gap-y-3 rounded-card border border-line bg-raised p-3 text-sm max-[344px]:text-xs sm:gap-x-2 sm:p-4"
      >
        {words.map((word, i) => (
          <li key={i} className="flex min-w-0 items-baseline gap-1 sm:gap-2">
            <span className="w-4 shrink-0 text-end text-xs text-muted sm:w-5">{i + 1}</span>
            <span
              className="min-w-0 font-mono font-semibold whitespace-nowrap"
              data-testid={`phrase-word-${String(i + 1)}`}
            >
              {word}
            </span>
          </li>
        ))}
      </ol>
      <Notice tone="warning" icon="camera">
        {m.create.phraseNoPhoto}
      </Notice>
      <p className="text-sm text-muted">{m.create.phraseOnce}</p>
      <WizardActions>
        <Button onClick={onWritten}>{m.create.phraseWritten}</Button>
      </WizardActions>
    </>
  );
}

export function ConfirmWords({
  words,
  positions,
  onConfirmed,
  onWrong,
  onBack,
}: {
  readonly words: readonly string[];
  readonly positions: readonly number[];
  readonly onConfirmed: () => void;
  readonly onWrong: () => void;
  /** Back to the words, to read them again (D316). */
  readonly onBack: () => void;
}) {
  const m = useMessages();
  const [typed, setTyped] = useState<readonly string[]>(positions.map(() => ''));
  return (
    <>
      <p className="text-sm">{m.create.confirmIntro}</p>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const right = positions.every((p, i) => wordMatches(typed[i] ?? '', words[p - 1] ?? ''));
          if (right) onConfirmed();
          else onWrong();
        }}
      >
        {positions.map((p, i) => (
          <Field
            key={p}
            label={format(m.create.word, { n: String(p) })}
            autoCapitalize="none"
            autoFocus={i === 0}
            value={typed[i] ?? ''}
            onChange={(e) => {
              const next = [...typed];
              next[i] = e.target.value;
              setTyped(next);
            }}
            data-testid={`confirm-word-${String(p)}`}
          />
        ))}
        <WizardActions>
          <Button variant="secondary" onClick={onBack}>
            {m.create.confirmBack}
          </Button>
          <Button type="submit" disabled={typed.some((t) => t.trim() === '')}>
            {m.create.confirmSubmit}
          </Button>
        </WizardActions>
      </form>
    </>
  );
}
