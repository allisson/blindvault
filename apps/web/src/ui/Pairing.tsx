import { DEFAULT_PREFERENCES, type RejectedRecord, type VaultSession } from '@blindvault/vault';
import {
  type ComponentProps,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from 'react';

import { recordIdPrefix } from '../app/backup-file';
import {
  type ExportAuth,
  type PairingFlow,
  type PairingStart,
  type ReadmissionStart,
  type VaultController,
} from '../app/controller';
import { deviceName } from '../app/device-name';
import { devicesOf } from '../app/devices';
import { hex } from '../app/ids';
import { type PairingStage, type PayloadCheck } from '../app/pairing';
import {
  DEFAULT_STUN_URLS,
  type StunList,
  loadStunSettings,
  parseStunList,
  resetStunList,
  saveStunList,
  stunHosts,
} from '../app/stun-settings';
import { useLanguage, useMessages } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { platform } from '../platform';
import { keystoreError } from './keystore';
import {
  Alert,
  Badge,
  Button,
  CardMark,
  CopyCheck,
  Field,
  Notice,
  SCREEN_TITLE,
  TARGET,
  TextArea,
  useCheck,
} from './components';
import { MergeNotices } from './MergeBackup';
import { NewPassword } from './NewPassword';
import { Icon } from './icons';
import { QrCode, QrScanner } from './Qr';
import { DeviceNameForm, recordTypeName } from './Settings';
import { AdvancedOptions, Wizard, WizardActions, type WizardStep, useStep } from './Wizard';

// The pairing screens (§8.4, D202, D203): A invites from Settings › Devices, B joins from the pair
// start. Each payload is shown as a QR code and as text; the other device scans it or pastes it
// (D208). Both devices show the SAS, and the user says on each
// whether it matches. A re-admission (§9, D207) runs from Settings › Devices on both devices, either
// one showing its text first. The flow lives in the controller, so a lock ends it whatever is on
// screen.

/** The stage of the pairing in progress, when it is `flow`. */
function usePairing(controller: VaultController, flow: PairingFlow): PairingStage | undefined {
  const stage = useSyncExternalStore(controller.subscribe, () => controller.pairing);
  const current = useSyncExternalStore(controller.subscribe, () => controller.pairingFlow);
  return current === flow ? stage : undefined;
}

/** Six digits in two groups of three (pairing-protocol.md §6.2). */
function grouped(sas: string): string {
  return `${sas.slice(0, 3)} ${sas.slice(3)}`;
}

function payloadError(
  m: Messages,
  check: PayloadCheck | undefined,
  flow: PairingFlow,
): string | undefined {
  const p = m.pairing;
  switch (check) {
    case undefined:
    case 'ok':
    case 'unavailable':
      return undefined;
    case 'invalid':
      return p.pasteInvalid;
    case 'version':
      return p.pasteVersion;
    case 'wrong-session':
      return p.pasteWrongSession;
    case 'outdated-peer':
      return p.pasteOutdated;
    case 'peer-holds-vault':
      return p.pastePeerHoldsVault;
    case 'peer-no-vault':
      return flow === 'readmit' ? m.readmission.pastePeerNoVault : p.pastePeerNoVault;
  }
}

function failure(
  m: Messages,
  stage: Extract<PairingStage, { kind: 'failed' }>,
  flow: PairingFlow,
): string {
  if (flow === 'readmit') {
    // `unsupported-format` names the device to update: the one that refused (D206, D207).
    const r = m.readmission.failed;
    if (stage.reason === 'unsupported-format') {
      return stage.by === 'local' ? r.unsupportedFormat : r.unsupportedFormatRemote;
    }
    return reasonText(r, stage);
  }
  return reasonText(m.pairing.failed, stage);
}

function reasonText(
  f: Omit<Messages['pairing']['failed'], 'unsupportedFormat'> & {
    readonly unsupportedFormat: string;
  },
  stage: Extract<PairingStage, { kind: 'failed' }>,
): string {
  switch (stage.reason) {
    case 'cancelled':
      return stage.by === 'local' ? f.cancelled : f.cancelledRemote;
    case 'sas-mismatch':
      return f.sasMismatch;
    case 'locked':
      return f.locked;
    case 'expired':
      return f.expired;
    case 'retired-peer':
      return f.retiredPeer;
    case 'different-vaults':
      return f.differentVaults;
    case 'unsupported-format':
      return f.unsupportedFormat;
    case 'verification-failed':
      return f.verificationFailed;
    case 'version':
      return f.version;
    case 'protocol-error':
      return f.protocolError;
    case 'closed':
      return f.closed;
  }
}

/**
 * Opens the STUN servers: Devices' page of its own, or a screen within the wizard on the start, where
 * there is no Devices (D209, D316).
 */
export const OpenStun = createContext<(() => void) | undefined>(undefined);

/**
 * "Same network only", and a link to the STUN list used otherwise (D203, D209, D316). A stored list
 * that cannot be read uses no STUN server, so the option is then on and cannot be turned off until
 * the list is fixed or the defaults restored; the controller reads the list again when the pairing
 * starts.
 */
export function SameNetwork({
  checked,
  onChange,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const m = useMessages();
  const openStun = useContext(OpenStun);
  const [settings] = useState(loadStunSettings);
  const forced = settings.kind === 'unreadable';
  const urls = settings.kind === 'custom' ? settings.urls : DEFAULT_STUN_URLS;
  return (
    <div className="flex flex-col gap-1">
      <label className={`${TARGET} flex items-center gap-2 text-copy`}>
        <input
          type="checkbox"
          aria-label={m.pairing.sameNetwork}
          checked={checked || forced}
          disabled={forced}
          onChange={(e) => {
            onChange(e.target.checked);
          }}
          data-testid="pairing-same-network"
        />
        {m.pairing.sameNetwork}
      </label>
      {forced ? (
        <p role="alert" className="text-copy text-danger" data-testid="stun-unreadable">
          {m.stun.unreadable}
        </p>
      ) : (
        <p className="text-sm text-muted" data-testid="same-network-hint">
          {format(m.pairing.sameNetworkHint, { hosts: stunHosts(urls).join(', ') })}
        </p>
      )}
      {(checked && !forced) || !openStun ? null : (
        <Button
          small
          variant="quiet"
          className="inline-flex items-center gap-2 self-start"
          onClick={openStun}
          data-testid="stun-open"
        >
          {m.stun.open}
          <Icon name="chevron-right" />
        </Button>
      )}
    </div>
  );
}

/**
 * "Same network only" in the connection options of a wizard's first step, open at once when the
 * stored STUN list cannot be read, which forces it (D209, D253).
 */
export function NetworkOptions({
  checked,
  onChange,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const [unreadable] = useState(() => loadStunSettings().kind === 'unreadable');
  return (
    <AdvancedOptions open={unreadable}>
      <SameNetwork checked={checked} onChange={onChange} />
    </AdvancedOptions>
  );
}

function stunProblem(m: Messages, list: Extract<StunList, { kind: 'invalid' }>): string {
  const p = m.stun.problems;
  const url = list.url ?? '';
  switch (list.problem) {
    case 'scheme':
      return format(p.scheme, { url });
    case 'query':
      return format(p.query, { url });
    case 'host':
      return format(p.host, { url });
    case 'port':
      return format(p.port, { url });
    case 'too-long':
      return format(p.tooLong, { url });
    case 'empty':
      return p.empty;
    case 'too-many':
      return p.tooMany;
  }
}

/**
 * The STUN servers, one per line, ready to edit, with Save, Restore the defaults and Cancel (D209,
 * D316): a page over Devices, or a screen of the first step on the start (`heading` h2).
 */
export function StunPage({
  heading,
  onDone,
}: {
  readonly heading: 'h1' | 'h2';
  readonly onDone: () => void;
}) {
  const m = useMessages();
  const s = m.stun;
  const [settings] = useState(loadStunSettings);
  const [text, setText] = useState(() =>
    settings.kind === 'unreadable'
      ? ''
      : (settings.kind === 'custom' ? settings.urls : DEFAULT_STUN_URLS).join('\n'),
  );
  const [error, setError] = useState<string>();
  const Heading = heading;
  const save = () => {
    const list = parseStunList(text);
    if (list.kind === 'invalid') {
      setError(stunProblem(m, list));
      return;
    }
    if (!saveStunList(list.urls)) {
      setError(s.notSaved);
      return;
    }
    onDone();
  };
  return (
    <div className="flex w-full flex-col gap-4" data-testid="stun">
      <div className="flex flex-col gap-2">
        <Heading tabIndex={-1} className={heading === 'h1' ? SCREEN_TITLE : 'text-xl font-bold'}>
          {s.title}
        </Heading>
        <p className="text-muted">{s.intro}</p>
      </div>
      {settings.kind === 'unreadable' ? <Alert>{s.unreadable}</Alert> : null}
      <TextArea
        label={s.label}
        value={text}
        error={error}
        mono
        rows={5}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        data-testid="stun-text"
      />
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} data-testid="stun-save">
          {s.save}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            resetStunList();
            onDone();
          }}
          data-testid="stun-reset"
        >
          {s.reset}
        </Button>
        <Button variant="quiet" onClick={onDone} data-testid="stun-cancel">
          {s.cancel}
        </Button>
      </div>
      <p className="text-sm text-muted">{s.footnote}</p>
    </div>
  );
}

