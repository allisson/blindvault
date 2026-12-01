// A strict MessagePack reader of only the types a Proton Pass passkey's `content` uses (D321,
// D324): anything else, a map key that is not a string or repeats, invalid UTF-8, nesting deeper
// than 8 and trailing bytes are refused. Maps are `Map`s, so no key reaches a prototype.

export type MessagePack = null | number | string | MessagePack[] | Map<string, MessagePack>;

const MAX_DEPTH = 8;
const utf8 = new TextDecoder('utf-8', { fatal: true });

class Malformed extends Error {}

class Reader {
  private at = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.at === this.bytes.length;
  }

  private take(n: number): Uint8Array {
    if (n > this.bytes.length - this.at) throw new Malformed();
    const out = this.bytes.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }

  private uint(n: number): number {
    return this.take(n).reduce((acc, b) => acc * 256 + b, 0);
  }

  value(depth: number): MessagePack {
    const t = this.uint(1);
    if (t <= 0x7f) return t;
    if (t >= 0xe0) return t - 0x100;
    if (t >= 0x80 && t <= 0x8f) return this.map(t & 0x0f, depth);
    if (t >= 0x90 && t <= 0x9f) return this.array(t & 0x0f, depth);
    if (t >= 0xa0 && t <= 0xbf) return this.string(t & 0x1f);
    switch (t) {
      case 0xc0:
        return null;
      case 0xcc:
        return this.uint(1);
      case 0xcd:
        return this.uint(2);
      case 0xce:
        return this.uint(4);
      case 0xd9:
        return this.string(this.uint(1));
      case 0xdc:
        return this.array(this.uint(2), depth);
      default:
        throw new Malformed();
    }
  }

  private string(n: number): string {
    try {
      return utf8.decode(this.take(n));
    } catch {
      throw new Malformed();
    }
  }

  private array(n: number, depth: number): MessagePack[] {
    if (depth >= MAX_DEPTH) throw new Malformed();
    const out: MessagePack[] = [];
    for (let i = 0; i < n; i++) out.push(this.value(depth + 1));
    return out;
  }

  private map(n: number, depth: number): Map<string, MessagePack> {
    if (depth >= MAX_DEPTH) throw new Malformed();
    const out = new Map<string, MessagePack>();
    for (let i = 0; i < n; i++) {
      const key = this.value(depth + 1);
      if (typeof key !== 'string' || out.has(key)) throw new Malformed();
      out.set(key, this.value(depth + 1));
    }
    return out;
  }
}

/** The one value `bytes` holds, or `undefined` when it is malformed or uses another type. */
export function readMessagePack(bytes: Uint8Array): MessagePack | undefined {
  const reader = new Reader(bytes);
  try {
    const value = reader.value(0);
    return reader.done ? value : undefined;
  } catch (e) {
    if (e instanceof Malformed) return undefined;
    throw e;
  }
}

/** Zero-fills every array of numbers `value` holds: a key's bytes, once read (D324). */
export function wipeMessagePack(value: MessagePack | undefined): void {
  if (Array.isArray(value)) {
    for (const v of value) wipeMessagePack(v);
    if (value.every((v) => typeof v === 'number')) value.fill(0);
  } else if (value instanceof Map) {
    for (const v of value.values()) wipeMessagePack(v);
  }
}
