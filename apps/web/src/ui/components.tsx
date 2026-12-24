import {
  type ComponentProps,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

import { manifestHash } from '../app/build-info';
import { armAfterDelay } from '../app/input-delay';
import { sharedOrigin } from '../app/origin';
import { type StorageWarning, safariTab } from '../app/storage-state';
import { useMessages } from '../i18n/context';
import { format } from '../i18n/messages';
import { platform } from '../platform';
import type { Platform } from '../platform/platform';
import { AboutBuild, useRead } from './About';
import { useAbout } from './about-context';
import { useLayout } from './hooks';
import { Icon, type IconName } from './icons';
import { useUpdates } from './update-context';

// Touch targets of at least 44 px on coarse pointers (overview §13.1).
export const TARGET = 'min-h-10 pointer-coarse:min-h-11';
// Text field, text area and select (D233): the border darkens on hover, turns danger when invalid;
// the focus ring is global (index.css).
export const INPUT = `min-h-field rounded-control border border-control bg-raised px-3 text-base pointer-coarse:text-touch text-fg enabled:hover:border-fg aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:opacity-60`;

/** A row of the folder tree or the item list: the current one takes the accent's soft fill. */
export const ROW = `${TARGET} w-full truncate rounded-control px-2 text-left text-nav hover:bg-subtle`;
/** The open item in a list; the sidebar's destination is raised instead (D365). */
export const PICKED = 'aria-[current]:bg-accent-soft';
export const DESTINATION =
  'flex items-center gap-3 rounded-[0.625rem]! px-3! text-action aria-[current]:bg-raised aria-[current]:text-fg aria-[current]:shadow-raised';

/** The title of a screen and of an item, larger than a dialog's or a card's (D365). */
export const SCREEN_TITLE = 'text-item sm:text-screen';
export const ITEM_TITLE = 'text-item';

/** A page's margins; on a desktop, a page under Back sits closer to it (D365). */
export const PAGE = 'px-gutter pt-1 pb-6 sm:px-8 sm:py-7 lg:px-12 lg:group-data-back:pt-1';

const LOOK = {
  primary: 'bg-accent text-accent-ink enabled:hover:bg-accent-hover',
  // The text names it, so its edge needs no 3:1; one with an icon alone takes ICON_ONLY's (D369).
  secondary: 'border border-line bg-raised text-fg enabled:hover:bg-subtle',
  // Lighter than the text it acts on (D368).
  quiet: 'text-action enabled:hover:bg-subtle',
  danger: 'bg-danger text-danger-ink enabled:hover:bg-danger-hover',
} as const;

// A press scales the button down for 150 ms, only for users who have not asked for reduced motion.
const PRESS =
  'motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out motion-safe:enabled:active:scale-[0.97]';

/** A secondary button with an icon alone: a square whose edge keeps the 3:1 of a control (D369). */
export const ICON_ONLY = 'w-11 px-0! border-control!';

// The canvas's two buttons (D369): 44 px, and 36 px in a card, a list or the sidebar of a computer.
// A phone and a coarse pointer keep the 44 px.
const SIZE = {
  full: 'min-h-11 rounded-control px-gutter py-2 text-base',
  small:
    'min-h-11 rounded-control px-gutter py-2 text-base sm:rounded-small sm:px-3 sm:py-1 sm:text-copy sm:pointer-fine:min-h-9',
  always: 'min-h-9 rounded-small px-3 py-1 text-copy pointer-coarse:min-h-11',
} as const;

/**
 * A button (D233). `small` is the canvas's small one, on a phone's width too with `always`, as in
 * the popup. `busy` disables it and shows a spinner beside its label; under reduced motion the
 * spinner is hidden and the label, which names the work in progress, stays.
 */
export function Button({
  variant = 'primary',
  small = false,
  busy = false,
  className = '',
  disabled,
  children,
  ...props
}: ComponentProps<'button'> & {
  readonly variant?: keyof typeof LOOK;
  readonly small?: boolean | 'always';
  readonly busy?: boolean;
}) {
  const size = SIZE[small === 'always' ? 'always' : small ? 'small' : 'full'];
  return (
    <button
      type="button"
      className={`${size} font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${PRESS} ${LOOK[variant]} ${className}`}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
}

/** Work in progress, beside the text that names it. Nothing turns under reduced motion. */
export function Spinner() {
  return (
    <Icon name="loader-circle" className="me-2 motion-safe:animate-spin motion-reduce:hidden" />
  );
}

/** How long a copy shows its check (D231). */
export const CHECK_MS = 1500;

/** A check shown for `CHECK_MS` after each `show()`; a new `show()` restarts it. */
export function useCheck(): readonly [boolean, () => void] {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown === 0) return;
    const timer = setTimeout(() => {
      setShown(0);
    }, CHECK_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [shown]);
  return [
    shown !== 0,
    () => {
      setShown((n) => n + 1);
    },
  ];
}

/** The check beside a copy button's label: decorative, the copy's status note says what happened. */
export function CopyCheck({ shown }: { readonly shown: boolean }) {
  return shown ? (
    <span data-testid="copy-check">
      <Icon name="check" className="me-2 text-success motion-safe:animate-pop" />
    </span>
  ) : null;
}

/**
 * The native modal dialog (D231, D233): the focus stays inside, Escape calls `onCancel` and the rest
 * of the page is inert. Shown while mounted. On a phone it is a bottom sheet (D250). It focuses its
 * `[data-initial-focus]` element, if any, in place of the first focusable one (D334).
 */
export function Modal({
  onCancel,
  children,
  ...props
}: Omit<ComponentProps<'dialog'>, 'onCancel'> & { readonly onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const sheet = useLayout() === 'mobile';
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    }
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      data-sheet={sheet || undefined}
      className={`bg-raised text-fg shadow-raised backdrop:bg-scrim motion-safe:animate-enter ${
        sheet
          ? 'mx-0 mt-auto mb-0 w-full max-w-none rounded-t-card p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]'
          : 'm-auto w-[calc(100%-2rem)] max-w-md rounded-card p-6'
      }`}
      onCancel={(e) => {
        // Escape: the caller unmounts the dialog.
        e.preventDefault();
        onCancel();
      }}
      {...props}
    >
      {children}
    </dialog>
  );
}

