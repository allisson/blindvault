import { type VaultSession } from '@blindvault/vault';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { type RelayProbeResult, type VaultController } from '../app/controller';
import {
  type RelayLine,
  type RelayList,
  parseRelayLists,
  relayLines,
  relayLists,
} from '../app/relay-settings';
import { useLanguage, useMessages } from '../i18n/context';
import { type Messages, format } from '../i18n/messages';
import { Button, SCREEN_TITLE, TARGET, TextArea } from './components';
import { MergeNotices } from './MergeBackup';
import { Rejected } from './Pairing';

// Automatic sync's screens (D349, D355): the relay page over Devices, with the switch and one list
// per kind, saved together in the encrypted part of Local Config; and the result of every automatic
// session since the unlock, added up.

function relayProblem(m: Messages, list: Extract<RelayList, { kind: 'invalid' }>): string {
  const p = m.relay.problems;
  const url = list.url ?? '';
  switch (list.problem) {
    case 'too-long':
      return format(p.tooLong, { url });
    case 'fragment':
      return format(p.fragment, { url });
    case 'not-url':
      return format(p.notUrl, { url });
    case 'scheme':
      return format(p.scheme, { url });
    case 'credentials':
      return format(p.credentials, { url });
    case 'form':
      return format(p.form, { url });
    case 'duplicate':
      return format(p.duplicate, { url });
    case 'empty':
      return p.empty;
    case 'too-many':
      return p.tooMany;
  }
}

/** A line's test: running, refused before it ran, or its result (D360). */
type LineTest =
  | { readonly kind: 'testing' }
  | { readonly kind: 'invalid'; readonly text: string }
  | RelayProbeResult;

const lineKey = (line: RelayLine) => `${line.kind} ${line.url}`;

function lineTestText(m: Messages, test: LineTest): string {
  const t = m.relay.results;
  switch (test.kind) {
    case 'testing':
      return t.testing;
    case 'invalid':
      return test.text;
    case 'works':
      return t.works;
    case 'unreachable':
      return t.unreachable;
    case 'no-subscription':
      return t.noSubscription;
    case 'refused':
      return test.reason === '' ? t.refusedSilent : format(t.refused, { reason: test.reason });
    case 'no-echo':
      return t.noEcho;
  }
}

/**
 * The relays, Nostr and MQTT one per line, and the switch, off by default and unavailable while
 * both lists are empty; Save keeps them on this device only (§4.6, D349, D355).
 */
