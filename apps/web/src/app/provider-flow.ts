// The Android provider window's request, from the shell's `provider-request` to its one
// `provider-result` (android.md §7.1, §7.4 to §7.7, D301, D303): it takes the vault over from the main
// window, waits for the unlock, shows who asks, and signs, saves or hands a password over only on the
// user's tap. An app's request is served only for a domain whose assetlinks.json binds it. Every way
// out answers once, then locks the vault, so the window holds no session after its answer.

import { type ItemView, type VaultSession, fieldUrl, matchingUrl } from '@blindvault/vault';

import {
  cardValues,
  foundCards,
  foundIdentities,
  identityValues,
  matchingLogins,
  searchLogins,
  valuesOf,
} from '../extension/host';
import {
  type CardField,
  type CardValues,
  type IdentityField,
  type IdentityValues,
} from '../extension/inject';
import { type Checked, TIMEOUT_DEFAULT, checkRequest, timeoutOf } from '../extension/passkey';
import { NOT_ALLOWED, carryOut, confirmState } from '../extension/passkey-confirm';
import {
  type ConfirmChoice,
  type ConfirmState,
  type Found,
  type Refusal,
  type SaveOffer,
} from '../extension/rpc';
import { type HeldOffer, offerOf, saveOffer } from '../extension/save';
import {
  type Caller,
  type DeclaredAsked,
  type Problem,
  type ProviderOutcome,
  type ProviderRequest,
  type ProviderResult,
  bindableDomain,
  parseProviderRequest,
  providerResult,
} from '../platform/android-provider';
import { type ShellAnswer } from '../platform/android-bridge';
import { hex } from './ids';

/** What the flow needs of the window's controller. */
export interface ProviderApp {
  readonly status: { readonly kind: string; readonly session?: VaultSession };
  subscribe(listener: () => void): () => void;
  /** Takes the vault's Web Lock from the main window (D51). */
  takeOver(): Promise<void>;
  lock(): void;
}

/** The shell's answer to `provider-assetlinks` (§7.4, D303). */
export type Binding = 'bound' | 'unbound' | 'redirect' | 'network';

export interface ProviderShell {
  /** `provider-request`: the shell's answer, or a rejection when it refused. */
  request(): Promise<ShellAnswer>;
  /** `provider-assetlinks`: whether the domain's assetlinks.json binds the calling app. */
  assetlinks(domain: string): Promise<Binding>;
  /** `provider-result`: the shell answers Credential Manager and finishes the activity. */
  result(result: ProviderResult): void;
}

export interface ProviderFlowDeps {
  readonly app: ProviderApp;
  readonly shell: ProviderShell;
  readonly now: () => number;
}

/**
 * A Login item the window lists: for a password request, one with a user name and a password (D303);
 * for an autofill request, one with a value for a field asked (D371).
 */
export interface PasswordLogin {
  readonly itemId: string;
  readonly title: string;
  readonly userName?: string;
}

/** Why an app gets nothing: the domains asked and the shell's last answer (§7.4). */
export interface Unbound {
  readonly domains: readonly string[];
  readonly binding: Exclude<Binding, 'bound'> | undefined;
}