/**
 * A destructive or security confirmation in a `Modal`; its text is the caller's, unchanged from the
 * inline confirmation it replaces. On a phone its buttons are full width with the action first. A
 * `title` heads it and names it (D316); without one, the action names it. `unprompted`, for one that
 * opens without the user's action, focuses the cancel and keeps the action disabled a moment after
 * it shows and after each focus of the window, so a key or click meant for the page does not
 * confirm it (D334, P-02).
 */
export function ConfirmDialog({
  confirm,
  cancel,
  onConfirm,
  onCancel,
  busy = false,
  tone = 'danger',
  title,
  unprompted = false,
  children,
  ...props
}: Omit<ComponentProps<'dialog'>, 'onCancel' | 'title'> & {
  readonly confirm: string;
  readonly cancel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly busy?: boolean;
  readonly tone?: 'danger' | 'primary';
  readonly title?: string;
  readonly unprompted?: boolean;
}) {
  const sheet = useLayout() === 'mobile';
  const id = useId();
  const [armed, setArmed] = useState(!unprompted);
  useEffect(() => (unprompted ? armAfterDelay(window, setArmed) : undefined), [unprompted]);
  const confirmButton = (className?: string) => (
    <Button variant={tone} busy={busy} disabled={!armed} className={className} onClick={onConfirm}>
      {confirm}
    </Button>
  );
  const cancelButton = (className?: string) => (
    <Button
      variant="secondary"
      disabled={busy}
      className={className}
      data-initial-focus={unprompted || undefined}
      onClick={onCancel}
    >
      {cancel}
    </Button>
  );
  return (
    <Modal
      aria-label={title === undefined ? confirm : undefined}
      aria-labelledby={title === undefined ? undefined : id}
      onCancel={() => {
        // Not once the work started.
        if (!busy) onCancel();
      }}
      {...props}
    >
      <div className="flex flex-col gap-4">
        {title === undefined ? null : (
          <h2 id={id} className="text-title break-words">
            {title}
          </h2>
        )}
        {children}
        {sheet ? (
          <div className="flex flex-col gap-2">
            {confirmButton('min-h-11')}
            {cancelButton('min-h-11')}
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            {cancelButton()}
            {confirmButton()}
          </div>
        )}
      </div>
    </Modal>
  );
}