/** A code's card in the exchange of codes: its badge, what to do with it, the code (D316). */
const CODE_CARD = 'flex flex-col gap-3 rounded-card border border-line bg-raised p-4';

function CodeHead({
  badge,
  hint,
}: {
  readonly badge?: string | undefined;
  readonly hint?: string | undefined;
}) {
  return (
    <>
      {badge ? (
        <Badge tone="accent" className="self-center">
          {badge}
        </Badge>
      ) : null}
      {hint ? <p className="text-center text-sm text-muted">{hint}</p> : null}
    </>
  );
}

/**
 * A payload for the other device, as a QR code to scan, and as a text to copy, kept under "See the
 * text" (D316), with what whoever sees the code or carries the text learns: a pairing's addresses by
 * default (D117, D208). `channel` null leaves that to the step.
 */
export function PayloadText({
  text,
  label,
  channel,
  badge,
  hint,
}: {
  readonly text: string;
  readonly label: string;
  readonly channel?: string | null;
  readonly badge?: string;
  readonly hint?: string;
}) {
  const m = useMessages();
  const [copied, setCopied] = useState(false);
  const [checked, check] = useCheck();
  return (
    <div className={badge ? CODE_CARD : 'flex flex-col gap-2'}>
      <CodeHead badge={badge} hint={hint} />
      <QrCode text={text} label={m.pairing.qrLabel} />
      <Button
        small
        variant="secondary"
        className="inline-flex items-center gap-2 self-center"
        onClick={() => {
          // Not a secret: no clearing, unlike a copied field (D54).
          void navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              check();
            },
            () => {
              setCopied(false);
            },
          );
        }}
      >
        {checked ? <CopyCheck shown /> : <Icon name="copy" />}
        {copied ? m.pairing.copied : m.pairing.copy}
      </Button>
      <details className="text-copy">
        <summary className="cursor-pointer">{m.pairing.showText}</summary>
        <div className="mt-2">
          <TextArea label={label} value={text} readOnly data-testid="pairing-text" />
        </div>
      </details>
      {channel === null ? null : (
        <p className="text-sm text-muted">{channel ?? m.pairing.channel}</p>
      )}
    </div>
  );
}

/**
 * A text read from the other device's QR code, pasted from the clipboard, or typed (D208, D316):
 * `errorOf` says why it was not taken.
 */
