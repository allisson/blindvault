import { relaySettingsValid } from '@blindvault/vault';
import { describe, expect, it } from 'vitest';

import { parseRelayLists, relayLines, relayLists } from './relay-settings';

const lists = (nostr: string, mqtt = '') => ({ nostr, mqtt });

describe('the relay lists (§4.6, D355)', () => {
  it('reads both lists as the parser writes each URL, skipping blanks and repeats', () => {
    const list = parseRelayLists(
      lists(
        ' wss://Relay.example \n\nwss://relay.example/\r\nwss://b.example/x',
        'wss://m.example/mqtt',
      ),
      true,
    );
    expect(list).toEqual({
      kind: 'ok',
      relay: {
        on: true,
        relays: [
          { kind: 'nostr', url: 'wss://relay.example/' },
          { kind: 'nostr', url: 'wss://b.example/x' },
          { kind: 'mqtt', url: 'wss://m.example/mqtt' },
        ],
      },
    });
    if (list.kind === 'ok') {
      expect(relaySettingsValid(list.relay)).toBe(true);
      expect(relayLists(list.relay)).toEqual(
        lists('wss://relay.example/\nwss://b.example/x', 'wss://m.example/mqtt'),
      );
    }
  });

  it('keeps no relay, off', () => {
    expect(parseRelayLists(lists(''), false)).toEqual({
      kind: 'ok',
      relay: { on: false, relays: [] },
    });
    expect(relayLists(undefined)).toEqual(lists(''));
  });

  it.each([
    ['ws://a.example/', 'scheme'],
    ['https://a.example/', 'scheme'],
    ['a.example', 'not-url'],
    ['wss://me:pw@a.example/', 'credentials'],
    ['wss://a.example/#x', 'fragment'],
    [`wss://a.example/${'x'.repeat(241)}`, 'too-long'],
  ])('names the line %s as %s', (url, problem) => {
    expect(parseRelayLists(lists(`wss://ok.example/\n ${url} `), false)).toEqual({
      kind: 'invalid',
      problem,
      url,
    });
  });

  it('refuses one URL in both lists, more than 8 relays, and on with none', () => {
    expect(parseRelayLists(lists('wss://a.example', 'wss://a.example/'), false)).toEqual({
      kind: 'invalid',
      problem: 'duplicate',
      url: 'wss://a.example/',
    });
    const nine = Array.from({ length: 9 }, (_, i) => `wss://r${String(i)}.example/`).join('\n');
    expect(parseRelayLists(lists(nine), false)).toEqual({ kind: 'invalid', problem: 'too-many' });
    expect(parseRelayLists(lists(' \n'), true)).toEqual({ kind: 'invalid', problem: 'empty' });
  });
});

describe('relayLines (D360)', () => {
  it('lists each address once per kind, as the parser writes it, with the problem it has', () => {
    expect(
      relayLines({
        nostr: ' wss://a.example \n\nwss://a.example/\nws://b.example/\nwss://a.example',
        mqtt: 'wss://m.example/mqtt\nwss://a.example/',
      }),
    ).toEqual([
      { kind: 'nostr', typed: 'wss://a.example', url: 'wss://a.example/', problem: undefined },
      { kind: 'nostr', typed: 'ws://b.example/', url: 'ws://b.example/', problem: 'scheme' },
      {
        kind: 'mqtt',
        typed: 'wss://m.example/mqtt',
        url: 'wss://m.example/mqtt',
        problem: undefined,
      },
      { kind: 'mqtt', typed: 'wss://a.example/', url: 'wss://a.example/', problem: undefined },
    ]);
  });

  it('lists nothing for empty lists', () => {
    expect(relayLines({ nostr: '\n  \n', mqtt: '' })).toEqual([]);
  });
});