export type ProviderState =
  | { readonly kind: 'loading' }
  /** An app's passkey request: its rpId's assetlinks.json is being checked, before the unlock. */
  | { readonly kind: 'binding'; readonly domain: string }
  /** An app's passkey request its rpId does not bind: the window says why, and Cancel ends it. */
  | { readonly kind: 'unbound'; readonly packageName: string; readonly unbound: Unbound }
  | { readonly kind: 'unlock' }
  /** No vault this window can open: none, corrupt, or one that needs another version. */
  | { readonly kind: 'no-vault' }
  | {
      readonly kind: 'confirm';
      readonly state: Exclude<ConfirmState, { kind: 'locked' }>;
      /** An app's package, shown in place of the site (§7.5, D303). */
      readonly app?: string;
      readonly busy: boolean;
      readonly note?: Refusal;
    }
  | {
      readonly kind: 'password';
      readonly caller: Caller;
      /** An autofill request (§8), not Credential Manager's. */
      readonly fill: boolean;
      /** An app's search (§7.6); a browser lists the logins of its origin. */
      readonly query: string;
      readonly logins: readonly PasswordLogin[];
      readonly busy: boolean;
      readonly note?: Unbound | 'not-found';
    }
  | {
      /** A card's autofill request (§8, D371): the cards, then the step that names who gets one. */
      readonly kind: 'card';
      readonly caller: Caller;
      readonly cards: readonly Found[];
      readonly asked?: AskedCard;
    }
  | {
      /** An identity's autofill request (§8, D371): a tap on one fills it. */
      readonly kind: 'identity';
      readonly caller: Caller;
      readonly identities: readonly ListedIdentity[];
    }
  | {
      /** A login typed on a site (§8, D372): nothing is written before the user's tap on Save. */
      readonly kind: 'save';
      readonly caller: Caller;
      readonly offer: SaveOffer;
      readonly busy: boolean;
      readonly failed: boolean;
    }
  /** Nothing to save, and why (D375). */
  | { readonly kind: 'not-saved'; readonly caller: Caller; readonly why: NotSaved }
  | { readonly kind: 'ended' };

export type NotSaved = Problem | 'saved' | 'read-only';

/** The card the user confirms, and its values the fields do not take. */
export interface AskedCard {
  readonly card: Found;
  readonly left: readonly (CardField | IdentityField)[];
}

/** An identity of the list, and its values the fields do not take: the window closes at the fill. */
export interface ListedIdentity {
  readonly identity: Found;
  readonly left: readonly (CardField | IdentityField)[];
}

const CANCELLED: ProviderOutcome = { kind: 'cancelled' };

type SaveRequest = Extract<ProviderRequest, { kind: 'save' }>;
type PickRequest = Extract<ProviderRequest, { kind: 'password' | 'fill' }>;

/** The Login items found that answer the request. */
function answering(request: PickRequest, found: readonly Found[]): PasswordLogin[] {
  return found.flatMap(({ itemId, title, username, fields }) => {
    const has = {
      userName: username !== undefined && username !== '',
      password: fields.includes('password'),
      code: fields.includes('totp'),
    };
    const listed =
      request.kind === 'fill' ? request.fields.some((f) => has[f]) : has.userName && has.password;
    return listed ? [{ itemId, title, ...(has.userName ? { userName: username } : {}) }] : [];
  });
}

/** The item's answer to the request, with the code of `now`; `undefined` when it has none. */
async function outcomeOf(
  request: PickRequest,
  view: ItemView | undefined,
  now: number,
): Promise<ProviderOutcome | undefined> {
  if (!view?.item) return undefined;
  const { username: userName, password, code } = await valuesOf(view.item.fields, now);
  if (request.kind === 'password') {
    return userName && password ? { kind: 'password', userName, password } : undefined;
  }
  const values = { userName, password, code };
  const asked = request.fields.flatMap((f) => (values[f] ? [[f, values[f]] as const] : []));
  return asked.length === 0 ? undefined : { kind: 'fill', ...Object.fromEntries(asked) };
}

/** The value in the form the field declares (extension.md §6.4), or `undefined` when it does not take it. */
function fitted(asked: DeclaredAsked, value: string): string | undefined {
  const [year = '', month = ''] = value.split('-');
  const { field, format, maxLength, options, multiline } = asked;
  const text =
    format === undefined
      ? value
      : format
          .replace('MM', month)
          .replace('YYYY', year)
          .replace('YY', () => year.slice(-2));
  if (options) {
    // The one option that is the value, a month or a year compared as a number.
    const found = options.filter((option) => {
      const o = option.trim();
      if (field === 'expiryMonth') return /^\d{1,2}$/.test(o) && Number(o) === Number(text);
      if (field === 'expiryYear' && /^\d{2}$/.test(o)) return o === text.slice(-2);
      return o === text;
    });
    return found.length === 1 ? found[0] : undefined;
  }
  if (maxLength !== undefined && text.length > maxLength) return undefined;
  // A single-line field would run the lines of an address together.
  if (!multiline && /[\r\n]/.test(text)) return undefined;
  return (field === 'number' || field === 'cvv') && !/^\d+$/.test(text) ? undefined : text;
}