/**
 * A "…" button whose actions open below it in a native popover (D245): the browser closes it on
 * Escape or a click outside, and Tab moves through its buttons, a disclosure rather than an ARIA
 * menu. Choosing an action closes it. With `sheet`, a phone shows them as a bottom sheet titled
 * by `label`, with Cancel at its foot (D316). With `text`, the button shows `label` and a chevron,
 * and its actions open from its start, as the editor's "Add a field" (D316).
 */
export function Overflow({
  label,
  className = '',
  bordered = false,
  sheet: sheetAsked = false,
  text = false,
  testId,
  children,
}: {
  readonly label: string;
  readonly className?: string;
  /** Drawn as a secondary button, beside one (D316). */
  readonly bordered?: boolean;
  readonly sheet?: boolean;
  readonly text?: boolean;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const sheet = useLayout() === 'mobile' && sheetAsked;
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pop = popover.current;
    if (!pop) return;
    // No anchor positioning in every browser yet: placed under its button each time it opens.
    const place = (e: Event) => {
      const at = button.current?.getBoundingClientRect();
      if (!at || (e as ToggleEvent).newState !== 'open') return;
      // A sheet sits at the bottom; a popover under its button, from its end or, with text, its
      // start, and kept inside the viewport (D318).
      pop.style.top = sheet ? '' : `${String(at.bottom + 4)}px`;
      pop.style.right = '';
      pop.style.left = '';
      pop.style.maxHeight = '';
      if (sheet) return;
      // Measured while still hidden, so the first paint is already inside the viewport.
      pop.style.display = 'flex';
      pop.style.visibility = 'hidden';
      const { width: across } = pop.getBoundingClientRect();
      pop.style.display = '';
      pop.style.visibility = '';
      const margin = 8;
      const viewport = document.documentElement.clientWidth;
      const wanted = text ? Math.max(16, at.left) : at.right - across;
      pop.style.left = `${String(Math.max(margin, Math.min(wanted, viewport - across - margin)))}px`;
    };
    // Opened, it is measured: one that would end below the viewport goes to the side with more
    // room, and scrolls if it still does not fit.
    const flip = (e: Event) => {
      const at = button.current?.getBoundingClientRect();
      if (sheet || !at || (e as ToggleEvent).newState !== 'open') return;
      const height = pop.getBoundingClientRect().height;
      const below = window.innerHeight - at.bottom - 12;
      const above = at.top - 12;
      if (height <= below) return;
      if (above > below) {
        pop.style.maxHeight = `${String(above)}px`;
        pop.style.top = `${String(at.top - 4 - Math.min(height, above))}px`;
      } else {
        pop.style.maxHeight = `${String(below)}px`;
      }
    };
    pop.addEventListener('beforetoggle', place);
    pop.addEventListener('toggle', flip);
    return () => {
      pop.removeEventListener('beforetoggle', place);
      pop.removeEventListener('toggle', flip);
    };
  }, [sheet, text]);
  return (
    <>
      <Button
        ref={button}
        variant={bordered ? 'secondary' : 'quiet'}
        className={`${text ? '' : bordered ? ICON_ONLY : 'px-3!'} ${text ? 'inline-flex items-center gap-2' : ''} ${className}`}
        aria-label={text ? undefined : label}
        title={text ? undefined : label}
        popoverTarget={id}
        data-testid={testId}
      >
        {text ? (
          <>
            <Icon name="plus" />
            {label}
            <Icon name="chevron-down" />
          </>
        ) : (
          <Icon name="ellipsis" />
        )}
      </Button>
      <div
        ref={popover}
        id={id}
        popover="auto"
        className={`fixed m-0 flex-col gap-1 bg-raised text-fg shadow-raised [&:popover-open]:flex [&>button]:text-fg ${
          sheet
            ? 'inset-x-0 top-auto bottom-0 max-h-[80dvh] w-full max-w-none overflow-y-auto rounded-t-card p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] backdrop:bg-scrim [&>button]:min-h-12 [&>button]:text-base'
            : 'inset-auto max-h-[60dvh] w-max max-w-[min(20rem,calc(100vw-1rem))] min-w-48 overflow-y-auto rounded-card border border-line p-1'
        }`}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('button')) {
            e.currentTarget.hidePopover();
          }
        }}
      >
        {sheet ? <h2 className="px-4 pb-2 text-sm font-medium text-muted">{label}</h2> : null}
        {children}
        {sheet ? (
          <Button variant="secondary" className="mt-3">
            {m.items.cancel}
          </Button>
        ) : null}
      </div>
    </>
  );
}

