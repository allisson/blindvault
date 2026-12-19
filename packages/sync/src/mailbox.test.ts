import { describe, expect, it } from 'vitest';

import { type Mailbox, RELAY_TOPIC_LENGTH, memoryRelay } from './mailbox';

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
