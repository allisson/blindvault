import {
  type CharacterSetName,
  GENERATOR_LIMITS,
  generatePassphrase,
  generatePassword,
  passphraseEntropyBits,
  passwordEntropyBits,
} from '@blindvault/crypto';
import { useState } from 'react';

import {
  type GeneratorSettings,
  loadGeneratorSettings,
  saveGeneratorSettings,
} from '../app/generator-settings';
import { useMessages } from '../i18n/context';
import { format } from '../i18n/messages';
import { Button, Field, TARGET } from './components';
import { Icon } from './icons';

const SETS: readonly CharacterSetName[] = ['lowercase', 'uppercase', 'digits', 'symbols'];

/** The entropy of `s` in bits, or `null` below the minimums (D128): then nothing is offered. */
function entropy(s: GeneratorSettings): number | null {
  try {
    return s.mode === 'words'
      ? passphraseEntropyBits(s.words)
      : passwordEntropyBits(s.length, s.sets);
  } catch {
    return null;
  }
}

/**
 * The password generator of the item editor (overview §13.6). The generated value goes straight
 * into the field being edited; only the settings are kept.
 */
export function Generator({
  onUse,
  onCancel,
}: {
  readonly onUse: (value: string) => void;
  readonly onCancel: () => void;
}) {
  const m = useMessages();
  const [settings, setSettings] = useState(loadGeneratorSettings);
  // Counts typed as text, so a value can be typed through an invalid one.
  const [length, setLength] = useState(String(settings.length));
  const [words, setWords] = useState(String(settings.words));
  const update = (next: GeneratorSettings) => {
    setSettings(next);
    if (entropy(next) !== null) saveGeneratorSettings(next);
  };
  const bits = entropy(settings);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 text-lg font-semibold">{m.generator.title}</legend>
      {/* A segmented control (D315); each choice is still a radio. */}
      <div className="flex self-start rounded-control bg-subtle p-1 text-copy">
        {(['characters', 'words'] as const).map((mode) => (
          <label
            key={mode}
            className={`${TARGET} relative flex items-center rounded-control px-3 font-medium text-muted has-checked:bg-raised has-checked:text-fg has-checked:shadow-raised`}
          >
            <input
              className="absolute inset-0 cursor-pointer appearance-none rounded-control"
              type="radio"
              aria-label={m.generator[mode]}
              name="generator-mode"
              checked={settings.mode === mode}
              onChange={() => {
                update({ ...settings, mode });
              }}
            />
            {m.generator[mode]}
          </label>
        ))}
      </div>
      {settings.mode === 'characters' ? (
        <>
          {/* The slider moves the same length as the field beside it (D251). */}
          <div className="flex items-end gap-3">
            <div className="w-32">
              <Field
                label={m.generator.length}
                inputMode="numeric"
                value={length}
                onChange={(e) => {
                  setLength(e.target.value);
                  update({ ...settings, length: Number(e.target.value) });
                }}
              />
            </div>
            <input
              type="range"
              // As every control of the app: nothing for the form history or a spellchecker (D174, D176).
              autoComplete="off"
              spellCheck={false}
              aria-label={m.generator.length}
              min={GENERATOR_LIMITS.characters.min}
              max={GENERATOR_LIMITS.characters.max}
              value={settings.length}
              onChange={(e) => {
                setLength(e.target.value);
                update({ ...settings, length: Number(e.target.value) });
              }}
              className={`${TARGET} min-w-0 flex-1 accent-accent`}
              data-testid="generator-length-slider"
            />
          </div>
          {/* Chips (D315); each is still a checkbox. */}
          <div className="flex flex-wrap gap-2 text-copy">
            {SETS.map((set) => (
              <label
                key={set}
                className={`${TARGET} relative flex items-center gap-2 rounded-full border border-control bg-raised px-3 has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-text`}
              >
                <input
                  className="peer absolute inset-0 cursor-pointer appearance-none rounded-full"
                  type="checkbox"
                  aria-label={m.generator[set]}
                  checked={settings.sets.includes(set)}
                  onChange={(e) => {
                    const sets = e.target.checked
                      ? SETS.filter((s) => s === set || settings.sets.includes(s))
                      : settings.sets.filter((s) => s !== set);
                    update({ ...settings, sets });
                  }}
                />
                <Icon name="check" className="hidden! size-3.5! peer-checked:inline-block!" />
                {m.generator[set]}
              </label>
            ))}
          </div>
        </>
      ) : (
        // The word count takes a slider too, as the length (D316).
        <div className="flex items-end gap-3">
          <div className="w-32">
            <Field
              label={m.generator.wordCount}
              inputMode="numeric"
              value={words}
              onChange={(e) => {
                setWords(e.target.value);
                update({ ...settings, words: Number(e.target.value) });
              }}
            />
          </div>
          <input
            type="range"
            autoComplete="off"
            spellCheck={false}
            aria-label={m.generator.wordCount}
            min={GENERATOR_LIMITS.words.min}
            max={GENERATOR_LIMITS.words.max}
            value={settings.words}
            onChange={(e) => {
              setWords(e.target.value);
              update({ ...settings, words: Number(e.target.value) });
            }}
            className={`${TARGET} min-w-0 flex-1 accent-accent`}
            data-testid="generator-words-slider"
          />
        </div>
      )}
      <p className="text-sm text-muted" data-testid="generator-entropy">
        {bits === null
          ? m.generator.unavailable
          : format(m.generator.entropy, { bits: String(Math.floor(bits)) })}
      </p>
      <div className="flex flex-wrap justify-end gap-2 max-sm:flex-col-reverse">
        <Button small variant="secondary" onClick={onCancel}>
          {m.items.cancel}
        </Button>
        <Button
          small
          disabled={bits === null}
          onClick={() => {
            const generated =
              settings.mode === 'words'
                ? generatePassphrase(settings.words)
                : generatePassword(settings.length, settings.sets);
            onUse(generated.value);
          }}
        >
          {m.generator.use}
        </Button>
      </div>
    </fieldset>
  );
}