export function PasteText<C extends string>({
  label,
  submit,
  onPaste,
  errorOf,
  badge,
  hint,
}: {
  readonly label: string;
  readonly submit: string;
  /** `via` says whether the camera read the text or it was pasted or typed. */
  readonly onPaste: (text: string, via: 'camera' | 'text') => Promise<C>;
  readonly errorOf: (check: C) => string | undefined;
  readonly badge?: string;
  readonly hint?: string;
}) {
  const m = useMessages();
  const [text, setText] = useState('');
  const [check, setCheck] = useState<C>();
  const [working, setWorking] = useState(false);
  // Absent outside a secure context, whatever the types say.
  const clipboard = navigator.clipboard as Partial<Clipboard> | undefined;
  const readText = clipboard?.readText?.bind(clipboard);
  const take = async (value: string, via: 'camera' | 'text' = 'text'): Promise<boolean> => {
    setWorking(true);
    const outcome = await onPaste(value, via);
    setWorking(false);
    setCheck(outcome);
    return outcome === 'ok';
  };
  return (
    <form
      className={badge ? CODE_CARD : 'flex flex-col gap-2'}
      data-card={badge ? true : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void take(text);
      }}
    >
      <CodeHead badge={badge} hint={hint} />
      <QrScanner
        onRead={(value) => {
          // A text read goes through the same checks as a pasted one.
          setText(value);
          return take(value, 'camera');
        }}
      >
        {readText ? (
          <Button
            small
            variant="quiet"
            disabled={working}
            onClick={() => {
              // Refused or empty: the field stays, to paste into by hand.
              void readText().then(
                (value) => {
                  if (value.trim() === '') return;
                  setText(value);
                  void take(value);
                },
                () => undefined,
              );
            }}
            data-testid="pairing-paste-button"
          >
            {m.pairing.paste}
          </Button>
        ) : null}
      </QrScanner>
      <TextArea
        label={label}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setCheck(undefined);
        }}
        error={check === undefined ? undefined : errorOf(check)}
        data-testid="pairing-paste"
      />
      <WizardActions>
        <Button type="submit" disabled={text.trim() === '' || working}>
          {submit}
        </Button>
      </WizardActions>
    </form>
  );
}

/** Records the other device sent that a re-admission or a sync rejected, with why (D206, D207, D222). */
export function Rejected({
  rejected,
  testId = 'readmission-rejected',
}: {
  readonly rejected: readonly RejectedRecord[];
  readonly testId?: string;
}) {
  const m = useMessages();
  if (rejected.length === 0) return null;
  return (
    <Notice>
      <span data-testid={testId}>{rejectedText(m, rejected)}</span>
    </Notice>
  );
}

/** Each rejected record by its type and ID prefix, or as one that does not decode, with why. */
export function rejectedText(m: Messages, rejected: readonly RejectedRecord[]): string {
  const r = m.readmission;
  const records = rejected
    .map(({ reason, record }) =>
      record
        ? `${recordTypeName(m, record.recordType)} ${recordIdPrefix(record.recordId)} (${r.rejectedReasons[reason]})`
        : `${r.rejectedNoKey} (${r.rejectedReasons[reason]})`,
    )
    .join(', ');
  return format(r.rejected, { n: String(rejected.length), records });
}

/** The steps of each flow, with what to do on the other device (D253), four on both sides (D316). */
function flowSteps(m: Messages, flow: PairingFlow): readonly WizardStep[] {
  const w = m.wizard;
  switch (flow) {
    case 'invite': {
      const p = m.pairing;
      return [
        { name: p.steps.auth, other: p.other.auth, otherTitle: p.otherFirst },
        { name: p.steps.codes, other: p.other.codes, otherTitle: p.otherNext },
        { name: p.steps.sas, other: p.other.sas, otherTitle: p.otherNext },
        { name: p.steps.done },
      ];
    }
    case 'join':
      return joinSteps(m);
    case 'readmit': {
      const r = m.readmission;
      return [
        { name: r.steps.role },
        { name: r.steps.codes, other: w.codes },
        { name: r.steps.sas, other: w.sas },
        { name: r.steps.done, other: r.otherDone },
      ];
    }
  }
}

/** The joining device's steps, the last one "Vault received" once the vault is in (D316). */
export function joinSteps(m: Messages): readonly WizardStep[] {
  const j = m.join;
  return [
    { name: j.steps.prepare, other: j.other.prepare },
    { name: j.steps.codes, other: j.other.codes },
    { name: j.steps.sas, other: m.wizard.sas },
    { name: j.steps.done },
  ];
}

/**
 * The step `stage` belongs to: preparing and connecting wait within the exchange of codes, and the
 * transfer within the number's step (D253, D316). `undefined` for a failure.
 */
function stageStep(stage: PairingStage): number | undefined {
  switch (stage.kind) {
    case 'preparing':
    case 'offer':
    case 'scan':
    case 'answer':
    case 'connecting':
      return 2;
    case 'sas':
    case 'transfer':
      return 3;
    case 'done':
    case 'readmitted':
      return 4;
    case 'failed':
      return undefined;
  }
}

/** A step's heading, under the wizard's title (D316). */
export function StepTitle({ children, ...props }: ComponentProps<'h3'>) {
  return (
    <h3 className="text-xl font-bold" {...props}>
      {children}
    </h3>
  );
}

/** A wait, with its clock. */
export function Waiting({ children, ...props }: ComponentProps<'p'>) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted" {...props}>
      <Icon name="timer" />
      {children}
    </p>
  );
}

/** The other device's code was read: its answer comes next (D316). */
export function CodeRead({ children }: { readonly children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 rounded-control bg-accent-soft px-3 py-2 text-copy font-medium text-accent-text">
      <Icon name="check" />
      {children}
    </p>
  );
}

/** Which device shows its code first in a sync or a re-admission. */
export type Role = 'initiator' | 'responder';

/**
 * Who shows the code first, as two cards to pick from (D316): either works, as long as each device
 * picks the other one.
 */