/** The look of a list filter's pill. */
export const PILL = `${TARGET} inline-flex min-w-0 items-center gap-2 rounded-full border border-line bg-raised px-3 text-sm font-semibold text-action hover:bg-subtle max-sm:min-h-11 max-sm:gap-1 max-[374px]:px-2`;

/**
 * A list filter's pill (D254): its choices open below it in a native popover, or as a bottom sheet
 * on a phone. The browser closes it on Escape or a click outside; choosing an entry marked
 * `data-choice` closes it too.
 */
export function Pill({
  label,
  icon,
  on,
  bare = false,
  children,
  ...props
}: ComponentProps<'button'> & {
  readonly label: string;
  readonly icon?: IconName;
  /** A choice other than all is in force. */
  readonly on: boolean;
  /** The icon alone: the caller names it with `aria-label`. */
  readonly bare?: boolean;
  readonly children: ReactNode;
}) {
  const sheet = useLayout() === 'mobile';
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pop = popover.current;
    if (!pop) return;
    const place = (e: Event) => {
      const at = button.current?.getBoundingClientRect();
      if (!at || (e as ToggleEvent).newState !== 'open') return;
      // A sheet sits at the bottom; a popover under its button, inside the viewport.
      const width = document.documentElement.clientWidth;
      pop.style.top = sheet ? '' : `${String(at.bottom + 4)}px`;
      pop.style.left = sheet
        ? ''
        : `${String(Math.max(16, Math.min(at.left, width - 16 - 256)))}px`;
    };
    const toggle = (e: Event) => {
      setOpen((e as ToggleEvent).newState === 'open');
    };
    pop.addEventListener('beforetoggle', place);
    pop.addEventListener('toggle', toggle);
    return () => {
      pop.removeEventListener('beforetoggle', place);
      pop.removeEventListener('toggle', toggle);
    };
  }, [sheet]);
  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-expanded={open}
        data-on={on || undefined}
        className={`${PILL} data-on:border-accent data-on:bg-accent-soft data-on:text-accent-text`}
        {...props}
      >
        {icon ? <Icon name={icon} className="shrink-0" /> : null}
        {bare ? null : (
          <>
            <span className="truncate">{label}</span>
            <Icon name="chevron-down" className="shrink-0" />
          </>
        )}
      </button>
      <div
        ref={popover}
        id={id}
        popover="auto"
        className={`fixed m-0 overflow-y-auto bg-raised p-1 text-fg shadow-raised ${
          sheet
            ? 'inset-x-0 top-auto bottom-0 max-h-[80dvh] w-full max-w-none rounded-t-card p-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] backdrop:bg-scrim'
            : 'inset-auto max-h-[60dvh] w-64 rounded-card border border-line'
        }`}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('[data-choice]')) {
            e.currentTarget.hidePopover();
          }
        }}
      >
        {children}
      </div>
    </>
  );
}

const TONES = {
  danger: 'bg-danger-soft text-danger-text',
  warning: 'bg-warning-soft text-warning-text',
  info: 'bg-info-soft text-info-text',
} as const;

/** A full-width banner above the screen; the caller sets its role: alert, status or note (D233). */
export function Banner({
  tone,
  className = '',
  ...props
}: ComponentProps<'div'> & { readonly tone: keyof typeof TONES }) {
  return <div className={`px-4 py-2 text-copy ${TONES[tone]} ${className}`} {...props} />;
}

const BADGE = {
  neutral: 'bg-subtle text-action',
  accent: 'bg-accent-soft text-accent-text',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning-text',
} as const;

/** A short label: the lock state, a tag. */
export function Badge({
  tone = 'neutral',
  className = '',
  ...props
}: ComponentProps<'span'> & { readonly tone?: keyof typeof BADGE }) {
  const look = BADGE[tone];
  return (
    <span
      className={`rounded-full px-chip py-1 text-xs font-semibold ${look} ${className}`}
      {...props}
    />
  );
}

/** An icon in a tinted square, at the head of a card or a device's row. */
const TILE = {
  solid: 'bg-accent text-accent-ink',
  accent: 'bg-accent-soft text-accent-text',
  neutral: 'bg-subtle text-action',
  /** Beside a card's heading: the neutral one with an edge (D369). */
  card: 'border border-line bg-subtle text-action',
} as const;

export type TileTone = keyof typeof TILE;