export function RelayPage({
  controller,
  onDone,
}: {
  readonly controller: VaultController;
  readonly onDone: () => void;
}) {
  const m = useMessages();
  const r = m.relay;
  const [saved] = useState(() => controller.relay);
  const [lists, setLists] = useState(() => relayLists(saved));
  const [on, setOn] = useState(saved?.on ?? false);
  const [error, setError] = useState<{
    readonly field: 'nostr' | 'mqtt' | 'switch';
    readonly text: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [tests, setTests] = useState<ReadonlyMap<string, LineTest>>(new Map());
  const empty = lists.nostr.trim() === '' && lists.mqtt.trim() === '';
  const lines = relayLines(lists);
  // A line changed is another key: its result no longer shows (D360).
  const shown = lines.flatMap((line) => {
    const test = tests.get(lineKey(line));
    return test ? [{ line, test }] : [];
  });
  const testing = shown.some(({ test }) => test.kind === 'testing');
  const test = () => {
    const started = new Map<string, LineTest>();
    for (const line of lines) {
      started.set(
        lineKey(line),
        line.problem
          ? {
              kind: 'invalid',
              text: relayProblem(m, { kind: 'invalid', problem: line.problem, url: line.typed }),
            }
          : { kind: 'testing' },
      );
    }
    setTests(started);
    for (const line of lines) {
      if (line.problem) continue;
      const done = (result: RelayProbeResult) => {
        setTests((now) => new Map(now).set(lineKey(line), result));
      };
      controller.probeRelay({ kind: line.kind, url: line.url }).then(done, () => {
        done({ kind: 'unreachable' });
      });
    }
  };
  const edit = (kind: 'nostr' | 'mqtt', text: string) => {
    setLists({ ...lists, [kind]: text });
    setError(undefined);
  };
  const save = () => {
    const list = parseRelayLists(lists, on && !empty);
    if (list.kind === 'invalid') {
      const field =
        list.url === undefined
          ? 'switch'
          : lists.nostr.split(/\r?\n/).some((line) => line.trim() === list.url)
            ? 'nostr'
            : 'mqtt';
      setError({ field, text: relayProblem(m, list) });
      return;
    }
    setBusy(true);
    controller.setRelay(list.relay).then(onDone, () => {
      setBusy(false);
      setError({ field: 'switch', text: r.notSaved });
    });
  };
  return (
    <div className="flex w-full flex-col gap-4" data-testid="relay">
      <div className="flex flex-col gap-2">
        <h1 tabIndex={-1} className={SCREEN_TITLE}>
          {r.title}
        </h1>
        <p className="text-muted">{r.intro}</p>
      </div>
      <div className="flex flex-col gap-1">
        <label
          className={`${TARGET} flex items-center justify-between gap-4 rounded-card border border-line bg-raised px-4 font-semibold`}
        >
          {r.switch}
          <input
            type="checkbox"
            role="switch"
            aria-label={r.switch}
            checked={on && !empty}
            disabled={empty || busy}
            onChange={(e) => {
              setOn(e.target.checked);
              setError(undefined);
            }}
            data-testid="relay-switch"
          />
        </label>
        {error?.field === 'switch' ? (
          <p role="alert" className="text-copy text-danger" data-testid="relay-error">
            {error.text}
          </p>
        ) : null}
      </div>
      <TextArea
        label={r.nostr}
        value={lists.nostr}
        error={error?.field === 'nostr' ? error.text : undefined}
        mono
        rows={3}
        onChange={(e) => {
          edit('nostr', e.target.value);
        }}
        data-testid="relay-nostr"
      />
      <TextArea
        label={r.mqtt}
        value={lists.mqtt}
        error={error?.field === 'mqtt' ? error.text : undefined}
        mono
        rows={3}
        onChange={(e) => {
          edit('mqtt', e.target.value);
        }}
        data-testid="relay-mqtt"
      />
      <div className="flex flex-col gap-2">
        <div>
          <Button
            variant="secondary"
            onClick={test}
            disabled={empty || testing}
            data-testid="relay-test"
          >
            {testing ? r.testing : r.test}
          </Button>
        </div>
        {shown.length > 0 ? (
          <ul
            className="flex flex-col gap-1 text-copy"
            aria-live="polite"
            data-testid="relay-results"
          >
            {shown.map(({ line, test: result }) => (
              <li key={lineKey(line)} data-testid="relay-result" data-result={result.kind}>
                <span className="break-all font-mono">{line.typed}</span>
                {' — '}
                <span className={result.kind === 'works' ? undefined : 'text-danger'}>
                  {lineTestText(m, result)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-sm text-muted">{r.testNote}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy} data-testid="relay-save">
          {r.save}
        </Button>
        <Button variant="quiet" onClick={onDone} data-testid="relay-cancel">
          {r.cancel}
        </Button>
      </div>
      <p className="text-sm text-muted">{r.footnote}</p>
    </div>
  );
}

/**
 * What every automatic session merged since the unlock, added up, with its notices and rejected
 * records; shown, its notices are no longer new (D225, D349).
 */
export function MeshResult({
  controller,
  session,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
}) {
  const { messages: m, language } = useLanguage();
  const total = useSyncExternalStore(controller.subscribe, () => controller.meshTotal);
  useEffect(() => {
    if (total?.unseen) controller.seenMesh();
  }, [controller, total]);
  if (!total) return null;
  return (
    <section
      className="flex flex-col gap-3 rounded-card border border-line bg-raised p-5"
      data-testid="mesh-result"
    >
      <h2 className="text-heading">{m.settings.devicesAutoResult}</h2>
      <MergeNotices
        result={total.result}
        recovery={session.recovery}
        date={(at) => new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(at)}
      />
      <Rejected rejected={total.result.rejected} testId="mesh-rejected" />
    </section>
  );
}
