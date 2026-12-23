// What a list row shows of an item (D246): read only from non-secret fields, as search reads them
// (D132), so the row holds no secret, TOTP code or seed phrase (CRYPTO-INV-024). The password a
// row copies is passed to the clipboard on click, never rendered.

import { type Item } from '@blindvault/vault';

import { NEVER_READ, normalizeForSearch } from './search';

/** The roles a subtitle joins, per template; a template not listed shows none. */
const SUBTITLE = new Map<string, readonly string[]>([
  ['login', ['username', 'url']],
  ['card', ['cardholder', 'expiry']],
  ['identity', ['email', 'phone']],
  ['developer-credential', ['provider', 'baseUrl']],
  ['crypto-wallet', ['walletName', 'network']],
  ['document', ['documentType', 'issuer']],
]);

/** A URL's host, or the text itself when it is not a URL. */
export function host(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** The non-secret values of the template's subtitle roles, a URL as its host, joined by " · ". */
export function subtitle(item: Item): string {
  return (SUBTITLE.get(item.templateId) ?? [])
    .flatMap((role) => {
      const field = item.fields.find((f) => f.role === role);
      if (!field || NEVER_READ.has(field.type) || typeof field.value !== 'string') return [];
      const value = field.value.trim();
      if (value === '') return [];
      return [field.type === 'url' ? host(value) : value];
    })
    .join(' · ');
}

/** The password a row's Copy copies: a Login's password field, when it holds one. */
export function rowPassword(item: Item): string | undefined {
  const field = item.fields.find((f) => f.role === 'password' && f.type === 'secret');
  return typeof field?.value === 'string' && field.value !== '' ? field.value : undefined;
}

/** The first user-perceived character, so a flag or a family emoji stays whole. */
function first(text: string): string | undefined {
  for (const { segment } of new Intl.Segmenter().segment(text.trim())) return segment;
  return undefined;
}

/** The avatar's text: the title's first character. */
export function initial(title: string): string {
  return (first(title) ?? '?').toUpperCase();
}

/** The phone list's group of a title: its first letter without marks, or "#". */
export function letter(title: string): string {
  const head = first(normalizeForSearch(title))?.toUpperCase() ?? '';
  return /^\p{L}$/u.test(head) ? head : '#';
}
