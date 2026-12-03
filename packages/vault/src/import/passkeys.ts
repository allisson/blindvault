// The key of every passkey a parser read, rewritten by `packages/crypto` in a fixed layout before
// the mapping (record-content.md §4, D321, CRYPTO-INV-030): the source's bytes never reach a field.

import { EncodingError, importPasskeyCoseKey, importPasskeyKey } from '@blindvault/crypto';

import { type PasskeyValue, isValidPasskeyValue, passkeyUserName } from '../item';
import { registrableDomain } from '../psl/psl';
import { type SourceParse, type SourcePasskey, wipePasskeyKey } from './source';

/**
 * Whether a site can ever ask for `rpId` (extension.md §7.2 step 2): a host as a URL serializes it,
 * lowercase ASCII, no IP address, not a public suffix. Anything else is never offered (D332).
 */
export function isImportableRpId(rpId: string): boolean {
  if (rpId.startsWith('[') || /^[0-9]+(?:\.[0-9]+){3}$/u.test(rpId)) return false;
  try {
    if (new URL(`https://${rpId}/`).hostname !== rpId) return false;
  } catch {
    return false;
  }
  return registrableDomain(rpId) !== null;
}

async function rewrite(p: Extract<SourcePasskey, { kind: 'read' }>): Promise<SourcePasskey> {
  const named = { rpId: p.rpId, ...(p.userName === undefined ? {} : { userName: p.userName }) };
  if (!isImportableRpId(p.rpId)) {
    wipePasskeyKey(p.key);
    return { ...named, kind: 'lost', reason: 'format' };
  }
  let privateKey: Uint8Array;
  try {
    const { key } = p;
    privateKey =
      key.format === 'pkcs8' ? await importPasskeyKey(key.bytes) : await importPasskeyCoseKey(key);
  } catch (e) {
    if (e instanceof EncodingError) return { ...named, kind: 'lost', reason: 'format' };
    throw e;
  } finally {
    wipePasskeyKey(p.key);
  }
  const userName = p.userName === undefined ? undefined : passkeyUserName(p.userName);
  const value: PasskeyValue = {
    privateKey,
    credentialId: p.credentialId,
    rpId: p.rpId,
    userHandle: p.userHandle,
    ...(userName === undefined ? {} : { userName }),
    createdAt: p.createdAt,
  };
  if (!isValidPasskeyValue(value)) {
    privateKey.fill(0);
    return { ...named, kind: 'lost', reason: 'format' };
  }
  return { ...named, kind: 'rewritten', value };
}

/** The parse with every `read` passkey rewritten, or lost when its key or a value fails §4. */
export async function rewritePasskeys(parse: SourceParse): Promise<SourceParse> {
  const items = [];
  for (const item of parse.items) {
    if (item.passkeys === undefined) {
      items.push(item);
      continue;
    }
    const passkeys: SourcePasskey[] = [];
    for (const p of item.passkeys) passkeys.push(p.kind === 'read' ? await rewrite(p) : p);
    items.push({ ...item, passkeys });
  }
  return { ...parse, items };
}
