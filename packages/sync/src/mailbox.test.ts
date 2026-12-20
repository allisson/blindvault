import { describe, expect, it } from 'vitest';

import {
  MAILBOX_SEEN_LIMIT,
  type Mailbox,
  RELAY_TOPIC_LENGTH,
  mailboxFilter,
  mailboxes,
  memoryRelay,
} from './mailbox';

const topic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0x11);
const otherTopic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0x22);
const bytes = (fill: number) => new Uint8Array(200).fill(fill);

/** Lets every queued delivery run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function collect(
  mailbox: Mailbox,
  on = topic,
): { received: Uint8Array[]; unsubscribe: () => void } {
  const received: Uint8Array[] = [];
  const unsubscribe = mailbox.subscribe(on, (each) => received.push(each));
  return { received, unsubscribe };
}

describe('the in-memory mailbox', () => {
  it('delivers published bytes to every subscriber of the topic, the publisher included', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const b = relay.mailbox();
    const onA = collect(a);
    const onB = collect(b);
    a.publish(topic, bytes(1));
    await settle();
    expect(onA.received).toEqual([bytes(1)]);
    expect(onB.received).toEqual([bytes(1)]);
  });

  it('delivers after publish returns, never during it', () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const { received } = collect(relay.mailbox());
    a.publish(topic, bytes(1));
    expect(received).toEqual([]);
  });

  it('does not deliver to another topic', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const { received } = collect(relay.mailbox(), otherTopic);
    a.publish(topic, bytes(1));
    await settle();
    expect(received).toEqual([]);
  });

  it('delivers a copy: changing the published bytes afterwards changes nothing', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const { received } = collect(relay.mailbox());
    const sent = bytes(1);
    a.publish(topic, sent);
    sent.fill(9);
    await settle();
    expect(received).toEqual([bytes(1)]);
  });

  it('queues nothing for a subscriber that comes later', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    a.publish(topic, bytes(1));
    await settle();
    const { received } = collect(relay.mailbox());
    await settle();
    expect(received).toEqual([]);
  });

  it('stops delivering once unsubscribed, and unsubscribing twice does nothing', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const onB = collect(relay.mailbox());
    a.publish(topic, bytes(1));
    await settle();
    onB.unsubscribe();
    onB.unsubscribe();
    a.publish(topic, bytes(2));
    await settle();
    expect(onB.received).toEqual([bytes(1)]);
  });

  it('a closed mailbox receives nothing and publishes to no one; close is idempotent', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const b = relay.mailbox();
    const onA = collect(a);
    const onB = collect(b);
    b.close();
    b.close();
    a.publish(topic, bytes(1));
    b.publish(topic, bytes(2));
    const late = collect(b);
    late.unsubscribe();
    await settle();
    expect(onA.received).toEqual([bytes(1)]);
    expect(onB.received).toEqual([]);
    expect(late.received).toEqual([]);
  });

  it('closing during a pending delivery drops it', async () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    const b = relay.mailbox();
    const { received } = collect(b);
    a.publish(topic, bytes(1));
    b.close();
    await settle();
    expect(received).toEqual([]);
  });

  it('refuses a topic that is not 32 bytes', () => {
    const relay = memoryRelay();
    const a = relay.mailbox();
    for (const length of [0, 31, 33]) {
      const wrong = new Uint8Array(length);
      expect(() => {
        a.publish(wrong, bytes(1));
      }).toThrow(RangeError);
      expect(() => a.subscribe(wrong, () => undefined)).toThrow(RangeError);
      expect(() => {
        relay.inject(wrong, bytes(1));
      }).toThrow(RangeError);
    }
  });

  it('lets a test drop, duplicate, change or replay what is published', async () => {
    const recorded: Uint8Array[] = [];
    const relay = memoryRelay({
      intercept: (on, published) => {
        expect(on).toEqual(topic);
        recorded.push(published);
        if (published[0] === 1) return [];
        if (published[0] === 2) return [published, published];
        if (published[0] === 3) return [bytes(7)];
        return [...recorded];
      },
    });
    const a = relay.mailbox();
    const { received } = collect(relay.mailbox());
    for (const fill of [1, 2, 3, 4]) a.publish(topic, bytes(fill));
    await settle();
    expect(received).toEqual([
      bytes(2),
      bytes(2),
      bytes(7),
      bytes(1),
      bytes(2),
      bytes(3),
      bytes(4),
    ]);
  });

  it('delivers injected bytes nobody published, as anyone who knows the topic could', async () => {
    const relay = memoryRelay();
    const { received } = collect(relay.mailbox());
    const injected = bytes(5);
    relay.inject(topic, injected);
    injected.fill(0);
    await settle();
    expect(received).toEqual([bytes(5)]);
  });
});

describe('the mailbox filter', () => {
  const MINUTE = 60_000;
  const numbered = (n: number, length = 200) => {
    const each = new Uint8Array(length);
    each[0] = n >> 8;
    each[1] = n & 0xff;
    return each;
  };
  const clock = () => {
    let now = 0;
    return { now: () => now, advance: (ms: number) => (now += ms) };
  };

  it('takes bytes once, and drops the same bytes again for 10 minutes', () => {
    const time = clock();
    const take = mailboxFilter(time.now);
    expect(take(numbered(1))).toBe(true);
    expect(take(numbered(1))).toBe(false);
    expect(take(numbered(2))).toBe(true);
    time.advance(10 * MINUTE - 1);
    expect(take(numbered(2))).toBe(false);
  });

  it('takes them again 10 minutes after they were last seen', () => {
    const time = clock();
    const take = mailboxFilter(time.now);
    take(numbered(1));
    time.advance(9 * MINUTE);
    expect(take(numbered(1))).toBe(false);
    time.advance(9 * MINUTE);
    expect(take(numbered(1))).toBe(false);
    time.advance(10 * MINUTE);
    expect(take(numbered(1))).toBe(true);
  });

  it('tells apart bytes that differ in their last byte or their length', () => {
    const take = mailboxFilter(() => 0);
    const changed = numbered(1);
    changed[199] = 1;
    expect(take(numbered(1))).toBe(true);
    expect(take(changed)).toBe(true);
    expect(take(numbered(1, 201))).toBe(true);
  });

  it('keys by the bytes, not the array: changing them after a take does not unsee them', () => {
    const take = mailboxFilter(() => 0);
    const each = numbered(1);
    take(each);
    each.fill(0);
    expect(take(numbered(1))).toBe(false);
  });

  it('drops bytes outside 134 to 763, the payload bounds plus the version byte', () => {
    const take = mailboxFilter(() => 0);
    expect(take(numbered(1, 133))).toBe(false);
    expect(take(numbered(1, 764))).toBe(false);
    expect(take(new Uint8Array(0))).toBe(false);
    expect(take(numbered(1, 134))).toBe(true);
    expect(take(numbered(1, 763))).toBe(true);
  });

  it('remembers at most 1,000 different bytes, forgetting the oldest first (D352)', () => {
    const take = mailboxFilter(() => 0);
    for (let n = 0; n <= MAILBOX_SEEN_LIMIT; n++) expect(take(numbered(n))).toBe(true);
    expect(take(numbered(0))).toBe(true);
    expect(take(numbered(2))).toBe(false);
    expect(take(numbered(MAILBOX_SEEN_LIMIT))).toBe(false);
  });

  it('a repeat counts as recent again, so it is forgotten after newer bytes', () => {
    const take = mailboxFilter(() => 0);
    for (let n = 0; n < MAILBOX_SEEN_LIMIT; n++) take(numbered(n));
    expect(take(numbered(0))).toBe(false);
    take(numbered(MAILBOX_SEEN_LIMIT));
    expect(take(numbered(0))).toBe(false);
    expect(take(numbered(1))).toBe(true);
  });
});

describe('several mailboxes as one', () => {
  it('publishes to every one, delivers from every one, and closes every one (§4.5, §4.6)', async () => {
    const nostr = memoryRelay();
    const mqtt = memoryRelay();
    const both = mailboxes([nostr.mailbox(), mqtt.mailbox()]);
    const onNostr = collect(nostr.mailbox());
    const onMqtt = collect(mqtt.mailbox());
    const onBoth = collect(both);
    both.publish(topic, bytes(1));
    nostr.mailbox().publish(topic, bytes(2));
    mqtt.mailbox().publish(topic, bytes(3));
    await settle();
    expect(onNostr.received).toEqual([bytes(1), bytes(2)]);
    expect(onMqtt.received).toEqual([bytes(1), bytes(3)]);
    // The same bytes from two relays arrive twice: the mesh's filter drops the second.
    expect(onBoth.received).toEqual([bytes(1), bytes(1), bytes(2), bytes(3)]);

    onBoth.unsubscribe();
    nostr.mailbox().publish(topic, bytes(4));
    await settle();
    expect(onBoth.received).toHaveLength(4);

    const later = collect(both);
    both.close();
    both.close();
    both.publish(topic, bytes(5));
    nostr.mailbox().publish(topic, bytes(6));
    await settle();
    expect(later.received).toEqual([]);
    expect(onNostr.received).toEqual([bytes(1), bytes(2), bytes(4), bytes(6)]);
  });

  it('with none, publishes nowhere and delivers nothing', () => {
    const none = mailboxes([]);
    const { received, unsubscribe } = collect(none);
    none.publish(topic, bytes(1));
    unsubscribe();
    none.close();
    expect(received).toEqual([]);
  });
});

describe('live subscriptions (D359)', () => {
  const liveTopic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0x5a);

  it('mailboxes() is live while any of its mailboxes is', async () => {
    const relay = memoryRelay({ connected: false });
    const [first, second] = [relay.mailbox(), relay.mailbox()];
    const changes: boolean[] = [];
    mailboxes([first, second]).subscribe(
      liveTopic,
      () => undefined,
      (on) => changes.push(on),
    );
    first.connect(true);
    second.connect(true);
    await Promise.resolve();
    expect(changes).toEqual([true]);
    first.connect(false);
    expect(changes).toEqual([true]);
    second.connect(false);
    expect(changes).toEqual([true, false]);
  });

  it('a memory mailbox is live once connected, at once when it starts connected', async () => {
    const relay = memoryRelay();
    const changes: boolean[] = [];
    relay.mailbox().subscribe(
      liveTopic,
      () => undefined,
      (on) => changes.push(on),
    );
    expect(changes).toEqual([]);
    await Promise.resolve();
    expect(changes).toEqual([true]);
  });

  it('a memory mailbox not connected loses what it publishes and receives nothing', async () => {
    const relay = memoryRelay({ connected: false });
    const late = relay.mailbox();
    const got: Uint8Array[] = [];
    late.subscribe(liveTopic, (bytes) => got.push(bytes));
    late.publish(liveTopic, new Uint8Array(200).fill(1));
    relay.inject(liveTopic, new Uint8Array(200).fill(2));
    await Promise.resolve();
    expect(got).toEqual([]);
    late.connect(true);
    relay.inject(liveTopic, new Uint8Array(200).fill(3));
    await Promise.resolve();
    expect(got).toEqual([new Uint8Array(200).fill(3)]);
  });
});