export function RoleChoice({
  role,
  onChange,
  testIds,
}: {
  readonly role: Role | undefined;
  readonly onChange: (role: Role) => void;
  readonly testIds: { readonly show: string; readonly read: string };
}) {
  const w = useMessages().wizard;
  const name = useId();
  const cards = [
    {
      value: 'initiator',
      icon: 'qr-code',
      title: w.roleShow,
      hint: w.roleShowHint,
      testId: testIds.show,
    },
    {
      value: 'responder',
      icon: 'camera',
      title: w.roleRead,
      hint: w.roleReadHint,
      testId: testIds.read,
    },
  ] as const;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 font-semibold">{w.roleQuestion}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((c) => {
          const checked = role === c.value;
          return (
            <label
              key={c.value}
              className="flex cursor-pointer items-start gap-3 rounded-card border border-line bg-raised p-4 has-checked:border-accent has-checked:bg-accent-soft has-checked:ring-1 has-checked:ring-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
              data-testid={c.testId}
            >
              <input
                type="radio"
                className="sr-only"
                name={name}
                checked={checked}
                onChange={() => {
                  onChange(c.value);
                }}
                aria-label={c.title}
                aria-describedby={`${name}-${c.value}`}
              />
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-control bg-subtle text-fg"
              >
                <Icon name={c.icon} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-semibold">{c.title}</span>
                <span id={`${name}-${c.value}`} className="text-sm text-muted">
                  {c.hint}
                </span>
              </span>
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded-full border ${checked ? 'border-accent bg-accent text-accent-ink' : 'border-control'}`}
              >
                {checked ? <Icon name="check" /> : null}
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-sm text-muted">{w.roleDiffer}</p>
    </fieldset>
  );
}

/** What to do on the other device first, at the top of a first step (D316). */
export function OtherFirst({ children }: { readonly children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-control bg-subtle px-3 py-2 text-copy">
      <span className="flex h-5 items-center">
        <Icon name="devices" className="text-muted" />
      </span>
      <span>{children}</span>
    </p>
  );
}

/**
 * A pairing that stopped, on a screen of its own (D316): its mark, what happened, what to do, Start
 * again, and Open Locking when hiding the app may have ended it on a device that holds a vault.
 */
function Failure({
  stage,
  flow,
  onAgain,
  onLocking,
}: {
  readonly stage: Extract<PairingStage, { kind: 'failed' }>;
  readonly flow: PairingFlow;
  readonly onAgain: () => void;
  readonly onLocking?: (() => void) | undefined;
}) {
  const m = useMessages();
  const e = m.pairing.errors;
  const kind =
    stage.reason === 'sas-mismatch'
      ? 'sas'
      : stage.reason === 'expired' || stage.reason === 'locked'
        ? 'time'
        : 'other';
  const title = { sas: e.sasTitle, time: e.timeTitle, other: e.title }[kind];
  const what = kind === 'sas' ? e.sasWhy : failure(m, stage, flow);
  const todo = { sas: e.sasDo, time: e.timeDo, other: undefined }[kind];
  return (
    <>
      <CardMark
        name={kind === 'time' ? 'timer' : 'triangle-alert'}
        tone={kind === 'time' ? 'warning' : 'danger'}
      />
      <StepTitle>{title}</StepTitle>
      <p
        role="alert"
        className="text-muted"
        data-testid="pairing-failed"
        data-reason={stage.reason}
      >
        {what}
      </p>
      {todo ? <WhatToDo>{todo}</WhatToDo> : null}
      <WizardActions>
        <Button onClick={onAgain} data-testid="pairing-again">
          {m.pairing.again}
        </Button>
        {kind === 'time' && onLocking ? (
          <Button variant="secondary" onClick={onLocking} data-testid="pairing-open-locking">
            {e.openLocking}
          </Button>
        ) : null}
      </WizardActions>
    </>
  );
}

function WhatToDo({ children }: { readonly children: ReactNode }) {
  const m = useMessages();
  return (
    <div className="flex flex-col gap-1 rounded-card border border-line bg-raised p-4 text-copy">
      <p className="font-semibold">{m.wizard.whatToDo}</p>
      <p>{children}</p>
    </div>
  );
}

/** Every stage after the start, on either device, as a step of the wizard (D253). */
function Stage({
  controller,
  session,
  stage,
  flow,
  title,
  leaving,
  onAgain,
  onEnd,
  onReadmit,
  onLocking,
}: {
  readonly controller: VaultController;
  /** The vault this device holds, when it holds one unlocked. */
  readonly session?: VaultSession;
  readonly stage: PairingStage;
  readonly flow: PairingFlow;
  readonly title?: string;
  /** What hiding the app does to the pairing (D93, D105). */
  readonly leaving: string;
  readonly onAgain: () => void;
  /** Cancel after a failure, back where the flow started (D254). */
  readonly onEnd?: () => void;
  /** The other device holds a vault: re-admit it instead (D316). */
  readonly onReadmit?: (() => void) | undefined;
  /** Settings › Locking, after a pairing that hiding the app may have ended. */
  readonly onLocking?: (() => void) | undefined;
}) {
  const m = useMessages();
  const step = useStep(stageStep(stage));
  // The answer came from a device that holds a vault: a screen of its own, not a paste error.
  const [holdsVault, setHoldsVault] = useState(false);
  const failed = stage.kind === 'failed' && flow !== 'readmit';
  if (holdsVault && stage.kind === 'offer') {
    const e = m.pairing.errors;
    return (
      <Wizard
        steps={flowSteps(m, flow)}
        step={step}
        title={title}
        progress={false}
        onCancel={() => {
          controller.cancelPairing();
        }}
        cancelLabel={m.pairing.close}
        cancelTestId="pairing-cancel"
      >
        <CardMark name="devices" tone="accent" />
        <StepTitle data-testid="pairing-holds-vault">{e.vaultTitle}</StepTitle>
        <p className="text-muted">{e.vaultWhy}</p>
        <WhatToDo>{e.vaultDo}</WhatToDo>
        {onReadmit ? (
          <WizardActions>
            <Button
              onClick={() => {
                controller.cancelPairing();
                onReadmit();
              }}
              data-testid="pairing-go-readmit"
            >
              {e.goReadmit}
            </Button>
          </WizardActions>
        ) : null}
      </Wizard>
    );
  }
  // Nothing to cancel once the vault is on its way or done; a failure leaves its screen by Close.
  const final = stage.kind === 'transfer' || stage.kind === 'done' || stage.kind === 'readmitted';
  return (
    <Wizard
      steps={flowSteps(m, flow)}
      step={step}
      title={title}
      progress={!failed}
      onCancel={
        final
          ? undefined
          : () => {
              controller.cancelPairing();
              if (stage.kind === 'failed') onEnd?.();
            }
      }
      cancelLabel={failed ? m.pairing.close : undefined}
      cancelTestId="pairing-cancel"
    >
      {stage.kind === 'failed' && flow !== 'readmit' ? (
        <Failure stage={stage} flow={flow} onAgain={onAgain} onLocking={onLocking} />
      ) : (
        <StageBody
          controller={controller}
          session={session}
          stage={stage}
          flow={flow}
          leaving={leaving}
          onAgain={onAgain}
          onHoldsVault={() => {
            setHoldsVault(true);
          }}
        />
      )}
    </Wizard>
  );
}

/** A pairing's two devices on its last step: this one, and the new one with Rename (D316). */
function PairedDevices({
  controller,
  session,
  deviceId,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly deviceId: Uint8Array;
}) {
  const m = useMessages();
  const [renaming, setRenaming] = useState(false);
  const { listed } = devicesOf(session);
  const added = hex(deviceId);
  const shown = listed.filter((d) => d.own || hex(d.deviceId) === added);
  return (
    <ul className="divide-y divide-line rounded-card border border-line bg-raised px-4">
      {shown.map((d) => (
        <li
          key={hex(d.deviceId)}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"
          data-testid="paired-device"
        >
          <Icon name="devices" className="text-muted" />
          <span className="min-w-0 flex-1 font-semibold break-words">{d.device.displayName}</span>
          {d.own ? (
            <Badge tone="accent">{m.settings.devicesThis}</Badge>
          ) : renaming ? null : (
            <Button
              small
              variant="quiet"
              onClick={() => {
                setRenaming(true);
              }}
              data-testid="paired-rename"
            >
              {m.settings.devicesRename}
            </Button>
          )}
          {!d.own && renaming ? (
            <DeviceNameForm
              controller={controller}
              deviceId={d.deviceId}
              initial={d.device.displayName}
              onDone={() => {
                setRenaming(false);
              }}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function StageBody({
  controller,
  session,
  stage,
  flow,
  leaving,
  onAgain,
  onHoldsVault,
}: {
  readonly controller: VaultController;
  readonly session?: VaultSession | undefined;
  readonly stage: PairingStage;
  readonly flow: PairingFlow;
  readonly leaving: string;
  readonly onAgain: () => void;
  readonly onHoldsVault: () => void;
}) {
  const { messages: m, language } = useLanguage();
  const p = m.pairing;
  const r = m.readmission;
  const readmit = flow === 'readmit';
  // The extension joining by a pasted invite pairs on the same computer, with the app (D203, D316).
  const [pasted, setPasted] = useState(false);
  const sameComputer = pasted && platform.kind === 'extension';
  switch (stage.kind) {
    case 'preparing':
      return <p role="status">{p.preparing}</p>;
    case 'offer':
      if (readmit) {
        return (
          <>
            <div className="grid gap-4 @lg:grid-cols-2 @lg:items-start">
              <PayloadText
                text={stage.text}
                label={p.offerLabel}
                badge={m.wizard.yourCode}
                hint={r.offerIntro}
              />
              <PasteText
                label={r.answerPaste}
                submit={p.connect}
                badge={r.answerPaste}
                hint={r.answerHint}
                onPaste={(text) => Promise.resolve(controller.pairingAnswer(text))}
                errorOf={(check) => payloadError(m, check, flow)}
              />
            </div>
            <Waiting>{r.waitingAnswer}</Waiting>
            <Notice>{leaving}</Notice>
          </>
        );
      }
      return (
        <>
          <StepTitle>{p.codesTitle}</StepTitle>
          <div className="grid gap-4 @lg:grid-cols-2 @lg:items-start">
            <PayloadText
              text={stage.text}
              label={p.offerLabel}
              channel={null}
              badge={p.inviteBadge}
              hint={p.inviteHint}
            />
            <PasteText
              label={p.answerPaste}
              submit={p.connect}
              badge={p.answerBadge}
              hint={p.answerHint}
              onPaste={(text) => {
                const check = controller.pairingAnswer(text);
                if (check === 'peer-holds-vault') onHoldsVault();
                return Promise.resolve(check);
              }}
              errorOf={(check) => payloadError(m, check, flow)}
            />
          </div>
          <Waiting>{p.waitingAnswer}</Waiting>
          <p className="text-sm text-muted">{p.inviteChannel}</p>
          <Notice>{leaving}</Notice>
        </>
      );
    case 'scan':
      if (readmit) {
        return (
          <>
            <PasteText
              label={r.offerPaste}
              submit={m.join.next}
              badge={r.theirCode}
              hint={r.scanIntro}
              onPaste={(text) => controller.joinOffer(text)}
              errorOf={(check) => payloadError(m, check, flow)}
            />
            <Notice>{leaving}</Notice>
          </>
        );
      }
      return (
        <>
          <StepTitle>{p.codesTitle}</StepTitle>
          <PasteText
            label={m.join.offerPaste}
            submit={m.join.next}
            badge={p.inviteBadge}
            hint={m.join.scanIntro}
            onPaste={(text, via) => {
              setPasted(via === 'text');
              return controller.joinOffer(text);
            }}
            errorOf={(check) => payloadError(m, check, flow)}
          />
          <Notice>{leaving}</Notice>
        </>
      );
    case 'answer':
      if (readmit) {
        return (
          <>
            <CodeRead>{r.codeRead}</CodeRead>
            <PayloadText
              text={stage.text}
              label={m.join.answerLabel}
              badge={m.wizard.yourAnswer}
              hint={r.answerIntro}
            />
            <Notice>{leaving}</Notice>
            <Waiting>{m.join.waitingConnection}</Waiting>
          </>
        );
      }
      return (
        <>
          <StepTitle>{p.codesTitle}</StepTitle>
          <CodeRead>{sameComputer ? m.join.invitePasted : m.join.inviteRead}</CodeRead>
          <PayloadText
            text={stage.text}
            label={m.join.answerLabel}
            badge={p.answerBadge}
            hint={sameComputer ? m.join.answerPasteIntro : m.join.answerIntro}
          />
          <Notice>{leaving}</Notice>
          <Waiting>{sameComputer ? m.join.waitingApp : m.join.waitingConnection}</Waiting>
        </>
      );
    case 'connecting':
      return <Waiting>{p.connecting}</Waiting>;
    case 'sas':
      return (
        <>
          <StepTitle>{p.sasTitle}</StepTitle>
          <p className="text-sm text-muted">{p.sasQuestion}</p>
          <p
            className="rounded-card border border-line bg-raised py-6 text-center font-mono text-5xl font-bold tracking-widest"
            data-testid="pairing-sas"
            aria-label={stage.sas.split('').join(' ')}
          >
            {grouped(stage.sas)}
          </p>
          {stage.confirmed ? (
            <p role="status">{p.waiting}</p>
          ) : (
            <>
              <p className="text-sm text-muted">{p.sasNote}</p>
              <WizardActions>
                <Button
                  className="inline-flex items-center justify-center gap-2"
                  onClick={() => {
                    controller.confirmSas();
                  }}
                  data-testid="pairing-match"
                >
                  <Icon name="check" />
                  {p.match}
                </Button>
                <Button
                  variant="secondary"
                  className="text-danger-text"
                  onClick={() => {
                    controller.rejectSas();
                  }}
                  data-testid="pairing-differ"
                >
                  {p.differ}
                </Button>
              </WizardActions>
            </>
          )}
        </>
      );
    case 'transfer':
      return (
        <Waiting>{readmit ? r.merging : flow === 'invite' ? p.sending : m.join.receiving}</Waiting>
      );
    case 'done':
      return (
        <>
          <CardMark name="check" tone="accent" />
          <StepTitle data-testid="pairing-done">{format(p.done, { name: stage.name })}</StepTitle>
          {session ? (
            <>
              <p className="text-sm text-muted">
                {format(p.doneIntro, { n: String(devicesOf(session).listed.length) })}
              </p>
              <PairedDevices controller={controller} session={session} deviceId={stage.deviceId} />
            </>
          ) : null}
          {stage.readmit ? <Notice>{format(p.readmit, { name: stage.name })}</Notice> : null}
          <WizardActions>
            <Button
              onClick={() => {
                controller.cancelPairing();
              }}
              data-testid="pairing-finish"
            >
              {p.finish}
            </Button>
          </WizardActions>
        </>
      );
    case 'readmitted':
      return (
        <>
          <CardMark name="check" tone="accent" />
          <StepTitle data-testid="readmission-done">
            {format(r.done, { name: stage.name })}
          </StepTitle>
          <p className="text-sm text-muted">{r.doneIntro}</p>
          {stage.peerCommitted ? null : (
            <Notice>
              <span data-testid="readmission-not-committed">{r.notCommitted}</span>
            </Notice>
          )}
          <MergeNotices
            result={stage.result}
            recovery={session?.recovery}
            date={(at) => new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(at)}
          />
          <Rejected rejected={stage.result.rejected} />
          <WizardActions>
            <Button
              onClick={() => {
                controller.cancelPairing();
              }}
              data-testid="readmission-close"
            >
              {p.close}
            </Button>
          </WizardActions>
        </>
      );
    case 'failed':
      // A re-admission's failure; a pairing's has a screen of its own.
      return (
        <>
          <Alert data-testid="pairing-failed" data-reason={stage.reason}>
            {failure(m, stage, flow)}
          </Alert>
          <WizardActions>
            <Button onClick={onAgain} data-testid="pairing-again">
              {p.again}
            </Button>
          </WizardActions>
        </>
      );
  }
}

function startError(
  m: Messages,
  outcome: PairingStart | undefined,
  keystore: boolean,
): string | undefined {
  const p = m.pairing;
  if (keystore && outcome) {
    const text = keystoreError(m, outcome);
    if (text) return text;
  }
  switch (outcome) {
    case undefined:
    case 'ok':
    case 'locked':
      return undefined;
    case 'wrong-password':
      return p.wrong;
    case 'cancelled':
      return p.passkeyCancelled;
    case 'rejected':
    case 'no-user-verification':
    case 'unavailable':
      return p.passkeyFailed;
    case 'invalidated':
      return m.keystore.removedInvalidated;
    case 'no-webrtc':
      return p.unavailable;
    case 'read-only':
      return p.readOnly;
    case 'retired':
      return p.retired;
    case 'corrupt-record':
      return p.corrupt;
  }
}

/** The warning about hiding the app while a pairing or re-admission runs (D93, D105). */
function leavingText(m: Messages, session: VaultSession): string {
  const hidden = session.preferences.hiddenLockSeconds;
  return hidden === 0
    ? m.pairing.leavingImmediate
    : format(m.pairing.leaving, { seconds: String(hidden) });
}

/** Why this vault offers no pairing now (D45, D102, D202), or `undefined`. */
function blocked(m: Messages, session: VaultSession): string | undefined {
  if (session.retired) return m.pairing.retired;
  if (!session.writable) return m.pairing.readOnly;
  if (session.corrupt().length > 0) return m.pairing.corrupt;
  return undefined;
}

/** Devices offers pairing and re-admission as two cards (D254, D316). */
// On a phone, a card holding a wizard is the wizard's screen: no frame, its action bar on the ground.
const CARD =
  'flex flex-col gap-3 rounded-card border border-line bg-raised p-4 max-sm:has-[[data-wizard]]:border-0 max-sm:has-[[data-wizard]]:bg-transparent max-sm:has-[[data-wizard]]:p-0';

/** A, in Settings › Devices: the password again, then the pairing (D202). */
export function InviteDevice({
  controller,
  session,
  open: startOpen = false,
  idle: idleView,
  onReadmit,
  onLocking,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  /** From "Vault ready": the password step is shown at once (D234). */
  readonly open?: boolean;
  /** Draws the card while nothing started, with `start` on its button (D316). */
  readonly idle?: (start: () => void) => ReactNode;
  /** The other device holds a vault: open the re-admission instead (D316). */
  readonly onReadmit?: () => void;
  /** Settings › Locking, from a pairing that hiding the app may have ended. */
  readonly onLocking?: () => void;
}) {
  const m = useMessages();
  const p = m.pairing;
  const stage = usePairing(controller, 'invite');
  const [open, setOpen] = useState(startOpen);
  // Once started, the pairing's end returns to the card; Start again opens the first step (D254).
  if (stage && open) setOpen(false);
  const [password, setPassword] = useState('');
  const [sameNetwork, setSameNetwork] = useState(false);
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<PairingStart>();
  const [passkeys, setPasskeys] = useState(false);
  useEffect(() => {
    let live = true;
    void controller.passkeysSupported().then((s) => {
      if (live) setPasskeys(s);
    });
    return () => {
      live = false;
    };
  }, [controller]);
  // Leaving Settings ends a pairing in progress, as for a re-founding.
  useEffect(
    () => () => {
      controller.cancelPairing();
    },
    [controller],
  );
  const leaving = leavingText(m, session);
  const start = (auth: ExportAuth) => {
    setWorking(true);
    setOutcome(undefined);
    // Called in the click itself: a passkey assertion needs the user activation.
    void controller
      .startPairing(auth, {
        sameNetwork,
        defaultName: deviceName(navigator.userAgent, platform.kind),
      })
      .then((result) => {
        setPassword('');
        setWorking(false);
        setOutcome(result);
      });
  };
  const reason = blocked(m, session);
  // Not started, the card is one row: its title and intro beside Start (D315).
  const idle = !stage && !reason && !open;
  if (idle && idleView) {
    return idleView(() => {
      setOpen(true);
    });
  }
  return (
    <div
      className={
        idle
          ? 'flex flex-wrap items-center gap-3 rounded-card border border-line bg-raised p-4'
          : `${CARD} col-span-full`
      }
      data-testid="invite"
    >
      <div className={idle ? 'flex min-w-0 flex-1 basis-56 flex-col gap-1' : 'contents'}>
        <h3 className="flex items-center gap-2 text-heading">
          <Icon name="plus" />
          {p.title}
        </h3>
        {idle ? <p className="text-copy">{p.intro}</p> : null}
      </div>
      {stage ? (
        <Stage
          controller={controller}
          session={session}
          stage={stage}
          flow="invite"
          title={p.title}
          leaving={leaving}
          onAgain={() => {
            controller.cancelPairing();
            setOpen(true);
          }}
          onReadmit={onReadmit}
          onLocking={onLocking}
        />
      ) : reason ? (
        <Notice>{reason}</Notice>
      ) : idle ? (
        <Button
          onClick={() => {
            setOpen(true);
          }}
          data-testid="invite-start"
        >
          {p.start}
        </Button>
      ) : (
        <Wizard
          steps={flowSteps(m, 'invite')}
          step={1}
          title={p.title}
          onCancel={
            working
              ? undefined
              : () => {
                  setOpen(false);
                  setPassword('');
                  setOutcome(undefined);
                }
          }
        >
          <StepTitle>{p.prepareTitle}</StepTitle>
          <p className="text-muted">{p.auth}</p>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              start({ kind: 'password', password });
            }}
          >
            <Field
              label={p.password}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setOutcome(undefined);
              }}
              error={startError(m, outcome, controller.keystoreSupported)}
              autoFocus
              data-testid="invite-password"
            />
            <NetworkOptions checked={sameNetwork} onChange={setSameNetwork} />
            <WizardActions>
              <Button type="submit" disabled={password === '' || working}>
                {working ? p.preparing : p.begin}
              </Button>
              {passkeys && controller.hasPasskey ? (
                <Button
                  variant="quiet"
                  className="inline-flex items-center justify-center gap-2"
                  disabled={working}
                  onClick={() => {
                    start({ kind: 'passkey' });
                  }}
                >
                  <Icon name="fingerprint" />
                  {p.passkey}
                </Button>
              ) : null}
              {controller.hasKeystore ? (
                <Button
                  variant="quiet"
                  className="inline-flex items-center justify-center gap-2"
                  disabled={working}
                  onClick={() => {
                    start({ kind: 'keystore' });
                  }}
                >
                  <Icon name="fingerprint" />
                  {m.keystore.reauth}
                </Button>
              ) : null}
            </WizardActions>
          </form>
        </Wizard>
      )}
    </div>
  );
}

/**
 * B, from the pair start: its local password first, then the pairing (§13.3, D33). `working` while
 * the controller is joining. With `replace`, from the unlock screen: the pairing replaces the locked
 * vault, once the user confirms it at the password step (D150, D204).
 */
export function JoinVault({
  controller,
  working,
  replace = false,
  onCancel,
}: {
  readonly controller: VaultController;
  readonly working: boolean;
  readonly replace?: boolean;
  readonly onCancel: () => void;
}) {
  const m = useMessages();
  const j = m.join;
  const stage = usePairing(controller, 'join');
  const [password, setPassword] = useState<string | null>(null);
  const [sameNetwork, setSameNetwork] = useState(false);
  const [understood, setUnderstood] = useState(false);
  // The STUN servers, a screen of the first step: the start has no Devices (D316). The form stays
  // mounted under it, so the password typed is kept; its options read the list again after.
  const [stun, setStun] = useState(false);
  const [stunRead, setStunRead] = useState(0);
  const openStun = useCallback(() => {
    setStun(true);
  }, []);
  const ready = password !== null && password !== '' && (!replace || understood);
  // A disabled button says why only when the confirmation is all that is missing (D298).
  const checkFirst = replace && !understood && password !== null && password !== '';
  const checkFirstId = useId();
  const onChange = useCallback((value: string | null) => {
    setPassword(value);
  }, []);
  // B holds no vault, so no preference of its own: the default delay applies (D203).
  const leaving = format(m.pairing.leaving, {
    seconds: String(DEFAULT_PREFERENCES.hiddenLockSeconds),
  });
  if (stage) {
    return (
      <Stage
        controller={controller}
        stage={stage}
        flow="join"
        leaving={leaving}
        onAgain={() => {
          // A new session takes a new identity and a new local password (§11).
          controller.cancelPairing();
        }}
        onEnd={onCancel}
      />
    );
  }
  const steps = flowSteps(m, 'join');
  if (working) {
    return (
      <Wizard steps={steps} step={1}>
        <p role="status">{m.pairing.preparing}</p>
      </Wizard>
    );
  }
  return (
    <Wizard steps={steps} step={1} onCancel={stun ? undefined : onCancel}>
      {stun ? (
        <StunPage
          heading="h2"
          onDone={() => {
            setStun(false);
            setStunRead((n) => n + 1);
          }}
        />
      ) : null}
      <p className={`text-muted ${stun ? 'hidden' : ''}`}>{j.intro}</p>
      <form
        className={`flex flex-col gap-4 ${stun ? 'hidden' : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          // Another app window holding the installation guard shows on the start screen (D97).
          if (password && ready)
            void controller.beginJoin(password, {
              sameNetwork,
              name: deviceName(navigator.userAgent, platform.kind),
              replace,
            });
        }}
      >
        <NewPassword
          label={m.create.password}
          confirmLabel={m.create.confirm}
          onChange={onChange}
          autoFocus={!replace}
        />
        <OpenStun.Provider value={openStun}>
          <NetworkOptions key={stunRead} checked={sameNetwork} onChange={setSameNetwork} />
        </OpenStun.Provider>
        {replace ? (
          <label className={`${TARGET} flex items-center gap-2 text-copy`}>
            <input
              type="checkbox"
              aria-label={m.replace.understand}
              checked={understood}
              onChange={(e) => {
                setUnderstood(e.target.checked);
              }}
              data-testid="replace-understood"
            />
            {m.replace.understand}
          </label>
        ) : null}
        {checkFirst ? (
          <p id={checkFirstId} className="text-sm text-muted" data-testid="replace-check-first">
            {m.replace.checkFirst}
          </p>
        ) : null}
        <WizardActions>
          <Button
            type="submit"
            disabled={!ready}
            aria-describedby={checkFirst ? checkFirstId : undefined}
          >
            {j.submit}
          </Button>
        </WizardActions>
      </form>
    </Wizard>
  );
}

