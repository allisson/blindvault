import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { useLanguage, useMessages } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { platform } from '../platform';
import type { Platform } from '../platform/platform';
import { Button, Message, WizardPlace } from './components';
import { useLayout } from './hooks';
import { Icon } from './icons';
import { bytes } from './StorageState';

/**
 * A step of a wizard: its name, and what to do meanwhile on the other device, if any (D253): a text,
 * or a numbered list under `otherTitle` (D316).
 */
export interface WizardStep {
  readonly name: string;
  readonly other?: string | readonly string[];
  readonly otherTitle?: string;
}

/** What a step's main action needs from its wizard: Cancel beside it, and its bar on a phone. */
interface Actions {
  readonly cancel: ReactNode;
  readonly bar: string;
  /** What to do on the other device, on a phone just above the main action (D316). */
  readonly aside: ReactNode;
  readonly claim: () => () => void;
}

const ActionsContext = createContext<Actions | undefined>(undefined);

/**
 * One step at a time (D253) on a screen of its own (D254): "Step N of M: name" over a bar of M
 * segments (D316), the step's content, what to do on the other device, and Cancel while there is
 * something to cancel. A failure says why and starts again from step 1.
 */
export function Wizard({
  steps,
  step,
  title,
  screen = true,
  progress = true,
  onCancel,
  cancelLabel,
  cancelTestId,
  children,
}: {
  readonly steps: readonly WizardStep[];
  /** 1-based. */
  readonly step: number;
  /** The flow's name, when nothing above names it. */
  readonly title?: string | undefined;
  /** On a screen of its own in Settings (D254); a live sync's Done step is not (D255). */
  readonly screen?: boolean;
  /** "Step N of M" and its bar; a failure's screen has none (D316). */
  readonly progress?: boolean;
  readonly onCancel?: (() => void) | undefined;
  /** Cancel's text, when it closes rather than cancels. */
  readonly cancelLabel?: string | undefined;
  readonly cancelTestId?: string;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const place = useContext(WizardPlace);
  const mobile = useLayout() === 'mobile';
  const [claimed, setClaimed] = useState(0);
  const claim = useCallback(() => {
    setClaimed((n) => n + 1);
    return () => {
      setClaimed((n) => n - 1);
    };
  }, []);
  const root = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const setTarget = (element: HTMLElement | null) => {
    target.current = element;
  };
  // The screen replaces what was clicked: the cursor moves into it, unless a field took it.
  useEffect(() => {
    if (!root.current?.contains(document.activeElement)) target.current?.focus();
  }, []);
  const current = steps[step - 1];
  // A failure's screen says what to do itself: no step, so nothing for the other device.
  const other = progress ? current?.other : undefined;
  const otherTitle = current?.otherTitle;
  // Beside the step on a computer, but under it in a start screen's card: beside it there, the
  // step's column leaves a QR code too small to read.
  const beside = other !== undefined && place.card !== true;
  const cancel = onCancel ? (
    <Button
      small
      variant="quiet"
      // Its text at the edge it stands on, not its padding (D369).
      className={
        place.card ? '-me-gutter sm:-me-3' : place.header || claimed ? '' : '-ms-gutter sm:-ms-3'
      }
      onClick={onCancel}
      data-testid={cancelTestId}
    >
      {cancelLabel ?? m.wizard.cancel}
    </Button>
  ) : null;
  // Cancel moves to the header on a phone and on the start screens, and beside the step's main
  // action elsewhere (D254).
  const header = place.header;
  const aside = other ? (
    // Beside the step on a computer, under it elsewhere (D316).
    <aside
      className={`flex flex-col gap-2 rounded-card border border-line bg-raised p-4 text-copy ${beside ? 'xl:w-64 xl:shrink-0' : ''}`}
      data-testid="wizard-other"
    >
      <span className="flex items-center gap-2 font-semibold">
        <Icon name="smartphone" className="text-muted" />
        {otherTitle ?? m.wizard.other}
      </span>
      {typeof other === 'string' ? (
        <span>{other}</span>
      ) : (
        <ol className="flex flex-col gap-2">
          {other.map((line, i) => (
            <li key={line} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-full border border-line text-xs font-semibold"
              >
                {i + 1}
              </span>
              <span>{line}</span>
            </li>
          ))}
        </ol>
      )}
    </aside>
  ) : null;

  // On a phone the other device's box goes above the main action, which sits at the foot (D316).
  const asideAbove = mobile && claimed > 0;
  const actions: Actions = {
    cancel: header ? null : cancel,
    // On a phone, at the foot of the screen on the page's ground, its buttons the screen's width
    // (D316). On a screen the keyboard shortens, as the Android app's, it follows the fields
    // instead of covering the one being typed in (D320). Inside a card it takes the card's ground.
    bar: mobile
      ? 'sticky bottom-0 z-10 mt-auto flex-col bg-surface py-3 in-data-card:bg-raised [@media(max-height:30rem)]:static'
      : 'flex-wrap items-center',
    aside: asideAbove ? aside : null,
    claim,
  };
  return (
    <ActionsContext.Provider value={actions}>
      <div
        ref={root}
        className={`flex w-full flex-col gap-3 max-sm:flex-1 ${beside ? 'max-w-[35rem] xl:max-w-none xl:flex-row xl:items-start xl:gap-8' : 'max-w-[35rem]'}`}
        data-testid="wizard"
        data-wizard={screen || undefined}
        data-aside={other ? true : undefined}
        data-step={step}
      >
        <div
          className={
            other
              ? '@container flex min-w-0 flex-1 flex-col gap-3 max-sm:[&>form]:flex-1'
              : 'contents max-sm:[&>form]:flex-1'
          }
        >
          {title ? (
            <h2 ref={setTarget} tabIndex={-1} className="text-heading">
              {title}
            </h2>
          ) : null}
          {progress ? (
            <div className="flex flex-col gap-1">
              <p
                ref={title ? undefined : setTarget}
                tabIndex={title ? undefined : -1}
                className="text-sm font-medium text-muted"
                aria-live="polite"
                data-testid="wizard-step"
              >
                {format(m.wizard.step, {
                  n: String(step),
                  total: String(steps.length),
                  name: current?.name ?? '',
                })}
              </p>
              {/* A segment per step, unnamed: the line above names the current one (D316). */}
              <ol className="flex gap-1" aria-hidden="true">
                {steps.map((s, i) => (
                  <li
                    key={s.name}
                    className={`h-1 min-w-0 flex-1 rounded-full ${i < step ? 'bg-accent' : 'bg-line'}`}
                  />
                ))}
              </ol>
            </div>
          ) : null}
          {children}
          {/* A step with no main action (a wait) keeps Cancel at its foot. */}
          {header === null && claimed === 0 && cancel ? (
            <div className="self-start">{cancel}</div>
          ) : null}
        </div>
        {asideAbove ? null : aside}
      </div>
      {header && cancel ? createPortal(cancel, header) : null}
    </ActionsContext.Provider>
  );
}

/** A step's main action: fixed at the bottom on a phone, with Cancel beside it elsewhere (D254). */
export function WizardActions({ children }: { readonly children: ReactNode }) {
  const actions = useContext(ActionsContext);
  const claim = actions?.claim;
  useLayoutEffect(() => claim?.(), [claim]);
  return (
    <>
      {actions?.aside}
      <div className={`flex gap-2 ${actions?.bar ?? 'flex-wrap items-center'}`} data-wizard-bar>
        {children}
        {actions?.cancel}
      </div>
    </>
  );
}

/** The step shown: `step`, or while it is `undefined` (a failure), the last one shown. */
export function useStep(step: number | undefined): number {
  const [last, setLast] = useState(step ?? 1);
  if (step !== undefined && step !== last) setLast(step);
  return step ?? last;
}

/** Options most never need, closed at first: the same network only, the STUN list (D253). */
export function AdvancedOptions({
  open = false,
  children,
}: {
  /** Open at first, when one of the options needs the user. */
  readonly open?: boolean;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  return (
    <details className="text-copy" open={open || undefined} data-testid="advanced-options">
      <summary className="cursor-pointer">{m.wizard.advanced}</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

/** A file step's hint: its types, and on the web and in the extension that a file may be dropped (D298). */
export function dropHint(m: Messages, kind: Platform['kind'], accept: string): string {
  const types = accept.split(',').join(', ');
  return kind === 'android' ? types : format(m.wizard.drop, { types });
}

/**
 * A file step's drop area over the same file input (D254): a file chosen or dropped is held, and
 * the step's Continue reads it. Once chosen, the area becomes the file's card with Change (D316).
 */
export function FileDrop({
  label,
  accept,
  file,
  disabled = false,
  error,
  testId,
  onFile,
}: {
  readonly label: string;
  readonly accept: string;
  readonly file: File | undefined;
  readonly disabled?: boolean;
  readonly error?: string | undefined;
  readonly testId: string;
  readonly onFile: (file: File) => void;
}) {
  const { messages: m, language } = useLanguage();
  const id = useId();
  const [over, setOver] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <span id={`${id}-label`} className="text-label text-action">
        {label}
      </span>
      <label
        className={`flex cursor-pointer rounded-card text-copy has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${file && !over ? 'items-center gap-3 border border-accent bg-raised p-4' : `flex-col items-center gap-1 border-2 border-dashed p-6 text-center ${over ? 'border-accent bg-accent-soft' : 'border-control bg-subtle'}`}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => {
          setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const dropped = e.dataTransfer.files[0];
          if (dropped && !disabled) onFile(dropped);
        }}
      >
        {file && !over ? (
          <>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-text">
              <Icon name="file-text" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold break-all">{file.name}</span>
              <span className="text-muted">{bytes(language, file.size)}</span>
            </span>
            <span className="rounded-control px-3 py-2 font-medium" aria-hidden="true">
              {m.wizard.change}
            </span>
          </>
        ) : (
          <>
            <Icon name="upload" className="text-muted" />
            <span className="font-medium break-all">{m.wizard.chooseFile}</span>
            <span className="text-muted">{dropHint(m, platform.kind, accept)}</span>
          </>
        )}
        <input
          type="file"
          accept={accept}
          disabled={disabled}
          className="sr-only"
          aria-labelledby={`${id}-label`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-message` : undefined}
          data-testid={testId}
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (chosen) onFile(chosen);
          }}
        />
      </label>
      <Message id={`${id}-message`} error={error} />
    </div>
  );
}