export function Tile({ icon, tone }: { readonly icon: IconName; readonly tone: TileTone }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-10 shrink-0 items-center justify-center rounded-control ${TILE[tone]}`}
    >
      <Icon name={icon} className="size-5!" />
    </span>
  );
}

/**
 * A field's description: on Android its label first, since the WebView drops every name a field
 * gets and keeps its description (D299), then the field's error or hint.
 */
export function describedBy(
  kind: Platform['kind'],
  label: string,
  message?: string,
): string | undefined {
  const ids = [kind === 'android' ? label : undefined, message].filter(
    (x): x is string => x !== undefined,
  );
  return ids.length > 0 ? ids.join(' ') : undefined;
}

export function Field({
  label,
  hint,
  error,
  type,
  revealed = false,
  after,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  /** Beside a short input, part of its description: a unit, a range (D317). */
  readonly after?: ReactNode;
  /** A password field shown when it appears, as a generated passphrase to write down (D155). */
  readonly revealed?: boolean;
}) {
  const m = useMessages();
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(revealed);
  const password = type === 'password';
  // Masked again on submit, a failed one included; a new screen or a lock unmounts it (D254).
  useEffect(() => {
    const form = ref.current?.form;
    if (!password || !form) return;
    const hide = () => {
      setShown(false);
    };
    form.addEventListener('submit', hide);
    return () => {
      form.removeEventListener('submit', hide);
    };
  }, [password]);
  return (
    <div className="flex flex-col gap-1">
      <label id={`${id}-label`} htmlFor={id} className="text-label text-action">
        {label}
      </label>
      <div className={`relative flex ${after ? 'items-center gap-3' : ''}`}>
        {/* Off by default: the form history keeps typed values on disk in cleartext (D174), and a
            spellchecker can send them to a remote service (D176). */}
        <input
          ref={ref}
          id={id}
          type={password && shown ? 'text' : type}
          className={`${INPUT} ${after ? 'w-36 min-w-0' : 'min-w-0 flex-1'} ${password ? 'pe-11' : ''}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(
            platform.kind,
            `${id}-label`,
            [error || hint ? `${id}-message` : undefined, after ? `${id}-after` : undefined]
              .filter((x) => x !== undefined)
              .join(' ') || undefined,
          )}
          autoComplete="off"
          spellCheck={false}
          {...props}
        />
        {password ? (
          <button
            type="button"
            aria-pressed={shown}
            title={shown ? m.items.hidePassword : m.items.showPassword}
            disabled={props.disabled}
            className={`${TARGET} absolute inset-y-0 end-0 inline-flex min-w-10 items-center justify-center rounded-control text-muted hover:text-fg disabled:opacity-50`}
            onClick={() => {
              setShown(!shown);
            }}
          >
            <Icon name={shown ? 'eye-off' : 'eye'} />
            <span className="sr-only">{shown ? m.items.hidePassword : m.items.showPassword}</span>
          </button>
        ) : null}
        {after ? (
          <span id={`${id}-after`} className="flex flex-1 items-center gap-3 text-muted">
            {after}
          </span>
        ) : null}
      </div>
      <Message id={`${id}-message`} error={error} hint={hint} />
    </div>
  );
}

/** A field's error or hint, which the field names as its description (`aria-describedby`). */
export function Message({
  id,
  error,
  hint,
}: {
  readonly id: string;
  readonly error?: string | undefined;
  readonly hint?: ReactNode;
}) {
  if (error) {
    return (
      <p role="alert" className="flex gap-1 text-copy text-danger">
        <span className="flex h-5 items-center">
          <Icon name="triangle-alert" />
        </span>
        <span id={id}>{error}</span>
      </p>
    );
  }
  return hint ? (
    <p id={id} className="text-sm text-muted">
      {hint}
    </p>
  ) : null;
}