/** What each field asked holds of the item, in order: a name of both parts, a space between. */
const HOLDS: Record<DeclaredAsked['field'], readonly (CardField | IdentityField)[]> = {
  number: ['number'],
  cardholder: ['cardholder'],
  expiry: ['expiry'],
  expiryMonth: ['expiry'],
  expiryYear: ['expiry'],
  cvv: ['cvv'],
  name: ['firstName', 'lastName'],
  firstName: ['firstName'],
  lastName: ['lastName'],
  email: ['email'],
  phone: ['phone'],
  birthDate: ['birthDate'],
  address: ['address'],
  addressLine1: ['address'],
};

/** The item's values for the fields asked, and those of its fields that do not fit one (§8, D371). */
function fit(fields: readonly DeclaredAsked[], values: CardValues & IdentityValues) {
  const written: [string, string][] = [];
  const left = new Set<CardField | IdentityField>();
  for (const asked of fields) {
    const held = HOLDS[asked.field].filter((role) => values[role] !== undefined);
    if (held.length === 0) continue;
    const text = fitted(asked, held.map((role) => values[role]).join(' '));
    if (text === undefined) for (const role of held) left.add(role);
    else written.push([asked.field, text]);
  }
  return { written, left: [...left] };
}

/** The hosts of a login's `https:` URLs a domain could bind, each once, in order (§7.6, D303). */
function hostsOf(view: ItemView): string[] {
  const hosts: string[] = [];
  for (const field of view.item?.fields ?? []) {
    if (field.type !== 'url' || typeof field.value !== 'string') continue;
    const url = fieldUrl(field.value);
    if (url?.protocol !== 'https:' || url.port !== '') continue;
    if (bindableDomain(url.hostname) && !hosts.includes(url.hostname)) hosts.push(url.hostname);
  }
  return hosts;
}

export class ProviderFlow {
  readonly #deps: ProviderFlowDeps;
  #state: ProviderState = { kind: 'loading' };
  readonly #listeners = new Set<() => void>();
  #request: ProviderRequest | undefined;
  #checked: Checked | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #unsubscribe: (() => void) | undefined;
  #tookOver = false;
  #wasUnlocked = false;
  #query = '';
  /** The card the user tapped, not confirmed yet (§8). */
  #asked: string | undefined;
  /** The login the window asks about: its password leaves memory with the request. */
  #held: HeldOffer | undefined;

  constructor(deps: ProviderFlowDeps) {
    this.#deps = deps;
  }

