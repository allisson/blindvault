import { type ReactNode, useId, useState } from 'react';

import { clipboard } from '../app/clipboard';
import { useMessages } from '../i18n/context';
import { format } from '../i18n/messages';
import { platform } from '../platform';
import { Button, CopyCheck, INPUT, Message, describedBy, useCheck } from './components';
import { Icon } from './icons';
import { useToast } from './Toast';

// Secrets are masked by default in every layout; revealing takes an explicit action, and the
// mask never shows the value's length (overview §13.1, §13.2). A screen reader hears "hidden", not
// the dots, which stay on one line beside Show and Copy (D320).
function Mask() {
  const m = useMessages();
  return (
    <>
      <span aria-hidden="true" className="whitespace-nowrap">
        ••••••••
      </span>
      <span className="sr-only">{m.items.masked}</span>
    </>
  );
}

function Toggle({ shown, onToggle }: { readonly shown: boolean; readonly onToggle: () => void }) {
  const m = useMessages();
  return (
    <Button small variant="quiet" aria-pressed={shown} onClick={onToggle}>
      <Icon name={shown ? 'eye-off' : 'eye'} className="me-2" />
      {shown ? m.items.hide : m.items.show}
    </Button>
  );
}

/**
 * Copies on explicit action, then tries to clear the clipboard after `clearSeconds` (D54, D127);
 * a toast says so, and that clearing is not guaranteed (D250).
 */
export function useCopy(clearSeconds: number | undefined) {
  const m = useMessages();
  const toast = useToast();
  const [checked, check] = useCheck();
  const copy = (text: string) => {
    if (clearSeconds === undefined) return;
    clipboard.copy(text, clearSeconds).then(
      () => {
        toast(format(m.items.copied, { seconds: String(clearSeconds) }));
        check();
      },
      () => {
        toast(m.items.copyFailed, false);
      },
    );
  };
  return { copy, checked };
}

/** `label` shown; the field's `name` completes the accessible name. `checked` shows the check. */
export function CopyButton({
  label,
  name,
  checked,
  onCopy,
  bordered = false,
}: {
  readonly label: string;
  readonly name: string;
  readonly checked: boolean;
  readonly onCopy: () => void;
  /** A secondary button, as the TOTP code's (D316). */
  readonly bordered?: boolean;
}) {
  return (
    <Button
      small
      variant={bordered ? 'secondary' : 'quiet'}
      aria-label={`${label}: ${name}`}
      onClick={onCopy}
    >
      {checked ? <CopyCheck shown /> : <Icon name="copy" className="me-2" />}
      {label}
    </Button>
  );
}

/** Shown seed-phrase words in a numbered grid (D247); the copy keeps the stored text. */
function Words({ value }: { readonly value: string }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {value
        .trim()
        .split(/\s+/)
        .map((word, i) => (
          // Words repeat; their place is their identity.
          <li key={i} className="rounded-control bg-subtle px-2 py-1">
            <span className="me-2 text-xs text-muted">{i + 1}</span>
            {word}{' '}
          </li>
        ))}
    </ol>
  );
}

/**
 * In the detail's row, a grid of two columns, a field's label and value stand at the start and its
 * buttons at the end, centered over both lines (D368). On a phone, a label with a badge takes its
 * whole line, or the badge would go under the buttons: they stand beside the value alone.
 */
export const FIELD_ROW =
  'group/field grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1';
export const FIELD_ACTIONS =
  'col-start-2 row-span-2 row-start-1 flex items-center max-sm:group-has-[>dt>span]/field:row-span-1 max-sm:group-has-[>dt>span]/field:row-start-2';

/**
 * A stored secret, masked until shown; copied without being shown when `clearSeconds` is set. A
 * shown seed phrase (`words`) is a numbered grid. `row`: inside a `FIELD_ROW`.
 */
export function SecretView({
  value,
  label,
  clearSeconds,
  words = false,
  row = false,
}: {
  readonly value: string;
  readonly label: string;
  readonly clearSeconds?: number | undefined;
  readonly words?: boolean;
  readonly row?: boolean;
}) {
  const m = useMessages();
  const [shown, setShown] = useState(false);
  const { copy, checked } = useCopy(clearSeconds);
  return (
    // Shown words take the whole row, whole words each, with the buttons below, or in a
    // `FIELD_ROW` beside the label (D247).
    <div className={row ? 'contents' : 'flex flex-wrap items-center justify-end gap-2'}>
      <div
        data-testid={`secret-${label}`}
        className={`min-w-0 flex-1 font-mono text-value whitespace-pre-wrap ${shown && words ? (row ? 'col-span-2' : 'basis-full') : 'break-all'}`}
      >
        {!shown ? <Mask /> : words ? <Words value={value} /> : value}
      </div>
      <div
        className={row ? `${FIELD_ACTIONS} ${shown && words ? 'row-span-1!' : ''}` : 'flex gap-2'}
      >
        <Toggle
          shown={shown}
          onToggle={() => {
            setShown(!shown);
          }}
        />
        {clearSeconds !== undefined ? (
          <CopyButton
            label={m.items.copy}
            name={label}
            checked={checked}
            onCopy={() => {
              copy(value);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * A secret being edited. Masked, it is a password input, which cannot hold line breaks: a
 * multi-line value is shown as the mask until revealed, so masking never changes it.
 */
export function SecretInput({
  label,
  value,
  onChange,
  error,
  hint,
  shown: shownOutside,
  onShownChange,
  action,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error?: string | undefined;
  readonly hint?: string | undefined;
  readonly shown?: boolean;
  readonly onShownChange?: (shown: boolean) => void;
  /** A button after Show, as the generator's (D254). */
  readonly action?: ReactNode;
  readonly placeholder?: string | undefined;
}) {
  const m = useMessages();
  const id = useId();
  const [shownInside, setShownInside] = useState(false);
  const shown = shownOutside ?? shownInside;
  const setShown = onShownChange ?? setShownInside;
  const multiLine = /[\n\r]/.test(value);
  const common = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy(
      platform.kind,
      `${id}-label`,
      error || hint ? `${id}-message` : undefined,
    ),
    autoComplete: 'off',
    spellCheck: false,
    placeholder,
    'data-testid': `input-${label}`,
  } as const;
  return (
    <div className="flex flex-col gap-1">
      <label id={`${id}-label`} htmlFor={id} className="text-label">
        {label}
      </label>
      {/* With an action, a phone puts the buttons under the field, so the field keeps its width. */}
      <div className={`flex items-start gap-2 ${action ? 'max-sm:flex-wrap' : ''}`}>
        {shown ? (
          <textarea
            {...common}
            rows={multiLine ? 4 : 1}
            className={`${INPUT} min-w-0 flex-1 py-2 font-mono ${action ? 'max-sm:basis-full' : ''}`}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
            }}
          />
        ) : multiLine ? (
          <span
            className={`${INPUT} flex min-w-0 flex-1 items-center font-mono ${action ? 'max-sm:basis-full' : ''}`}
          >
            <Mask />
          </span>
        ) : (
          <input
            {...common}
            type="password"
            className={`${INPUT} min-w-0 flex-1 font-mono ${action ? 'max-sm:basis-full' : ''}`}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
            }}
          />
        )}
        <Toggle
          shown={shown}
          onToggle={() => {
            setShown(!shown);
          }}
        />
        {action}
      </div>
      <Message
        id={`${id}-message`}
        error={error}
        hint={hint ?? (multiLine && !shown ? m.items.multiLine : undefined)}
      />
    </div>
  );
}
