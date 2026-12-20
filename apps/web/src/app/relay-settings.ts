// The relay page's lists (sync-protocol.md §4.6, D349, D355): one URL per line per kind, blank
// lines skipped and duplicates dropped, each URL as the URL parser writes it, so `wss://host` is
// saved as `wss://host/`. The vault checks the result again when it saves.

import {
  MAX_RELAYS,
  type RelayEntry,
  type RelayKind,
  type RelaySettings,
  type RelayUrlProblem,
  relayUrlProblem,
} from '@blindvault/vault';

export type RelayList =
  | { readonly kind: 'ok'; readonly relay: RelaySettings }
  | {
      readonly kind: 'invalid';
      readonly problem: RelayUrlProblem | 'duplicate' | 'empty' | 'too-many';
      readonly url?: string;
    };

/** A typed URL as the parser serializes it, when it parses with no fragment; else as typed. */
function normalized(text: string): string {
  if (text.includes('#')) return text;
  try {
    return new URL(text).href;
  } catch {
    return text;
  }
}

/** Both lists as typed, and the switch: one setting, or the first problem found. */
export function parseRelayLists(
  lists: Readonly<Record<RelayKind, string>>,
  on: boolean,
): RelayList {
  const relays: RelayEntry[] = [];
  for (const kind of ['nostr', 'mqtt'] as const) {
    for (const line of lists[kind].split(/\r?\n/)) {
      const typed = line.trim();
      if (typed === '') continue;
      const url = normalized(typed);
      const problem = relayUrlProblem(url);
      if (problem) return { kind: 'invalid', problem, url: typed };
      const held = relays.find((r) => r.url === url);
      if (held?.kind === kind) continue;
      // One relay is one kind: the vault refuses a URL twice (§4.6).
      if (held) return { kind: 'invalid', problem: 'duplicate', url: typed };
      relays.push({ kind, url });
    }
  }
  if (relays.length > MAX_RELAYS) return { kind: 'invalid', problem: 'too-many' };
  if (on && relays.length === 0) return { kind: 'invalid', problem: 'empty' };
  return { kind: 'ok', relay: { on, relays } };
}

/** The lists to edit, from the setting saved. */
export function relayLists(relay: RelaySettings | undefined): Record<RelayKind, string> {
  const of = (kind: RelayKind) =>
    (relay?.relays ?? [])
      .filter((r) => r.kind === kind)
      .map((r) => r.url)
      .join('\n');
  return { nostr: of('nostr'), mqtt: of('mqtt') };
}

/** One address typed in a list, to test (D360): as the parser writes it, or the problem it has. */
export interface RelayLine {
  readonly kind: RelayKind;
  readonly typed: string;
  readonly url: string;
  readonly problem: RelayUrlProblem | undefined;
}

/** Every address typed in both lists, once per kind, the first spelling kept. */
export function relayLines(lists: Readonly<Record<RelayKind, string>>): RelayLine[] {
  const lines: RelayLine[] = [];
  for (const kind of ['nostr', 'mqtt'] as const) {
    for (const line of lists[kind].split(/\r?\n/)) {
      const typed = line.trim();
      if (typed === '') continue;
      const url = normalized(typed);
      if (lines.some((l) => l.kind === kind && l.url === url)) continue;
      lines.push({ kind, typed, url, problem: relayUrlProblem(url) });
    }
  }
  return lines;
}