  readonly getState = (): ProviderState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Asks the shell for the request, checks it, and follows the vault from then on. */
  async start(): Promise<void> {
    let answer: ShellAnswer;
    try {
      answer = await this.#deps.shell.request();
    } catch {
      this.#end(NOT_ALLOWED);
      return;
    }
    const request = parseProviderRequest(answer);
    if (!request) {
      this.#end(NOT_ALLOWED);
      return;
    }
    if (request.kind === 'passkey') {
      // The checks of extension.md §7.2 on the origin the privileged browser set, or on an app's
      // https://<rpId> (§7.3, §7.5).
      const checked = checkRequest(request.call);
      if (!checked) {
        this.#end(NOT_ALLOWED);
        return;
      }
      this.#checked = checked;
    }
    this.#request = request;
    const time =
      request.kind === 'passkey' ? timeoutOf(request.call.options.timeout) : TIMEOUT_DEFAULT;
    this.#timer = setTimeout(() => {
      this.#end(CANCELLED);
    }, time);
    // An app's passkey: its rpId binds it before the unlock, so the user types nothing for an app
    // that is not bound (D303).
    if (request.kind === 'passkey' && request.caller.kind === 'app' && this.#checked) {
      const domain = this.#checked.rpId;
      this.#set({ kind: 'binding', domain });
      const binding = await this.#bind(domain);
      if (this.#state.kind === 'ended') return;
      if (binding !== 'bound') {
        this.#set({
          kind: 'unbound',
          packageName: request.caller.packageName,
          unbound: { domains: [domain], binding },
        });
        return;
      }
    }
    if (request.kind === 'save' && typeof request.typed === 'string') {
      // Nothing to write: no unlock for it.
      this.#set({ kind: 'not-saved', caller: request.caller, why: request.typed });
      return;
    }
    this.#unsubscribe = this.#deps.app.subscribe(() => {
      this.#follow();
    });
    this.#follow();
  }

  /** The window was told to end (Back, the screen turning off): a cancellation. */
  end(): void {
    this.#end(CANCELLED);
  }

  /** The user's choice: another authenticator, Cancel, or a passkey to use or save. */
  choose(choice: ConfirmChoice): void {
    if (this.#state.kind === 'ended') return;
    if (choice.choice === 'cancel') {
      this.#end(CANCELLED);
      return;
    }
    if (choice.choice === 'browser') {
      this.#end({ kind: 'browser' });
      return;
    }
    const state = this.#state;
    const session = this.#session();
    const request = this.#request;
    const checked = this.#checked;
    if (state.kind !== 'confirm' || state.busy || !session) return;
    if (request?.kind !== 'passkey' || !checked) return;
    this.#set({ ...state, busy: true });
    carryOut(session, request.call, checked, choice, {
      now: this.#deps.now,
      ...('clientDataHash' in request
        ? { clientDataHash: request.clientDataHash }
        : { clientOrigin: request.clientOrigin }),
    }).then(
      (result) => {
        if (typeof result !== 'string') {
          this.#end(result);
          return;
        }
        const now = this.#state;
        if (now.kind === 'confirm') this.#set({ ...now, busy: false, note: result });
      },
      () => {
        // The vault locked, or a write failed: the caller learns only that it was not allowed.
        this.#end(NOT_ALLOWED);
      },
    );
  }

  /** An app's password request: the search over the Login items (§7.6). */
  search(query: string): void {
    this.#query = query;
    this.#follow();
  }

  /**
   * The user's tap on a login of a password or autofill request: a browser's is checked again against its
   * origin; an app's is handed over only when the host of one of its `https:` URLs binds the app.
   */
  async pick(itemId: string): Promise<void> {
    const state = this.#state;
    const request = this.#request;
    if (state.kind !== 'password' || state.busy || !this.#session()) return;
    if (request?.kind !== 'password' && request?.kind !== 'fill') return;
    const itemNow = () =>
      this.#session()
        ?.items()
        .find((v) => hex(v.id) === itemId);
    const view = itemNow();
    const { caller } = state;
    const listed = state.logins.some((l) => l.itemId === itemId);
    const matches =
      caller.kind === 'app' ||
      (view?.item && matchingUrl(view.item, `${caller.origin}/`) !== null) === true;
    if (!view || !listed || !matches) {
      this.#set({ ...state, note: 'not-found' });
      return;
    }
    this.#set({ ...state, busy: true });
    if (caller.kind === 'browser') {
      const outcome = await outcomeOf(request, view, this.#deps.now());
      if (outcome) this.#end(outcome);
      else if (this.#session()) this.#set({ ...state, note: 'not-found' });
      return;
    }
    const domains = hostsOf(view);
    let binding: Binding | undefined;
    for (const domain of domains) {
      binding = await this.#bind(domain);
      if (this.#state.kind === 'ended') return;
      if (binding === 'bound') {
        // Read again after the wait: the item may have changed meanwhile.
        const outcome = await outcomeOf(request, itemNow(), this.#deps.now());
        if (!outcome) break;
        this.#end(outcome);
        return;
      }
    }
    const now = this.#state;
    if (now.kind === 'password') {
      this.#set({
        ...now,
        busy: false,
        note: { domains, binding: binding === 'bound' ? undefined : binding },
      });
    }
  }

  /** The user's tap on a card: the step that names who gets it; `undefined` goes back to the list (§8, D371). */
  askCard(itemId: string | undefined): void {
    if (this.#state.kind !== 'card') return;
    this.#asked = itemId;
    this.#follow();
  }

  /** The user's confirmation of the card shown: its values go out, for the fields asked. */
  confirmCard(): void {
    const state = this.#state;
    const request = this.#request;
    if (state.kind !== 'card' || !state.asked || request?.kind !== 'card') return;
    const { itemId } = state.asked.card;
    const view = this.#session()
      ?.items()
      .find((v) => hex(v.id) === itemId);
    const { written } = fit(request.fields, cardValues(view?.item?.fields ?? []));
    if (written.length > 0) this.#end({ kind: 'card', ...Object.fromEntries(written) });
  }

  /** The user's tap on an identity of the list: its values go out, for the fields asked (§8, D371). */
  pickIdentity(itemId: string): void {
    const state = this.#state;
    const request = this.#request;
    if (state.kind !== 'identity' || request?.kind !== 'identity') return;
    if (!state.identities.some(({ identity }) => identity.itemId === itemId)) return;
    const view = this.#session()
      ?.items()
      .find((v) => hex(v.id) === itemId);
    const { written } = fit(request.fields, identityValues(view?.item?.fields ?? []));
    if (written.length > 0) this.#end({ kind: 'identity', ...Object.fromEntries(written) });
  }

  /** The password asked about, once the user asks to see it. */
  revealed(): string | undefined {
    return this.#state.kind === 'save' ? this.#held?.password : undefined;
  }

  /** The user's confirmation: a new login with `userName`, or the password of the login `itemId` (§8, D372). */
  async save(target: { readonly userName: string } | { readonly itemId: string }): Promise<void> {
    const state = this.#state;
    const session = this.#session();
    const held = this.#held;
    if (state.kind !== 'save' || state.busy || !session?.writable || !held) return;
    this.#set({ ...state, busy: true, failed: false });
    const written =
      'itemId' in target
        ? saveOffer(session, held, '', target.itemId)
        : saveOffer(session, held, target.userName);
    const saved = await written.catch(() => 'failed' as const);
    if (saved === true) {
      this.#end({ kind: 'saved' });
      return;
    }
    const now = this.#state;
    if (now.kind === 'save') this.#set({ ...now, busy: false, failed: true });
  }

  async #bind(domain: string): Promise<Binding> {
    try {
      return await this.#deps.shell.assetlinks(domain);
    } catch {
      return 'network';
    }
  }

  #session(): VaultSession | undefined {
    const { status } = this.#deps.app;
    return status.kind === 'unlocked' ? status.session : undefined;
  }

  /** The window's state from the vault's status. */
  #follow(): void {
    if (this.#state.kind === 'ended') return;
    const request = this.#request;
    if (!request) return;
    const { kind } = this.#deps.app.status;
    const session = this.#session();
    if (kind === 'elsewhere') {
      // The user's choice of BlindVault in the system sheet is the gesture (§7.1); a second loss
      // means the main window took the vault back.
      if (this.#tookOver) {
        this.#end(CANCELLED);
        return;
      }
      this.#tookOver = true;
      this.#set({ kind: 'loading' });
      void this.#deps.app.takeOver();
      return;
    }
    if (session) {
      this.#wasUnlocked = true;
      this.#show(request, session);
      return;
    }
    if (kind === 'locked' || kind === 'unlocking') {
      // A lock after the unlock ends the request (§7.1).
      if (this.#wasUnlocked) {
        this.#end(CANCELLED);
        return;
      }
      this.#set({ kind: 'unlock' });
      return;
    }
    this.#set(kind === 'starting' || kind === 'busy' ? { kind: 'loading' } : { kind: 'no-vault' });
  }

  /** The request on the unlocked vault. */
  #show(request: ProviderRequest, session: VaultSession): void {
    const shown = this.#state;
    if (request.kind === 'card') {
      const items = session.items();
      const fits = new Map(
        items.map((v) => [hex(v.id), fit(request.fields, cardValues(v.item?.fields ?? []))]),
      );
      const cards = foundCards(items).filter((c) => fits.get(c.itemId)?.written.length);
      const card = cards.find((c) => c.itemId === this.#asked);
      this.#set({
        kind: 'card',
        caller: request.caller,
        cards,
        ...(card ? { asked: { card, left: fits.get(card.itemId)?.left ?? [] } } : {}),
      });
      return;
    }
    if (request.kind === 'identity') {
      const items = session.items();
      const fits = new Map(
        items.map((v) => [hex(v.id), fit(request.fields, identityValues(v.item?.fields ?? []))]),
      );
      const identities = foundIdentities(items).flatMap((identity) => {
        const fitting = fits.get(identity.itemId);
        return fitting?.written.length ? [{ identity, left: fitting.left }] : [];
      });
      this.#set({ kind: 'identity', caller: request.caller, identities });
      return;
    }
    if (request.kind === 'save') {
      this.#showSave(request, session);
      return;
    }
    if (request.kind !== 'passkey') {
      const items = session.items();
      const { caller } = request;
      // A browser's are the logins of its origin (extension.md §5); an app's, a search (§7.6).
      const found =
        caller.kind === 'browser'
          ? matchingLogins(items, `${caller.origin}/`)
          : searchLogins(items, this.#query);
      this.#set({
        kind: 'password',
        caller,
        fill: request.kind === 'fill',
        query: this.#query,
        logins: answering(request, found),
        busy: shown.kind === 'password' && shown.busy,
        ...(shown.kind === 'password' && shown.note !== undefined ? { note: shown.note } : {}),
      });
      return;
    }
    const checked = this.#checked;
    if (!checked) return;
    // A vault read-only for its clock answers a create NotAllowedError (§7.1, D73).
    if (request.call.kind === 'create' && !session.writable) {
      this.#end(NOT_ALLOWED);
      return;
    }
    this.#set({
      kind: 'confirm',
      state: confirmState(session, request.call, checked),
      ...(request.caller.kind === 'app' ? { app: request.caller.packageName } : {}),
      busy: shown.kind === 'confirm' && shown.busy,
    });
  }

  /** The question, or that there is nothing to save. A write under way keeps the question it answers. */
  #showSave(request: SaveRequest, session: VaultSession): void {
    const { caller, typed } = request;
    const shown = this.#state;
    if (typeof typed === 'string' || (shown.kind === 'save' && shown.busy)) return;
    const { origin } = caller;
    const made = session.writable
      ? offerOf(session.items(), { origin, host: new URL(origin).host }, typed, this.#held?.token)
      : 'read-only';
    if (typeof made === 'string') {
      this.#held = undefined;
      this.#set({ kind: 'not-saved', caller, why: made });
      return;
    }
    this.#held = made.held;
    const failed = shown.kind === 'save' && shown.failed;
    this.#set({ kind: 'save', caller, offer: made.offer, busy: false, failed });
  }

  #end(outcome: ProviderOutcome): void {
    if (this.#state.kind === 'ended') return;
    this.#set({ kind: 'ended' });
    clearTimeout(this.#timer);
    this.#unsubscribe?.();
    this.#deps.shell.result(providerResult(outcome, this.#request?.caller));
    this.#held = undefined;
    this.#request = undefined;
    // No session outlives the answer (§7.1).
    this.#deps.app.lock();
  }

  #set(state: ProviderState): void {
    this.#state = state;
    for (const l of this.#listeners) l();
  }
}