function readmissionStartError(
  m: Messages,
  outcome: ReadmissionStart | undefined,
): string | undefined {
  const r = m.readmission;
  switch (outcome) {
    case undefined:
    case 'ok':
    case 'locked':
      return undefined;
    case 'no-webrtc':
      return m.pairing.unavailable;
    case 'read-only':
      return r.readOnly;
    case 'retired':
      return r.retired;
    case 'corrupt-record':
      return r.corrupt;
  }
}

/** Why this vault offers no re-admission now (D45, D102, D207), or `undefined`. */
function readmissionBlocked(m: Messages, session: VaultSession): string | undefined {
  if (session.retired) return m.readmission.retired;
  if (!session.writable) return m.readmission.readOnly;
  if (session.corrupt().length > 0) return m.readmission.corrupt;
  return undefined;
}

/**
 * Re-admission, in Settings › Devices (§9, D206, D207): no password; the user chooses on each device
 * whether it shows its text first or pastes the other's.
 */
export function ReadmitDevice({
  controller,
  session,
  open: startOpen = false,
  idle: idleView,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  /** From "Vault ready": the choice of who shows first is shown at once (D234). */
  readonly open?: boolean;
  /** Draws the card while nothing started, with `start` on its button (D316). */
  readonly idle?: (start: () => void) => ReactNode;
}) {
  const m = useMessages();
  const r = m.readmission;
  const stage = usePairing(controller, 'readmit');
  const [open, setOpen] = useState(startOpen);
  // Once started, the re-admission's end returns to the card; Start again opens the first step.
  if (stage && open) setOpen(false);
  const [sameNetwork, setSameNetwork] = useState(false);
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<ReadmissionStart>();
  const [role, setRole] = useState<Role>();
  // Leaving Settings ends a re-admission in progress, as a pairing.
  useEffect(
    () => () => {
      if (controller.pairingFlow === 'readmit') controller.cancelPairing();
    },
    [controller],
  );
  const start = (chosen: Role) => {
    setWorking(true);
    setOutcome(undefined);
    void controller
      .startReadmission(chosen, {
        sameNetwork,
        defaultName: deviceName(navigator.userAgent, platform.kind),
      })
      .then((result) => {
        setWorking(false);
        setOutcome(result);
      });
  };
  const reason = readmissionBlocked(m, session);
  const error = readmissionStartError(m, outcome);
  if (!stage && !reason && !open && idleView) {
    return idleView(() => {
      setOpen(true);
    });
  }
  return (
    <div className={CARD} data-testid="readmit-device">
      <h3 className="flex items-center gap-2 text-heading">
        <Icon name="devices" />
        {r.title}
      </h3>
      {stage ? (
        <Stage
          controller={controller}
          session={session}
          stage={stage}
          flow="readmit"
          title={r.title}
          leaving={leavingText(m, session)}
          onAgain={() => {
            controller.cancelPairing();
            setOpen(true);
          }}
        />
      ) : reason ? (
        <Notice>{reason}</Notice>
      ) : !open ? (
        <>
          <p className="text-copy">{r.intro}</p>
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => {
              setOpen(true);
            }}
            data-testid="readmission-start"
          >
            {r.start}
          </Button>
        </>
      ) : (
        <Wizard
          steps={flowSteps(m, 'readmit')}
          step={1}
          title={r.title}
          onCancel={
            working
              ? undefined
              : () => {
                  setOpen(false);
                  setOutcome(undefined);
                }
          }
        >
          <OtherFirst>{r.how}</OtherFirst>
          <RoleChoice
            role={role}
            onChange={setRole}
            testIds={{ show: 'readmission-first', read: 'readmission-paste' }}
          />
          <NetworkOptions checked={sameNetwork} onChange={setSameNetwork} />
          {error ? (
            <p role="alert" className="text-copy text-danger">
              {error}
            </p>
          ) : null}
          <WizardActions>
            <Button
              disabled={working || role === undefined}
              onClick={() => {
                if (role) start(role);
              }}
              data-testid="readmission-continue"
            >
              {m.wizard.continue}
            </Button>
          </WizardActions>
        </Wizard>
      )}
    </div>
  );
}
