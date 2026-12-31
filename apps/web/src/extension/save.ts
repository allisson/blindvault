// Saving a login typed on a page (extension.md §6.5, D372): what is read from the tab, where it may
// go, and the write once the user confirmed. The password stays in the session host's memory: the
// popup gets it only when the user asks to see it, and never sends one back.

import { type ItemView, type VaultSession, matchingUrl } from '@blindvault/vault';

import { hex } from '../app/ids';
import { type TabsPort, chooseTypedFrame } from './fill';
import { type TypedLogin } from './inject';
import { windowToken } from './passkey-browser';
import { type SaveOffer, USER_NAME_MAX } from './rpc';

/** The longest password read from a page, in UTF-16 code units: a page may put anything in a field. */
export const PASSWORD_MAX = 4096;

/** The part of a read that may be saved: Android's answers hold nothing else (android.md §8). */
export type LoginToSave = Omit<TypedLogin, 'changed'>;

/** An offer waiting for the user, in the session host's memory alone. */
export interface HeldOffer extends LoginToSave {
  readonly token: string;
  readonly origin: string;
  /** The page's host: a new login's title. */
  readonly site: string;
}

function typedLogin(value: unknown): value is LoginToSave {
  if (typeof value !== 'object' || value === null) return false;
  const { userName, password } = value as Record<string, unknown>;
  return (
    typeof userName === 'string' &&
    typeof password === 'string' &&
    password !== '' &&
    password.length <= PASSWORD_MAX
  );
}

/** What a page's frame read, as an offer may hold it: `undefined` when there is nothing to save. */
export function typedOf(value: unknown): LoginToSave | undefined {
  if (!typedLogin(value)) return undefined;
  const userName = value.userName.trim();
  return {
    userName: userName.length > USER_NAME_MAX ? '' : userName,
    password: value.password,
  };
}

/** The login typed in the tab whose top frame has `origin`, from one frame of that origin. */
export async function readLogin(
  tabs: TabsPort,
  tabId: number,
  origin: string,
): Promise<LoginToSave | 'no-login' | 'unclear' | 'moved'> {
  try {
    const frameId = chooseTypedFrame(await tabs.run(tabId, 'all', { kind: 'probe' }), origin);
    if (frameId === undefined) return 'no-login';
    const [done] = await tabs.run(tabId, [frameId], { kind: 'read', origin });
    const result = done?.result;
    if (result === 'moved' || result === 'unclear') return result;
    return typedOf(result) ?? 'no-login';
  } catch {
    // The browser refused the script: a page it does not let the extension reach.
    return 'no-login';
  }
}

type Login = ItemView & { item: NonNullable<ItemView['item']> };

/** The logins that match `origin`, in title order, read-only ones included. */
function matching(items: readonly ItemView[], origin: string): Login[] {
  return items
    .filter(
      (view): view is Login =>
        !view.inTrash && view.item !== undefined && matchingUrl(view.item, `${origin}/`) !== null,
    )
    .sort((a, b) => new Intl.Collator().compare(a.item.title, b.item.title));
}

function valueOf(view: Login, role: string): string {
  const value = view.item.fields.find((f) => f.role === role)?.value;
  return typeof value === 'string' ? value : '';
}

/** What the user is asked for `typed`, or `saved` when the vault already has it (§6.5 Confirmation). */
export function offerOf(
  items: readonly ItemView[],
  page: { readonly origin: string; readonly host: string },
  { userName, password }: LoginToSave,
  token = windowToken(),
): { readonly held: HeldOffer; readonly offer: SaveOffer } | 'saved' {
  const logins = matching(items, page.origin);
  const targets = logins.filter((view) => view.readOnly === undefined);
  // With no user name, the only matching login is the one the page asks the password of.
  const same =
    userName === ''
      ? logins.filter(() => logins.length === 1)
      : logins.filter((view) => valueOf(view, 'username').trim() === userName);
  if (same.some((view) => valueOf(view, 'password') === password)) return 'saved';
  const update = targets.find((view) => same.includes(view));
  const suggested = update
    ? hex(update.id)
    : userName === '' && targets.length > 0
      ? 'choose'
      : 'new';
  return {
    held: { token, origin: page.origin, site: page.host, userName, password },
    offer: {
      site: page.host,
      token,
      userName,
      items: targets.map((view) => {
        const username = valueOf(view, 'username');
        return {
          itemId: hex(view.id),
          title: view.item.title,
          ...(username === '' ? {} : { username }),
        };
      }),
      suggested,
    },
  };
}

/**
 * Writes the offer the user confirmed: the password alone into the login `itemId`, one the offer
 * could list, or a new login with `userName`. The previous password stays as an Item Version.
 */
export async function saveOffer(
  s: VaultSession,
  held: HeldOffer,
  userName: string,
  itemId?: string,
): Promise<true | 'not-found'> {
  const password = { type: 'secret' as const, role: 'password', value: held.password };
  if (itemId !== undefined) {
    const target = matching(s.items(), held.origin).find(
      (view) => view.readOnly === undefined && hex(view.id) === itemId,
    );
    if (!target) return 'not-found';
    const { fields } = target.item;
    const at = fields.findIndex((f) => f.role === 'password');
    await s.updateItem(target.id, {
      ...target.item,
      fields:
        at < 0
          ? [...fields, password]
          : fields.map((f, i) => (i === at ? { ...f, value: held.password } : f)),
    });
    return true;
  }
  const username = userName.trim();
  await s.createItem({
    templateId: 'login',
    templateVersion: 1,
    title: held.site,
    fields: [
      ...(username === '' ? [] : [{ type: 'text' as const, role: 'username', value: username }]),
      password,
      { type: 'url', role: 'url', value: held.origin },
    ],
    tags: [],
  });
  return true;
}