export function TextArea({
  label,
  hint,
  error,
  mono = false,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  /** A Recovery Phrase is typed in the monospace face (overview §13.7, D315). */
  readonly mono?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label id={`${id}-label`} htmlFor={id} className="text-label text-action">
        {label}
      </label>
      <textarea
        id={id}
        rows={4}
        className={`${INPUT} py-2 ${mono ? 'font-mono' : ''}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(
          platform.kind,
          `${id}-label`,
          error || hint ? `${id}-message` : undefined,
        )}
        autoComplete="off"
        spellCheck={false}
        {...props}
      />
      <Message id={`${id}-message`} error={error} hint={hint} />
    </div>
  );
}

const NOTICE = {
  neutral: 'bg-subtle text-fg',
  /** Something done that still holds, such as the last backup (D317). */
  accent: 'bg-accent-soft text-accent-text',
  /** A check that passed, such as the provider's link check (D316). */
  success: 'bg-subtle text-success',
  warning: TONES.warning,
  danger: TONES.danger,
} as const;

/**
 * A notice: why something cannot be done, or a warning. A warning takes the warning tone and what
 * cannot be undone the danger tone, with the `Banner` pairs (D315); an icon goes before the text.
 */
export function Notice({
  tone = 'neutral',
  icon,
  children,
}: {
  readonly tone?: keyof typeof NOTICE;
  readonly icon?: IconName;
  readonly children: ReactNode;
}) {
  return (
    <p
      role="note"
      className={`flex gap-2 rounded-control px-3 py-2 text-copy ${NOTICE[tone]}`}
      data-tone={tone}
    >
      {icon ? (
        <span className="flex h-5 items-center">
          <Icon name={icon} />
        </span>
      ) : null}
      <span>{children}</span>
    </p>
  );
}

/**
 * What an action answered: a `Notice` a screen reader announces and a long list does not hide. Kept
 * mounted while it says nothing, since a live region added with its text may not be announced.
 */
export function LiveNotice({ children }: { readonly children: string | undefined }) {
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (children !== undefined) at.current?.scrollIntoView({ block: 'nearest' });
  }, [children]);
  return (
    <div ref={at} role="status" className={children === undefined ? 'sr-only' : ''}>
      {children === undefined ? null : <Notice>{children}</Notice>}
    </div>
  );
}

/** An error that names what went wrong, in a box of the danger tone (D315). */
export function Alert({ className = '', ...props }: ComponentProps<'div'>) {
  return (
    <div
      role="alert"
      className={`rounded-control px-3 py-2 text-copy ${TONES.danger} ${className}`}
      {...props}
    />
  );
}

/**
 * The always-visible lock state (overview §13.2), neutral (D254); its padlock says locked (D369). */
export function LockState({
  unlocked,
  className = '',
}: {
  readonly unlocked: boolean;
  readonly className?: string;
}) {
  const m = useMessages();
  return (
    <Badge
      data-testid="lock-state"
      className={`inline-flex items-center gap-1 text-muted ${className}`}
    >
      {unlocked ? null : <Icon name="lock" className="size-3.5" />}
      <span>{unlocked ? m.app.unlocked : m.app.locked}</span>
    </Badge>
  );
}

/**
 * The app's name with its mark (D254, D342), or alone in a tablet's header (D369).
 */
export function Brand({ mark = true }: { readonly mark?: boolean | 'small' }) {
  const m = useMessages();
  return (
    // The app's name never shrinks: what shares its bar gives way to it (D318).
    <div className="flex shrink-0 items-center gap-2">
      {mark ? (
        <span
          aria-hidden="true"
          className={`flex shrink-0 items-center justify-center bg-accent text-accent-ink ${mark === 'small' ? 'size-7 rounded-[0.5rem]' : 'size-8 rounded-control'}`}
          data-testid="brand-icon"
        >
          <Icon name="shield-check" />
        </span>
      ) : null}
      <span className={`whitespace-nowrap ${mark === 'small' ? 'font-bold' : 'font-semibold'}`}>
        {m.app.name}
      </span>
    </div>
  );
}

const noUpdates = () => () => undefined;

function useOffer() {
  const updates = useUpdates();
  const state = useSyncExternalStore(updates?.monitor.subscribe ?? noUpdates, () =>
    updates?.monitor.getState(),
  );
  const allowed = useSyncExternalStore(
    updates?.controller.subscribe ?? noUpdates,
    () => updates?.controller.updateAllowed ?? false,
  );
  const offer = state?.offer;
  if (!updates || !offer || state.changedWorker || !allowed) return undefined;
  return { monitor: updates.monitor, offer, postponed: state.postponed };
}

/**
 * An asset update the service worker staged, with the running and new versions and the full
 * manifest hash, offered only between flows (D152, D191), in a dialog (D316). Updating locks and
 * reloads; "Not now" keeps the offer behind `UpdateEntry`.
 */
export function UpdateDialog() {
  const m = useMessages();
  const id = useId();
  const update = useOffer();
  if (!update || update.postponed) return null;
  const { monitor, offer } = update;
  return (
    <ConfirmDialog
      aria-label={undefined}
      aria-labelledby={id}
      data-testid="update-dialog"
      tone="primary"
      unprompted
      confirm={m.update.apply}
      cancel={m.update.later}
      onConfirm={() => {
        void monitor.apply();
      }}
      onCancel={() => {
        monitor.postpone();
      }}
    >
      <h2 id={id} className="text-title">
        {m.update.title}
      </h2>
      <p>{format(m.update.available, { current: __APP_VERSION__, next: offer.version })}</p>
      <div className="flex flex-col gap-1 text-copy">
        <p className="text-muted">{m.update.hash}</p>
        <code
          data-testid="update-hash"
          className="rounded-control bg-subtle px-3 py-2 font-mono break-all"
        >
          {offer.hash}
        </code>
      </div>
      <p className="text-sm text-muted">
        {m.update.verify} {m.update.note}
      </p>
    </ConfirmDialog>
  );
}

/** Reopens an update postponed with "Not now" (D316). */
export function UpdateEntry({ className = '' }: { readonly className?: string }) {
  const m = useMessages();
  const update = useOffer();
  if (!update?.postponed) return null;
  const { monitor } = update;
  return (
    <button
      type="button"
      className={`${TARGET} flex items-center gap-2 rounded-control text-start text-sm font-semibold hover:underline ${className}`}
      onClick={() => {
        monitor.resume();
      }}
      data-testid="update-open"
    >
      <Icon name="refresh-cw" className="size-4 shrink-0" />
      {m.update.title}
    </button>
  );
}

/** Shown on every screen when the app runs on an origin other sites share (D90). */
export function SharedOriginWarning() {
  const m = useMessages();
  if (!sharedOrigin(location)) return null;
  return (
    <Banner tone="danger" role="alert" data-testid="shared-origin">
      {m.origin.shared}
    </Banner>
  );
}

/**
 * A storage warning: none can be dismissed, each goes once its condition ends (D196). One line with
 * its icon; "Details" shows the whole text (D254).
 */
export function StorageAlert({
  warning,
  text,
}: {
  readonly warning: StorageWarning;
  readonly text: string;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Banner
      tone="danger"
      role="alert"
      data-testid="storage-warning"
      data-warning={warning}
      className="flex items-start gap-2 border-b border-line"
    >
      <span className="flex h-5 shrink-0 items-center">
        <Icon name="triangle-alert" />
      </span>
      <p id={id} className={`min-w-0 flex-1 ${open ? '' : 'truncate'}`}>
        {text}
      </p>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="font-semibold whitespace-nowrap underline pointer-coarse:-my-2 pointer-coarse:min-h-11"
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? m.storage.less : m.storage.details}
      </button>
    </Banner>
  );
}

/**
 * Whether the screens inside hold a vault: `none` for the first screen and the starts (D198),
 * `unknown` while starting, before the app knows.
 */
export const VaultHeld = createContext<'yes' | 'none' | 'unknown'>('yes');

/**
 * Where a wizard's Cancel goes (D254): the header on a phone and on the start screens, if set.
 * `card` is a start screen's card, too narrow for anything beside the step.
 */
export const WizardPlace = createContext<{
  readonly header: HTMLElement | null;
  readonly card?: boolean;
}>({ header: null });

/** Where a phone's main destination puts its title: the header's line, beside Lock (D365). */
export const TitlePlace = createContext<HTMLElement | null>(null);

/**
 * A main destination's title: in the header on a phone, in its own place elsewhere (D365). A list
 * under another screen stays mounted, so it says whether it is `shown`.
 */
export function MainTitle({
  shown = true,
  children,
}: {
  readonly shown?: boolean;
  readonly children: ReactNode;
}) {
  const place = useContext(TitlePlace);
  return place && shown ? createPortal(children, place) : children;
}

/**
 * Before unlock only the Safari warning applies: it does not depend on the vault (D55, D196). With
 * no vault yet there is nothing to move, so it says to start in the installed app (D198).
 */
export function SafariTabWarning() {
  const m = useMessages();
  const held = useContext(VaultHeld);
  if (held === 'unknown' || !safariTab()) return null;
  return (
    <StorageAlert
      warning="safari-tab"
      text={held === 'none' ? m.storage.safariTabNoVault : m.storage.safariTab}
    />
  );
}

const MARK = {
  accent: 'bg-accent-soft text-accent-text',
  danger: 'bg-danger-soft text-danger-text',
  warning: 'bg-warning-soft text-warning-text',
} as const;

/** A screen's icon in a tinted square: the accent, or a failure's or a warning's tone (D316). */
export function CardMark({
  name,
  tone,
}: {
  readonly name: IconName;
  readonly tone: keyof typeof MARK;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-12 items-center justify-center rounded-control ${MARK[tone]}`}
    >
      <Icon name={name} className="size-5!" />
    </span>
  );
}

/**
 * A screen shown before unlock (D316): a centered card on a tablet and a computer, the whole screen
 * on a phone. A `hero` goes beside the card on a computer and above it elsewhere, and takes the
 * app's name and the page's heading, the card's title then a heading of the second level.
 */
export function Card({
  title,
  icon,
  hero,
  strip,
  children,
}: {
  readonly title: string;
  /** The screen's mark above the title (D316). */
  readonly icon?: { readonly name: IconName; readonly tone: keyof typeof MARK } | undefined;
  readonly hero?: ReactNode;
  /** A note across the screen's foot, under the card and its hero (D316). */
  readonly strip?: ReactNode;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const held = useContext(VaultHeld);
  // The extension names its build by its hash too, as its version lock does (extension.md §8.2).
  const hash = useRead(platform.kind === 'extension' ? manifestHash : undefined);
  // Before unlock is where verifying the build matters most (D192).
  const [about, setAbout] = useAbout();
  const updates = useUpdates();
  const holdsPhrase = useSyncExternalStore(
    updates?.controller.subscribe ?? noUpdates,
    () => updates?.controller.holdsPhrase ?? false,
  );
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const heading = about ? m.about.title : title;
  // The app's name once (D254): a title that is the name is the brand's, for screen readers only.
  const named = heading === m.app.name;
  const Heading = hero ? 'h2' : 'h1';
  return (
    <div className="flex min-h-dvh flex-col bg-surface text-fg">
      <SharedOriginWarning />
      <SafariTabWarning />
      <UpdateDialog />
      <main
        className={`flex flex-1 flex-col items-center sm:justify-center sm:gap-8 sm:p-4 ${hero ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_32.5rem] lg:gap-18 lg:px-20' : ''}`}
      >
        {hero}
        <section className="flex w-full flex-1 flex-col gap-4 p-6 sm:max-w-[32.5rem] sm:flex-none sm:rounded-card sm:border sm:border-line sm:bg-raised sm:p-8 sm:shadow-raised">
          {/* The hero holds the name; no lock state before a vault exists. */}
          {hero ? null : (
            <header className="flex flex-wrap items-center gap-2">
              <Brand />
              <span className="flex-1" />
              {held === 'yes' ? <LockState unlocked={false} /> : null}
              {/* A wizard's Cancel (D254). */}
              <span ref={setHeader} className={about ? 'hidden' : 'contents'} />
            </header>
          )}
          {icon && !about ? <CardMark {...icon} /> : null}
          <Heading className={named && !hero ? 'sr-only' : 'text-title'}>{heading}</Heading>
          {about ? (
            <>
              <AboutBuild />
              <Button
                variant="quiet"
                className="self-start"
                onClick={() => {
                  setAbout(false);
                }}
              >
                {m.app.back}
              </Button>
            </>
          ) : null}
          {/* Hidden, not unmounted: a flow in progress keeps what was typed (D192). */}
          <div className={about ? 'hidden' : 'contents'}>
            <WizardPlace.Provider value={{ header, card: true }}>{children}</WizardPlace.Provider>
          </div>
          <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 sm:mt-2">
            <p className="font-mono text-xs text-muted">
              {typeof hash === 'string'
                ? format(m.start.extensionBuild, {
                    version: __APP_VERSION__,
                    hash: hash.slice(0, 8),
                  })
                : `v${__APP_VERSION__}`}
            </p>
            <UpdateEntry />
            {about || holdsPhrase ? null : (
              <button
                type="button"
                className={`${TARGET} text-sm font-semibold text-muted underline hover:text-fg`}
                onClick={() => {
                  setAbout(true);
                }}
              >
                {m.about.open}
              </button>
            )}
          </footer>
        </section>
      </main>
      {strip ? <div className="px-6 pb-6 sm:px-4 lg:px-20">{strip}</div> : null}
    </div>
  );
}
