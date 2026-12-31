// The automatic save offer (extension.md §6.5, D372, D373): the login a page's frame read at its send,
// held in the session host's memory until the page stops asking for a password, then offered by the
// icon's mark and the popup. One at a time; dropped when answered, at a lock, when its tab closes,
// when another replaces it, and after five minutes. Nothing here writes to the vault.

import { type VaultSession, fillablePage } from '@blindvault/vault';

import { type TabsPort, asksPassword } from './fill';
import { type TypedLogin } from './inject';
import { type SaveFrame, type SaveOffer } from './rpc';
import { type HeldOffer, offerOf, typedOf } from './save';

/** How long a login is kept after its send, in ms. */
export const OFFER_MS = 5 * 60_000;
/** How long the page has to stop asking for the password, in ms, from the send or from a load. */
export const LEAVE_MS = 5000;
/** The pause between two looks at the page, in ms. */
export const LOOK_MS = 500;

/** What the offer needs of the browser. */
export interface OfferBrowser extends TabsPort {
  /** Whether the tab is loading a page; rejects for a tab that is gone. */
  loading(tabId: number): Promise<boolean>;
  /** Shows or clears the icon's mark, and opens the popup when `open`: whether it opened. */
  mark(tabId: number, on: boolean, open: boolean): Promise<boolean>;
}

export interface OfferDeps {
  readonly session: () => VaultSession | undefined;
  /** Whether the automatic offer is on: its setting and the permission (§7.1). */
  readonly enabled: () => Promise<boolean>;
  readonly browser: OfferBrowser;
  readonly now: () => number;
}

interface Held {
  readonly tabId: number;
  readonly login: HeldOffer;
  readonly page: { readonly origin: string; readonly host: string };
  /** Sent beside the old password: the page may show its form again, empty, once it took it (D379). */
  readonly changed: boolean;
  readonly ends: number;
  /** The page took it: the popup may show it. */
  offered: boolean;
  /** The popup was asked to open, and none has answered to it yet. */
  opening: boolean;
}

export class AutomaticOffer {
  readonly #deps: OfferDeps;
  #held: Held | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** The open popup is one the offer opened: its own loading is not the user's activity (§6.5). */
  #selfOpened = false;

  constructor(deps: OfferDeps) {
    this.#deps = deps;
  }

  get selfOpened(): boolean {
    return this.#selfOpened;
  }

  /** The page of a frame that may be read now, and the vault its login would go to (§6.5 step 1). */
  async #allowed({ origin, topOrigin }: SaveFrame) {
    const page = fillablePage(origin);
    if (page?.origin !== origin || origin !== topOrigin) return undefined;
    if (!(await this.#deps.enabled())) return undefined;
    const s = this.#deps.session();
    return s?.writable && !s.saveRefused.includes(origin) ? { page, s } : undefined;
  }

  async arm(frame: SaveFrame): Promise<boolean> {
    return (await this.#allowed(frame)) !== undefined;
  }

  /** Takes the login a frame read at its send, checking the same conditions again (step 3). */
  async sent(frame: SaveFrame, read: TypedLogin): Promise<void> {
    const typed = typedOf(read);
    const allowed = typed && (await this.#allowed(frame));
    if (!allowed) return;
    const { origin, host } = allowed.page;
    const made = offerOf(allowed.s.items(), { origin, host }, typed);
    if (made === 'saved') {
      // The same page took a login the vault has: what it sent before is not the one to save.
      if (this.#held?.tabId === frame.tabId) this.drop();
      return;
    }
    this.drop();
    const held: Held = {
      tabId: frame.tabId,
      login: made.held,
      page: { origin, host },
      changed: read.changed,
      ends: this.#deps.now() + OFFER_MS,
      offered: false,
      opening: false,
    };
    this.#held = held;
    this.#timer = setTimeout(() => {
      this.drop();
    }, OFFER_MS);
    void this.#watch(held);
  }

  /**
   * Waits for the page to stop asking for a password, or for a changed one to leave its form empty,
   * then offers; else drops it (step 4).
   */
  async #watch(held: Held): Promise<void> {
    const { browser, now } = this.#deps;
    let until = now() + LEAVE_MS;
    while (this.#held === held) {
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      let asks: Awaited<ReturnType<typeof asksPassword>>;
      try {
        if (await browser.loading(held.tabId)) {
          // The page the login leads to is not there yet: its time runs from its load.
          until = now() + LEAVE_MS;
          continue;
        }
        const url = await browser.url(held.tabId);
        const origin = url === undefined ? undefined : fillablePage(url)?.origin;
        asks = origin === undefined ? undefined : await asksPassword(browser, held.tabId, origin);
      } catch {
        // The tab is gone.
        if (this.#held === held) this.drop();
        return;
      }
      if (this.#held !== held) return;
      if (asks === 'no' || (asks === 'empty' && held.changed)) {
        await this.#offer(held);
        return;
      }
      if (now() >= until) this.drop();
    }
  }

  async #offer(held: Held): Promise<void> {
    held.offered = true;
    held.opening = true;
    this.#selfOpened = true;
    const opened = await this.#mark(held.tabId, true, true);
    if (opened || this.#held !== held) return;
    held.opening = false;
    this.#selfOpened = false;
  }

  #mark(tabId: number, on: boolean, open = false): Promise<boolean> {
    return this.#deps.browser.mark(tabId, on, open).catch(() => false);
  }

  /** The offer the popup shows over `tabId`, and whether it opened that popup, told once (step 6). */
  pending(tabId: number, s: VaultSession): { offer?: SaveOffer; opened: boolean } {
    const held = this.#current();
    if (!held?.offered || held.tabId !== tabId) {
      this.#selfOpened = false;
      return { opened: false };
    }
    const { opening: opened, login, page } = held;
    held.opening = false;
    this.#selfOpened = opened;
    // Read again: the vault may have changed since the send.
    const made = offerOf(s.items(), page, login, login.token);
    if (made === 'saved') {
      this.drop();
      return { opened };
    }
    return { offer: made.offer, opened };
  }

  #current(): Held | undefined {
    if (this.#held && this.#deps.now() >= this.#held.ends) this.drop();
    return this.#held;
  }

  /** The offer `token` names, once the popup could show it. */
  held(token: string): HeldOffer | undefined {
    const held = this.#current();
    return held?.offered && held.login.token === token ? held.login : undefined;
  }

  /** The popup closed: the next one is the user's. The offer stays, for a click on the icon. */
  popupClosed(): void {
    this.#selfOpened = false;
  }

  /** The browser loaded a page in the tab, which clears its mark: it shows again. */
  loaded(tabId: number): void {
    if (this.#held?.offered && this.#held.tabId === tabId) void this.#mark(tabId, true);
  }

  closed(tabId: number): void {
    if (this.#held?.tabId === tabId) this.drop();
  }

  /** Forgets the login and clears the mark. */
  drop(): void {
    const held = this.#held;
    this.#held = undefined;
    clearTimeout(this.#timer);
    if (held?.offered) void this.#mark(held.tabId, false);
  }
}

interface TabsApi {
  tabs: {
    get(tabId: number): Promise<{ status?: string }>;
    onUpdated: {
      addListener(listener: (tabId: number, change: { status?: string }) => void): void;
    };
    onRemoved: { addListener(listener: (tabId: number) => void): void };
  };
}

/** Tells `offer` of the tabs' loads and closings. */
export function watchTabs(offer: AutomaticOffer): void {
  const tabs = (globalThis as { chrome?: Partial<TabsApi> }).chrome?.tabs;
  tabs?.onUpdated.addListener((tabId, change) => {
    if (change.status === 'complete') offer.loaded(tabId);
  });
  tabs?.onRemoved.addListener((tabId) => {
    offer.closed(tabId);
  });
}

/** Whether the browser is loading a page in the tab. */
export async function tabLoading(tabId: number): Promise<boolean> {
  const tabs = (globalThis as { chrome?: Partial<TabsApi> }).chrome?.tabs;
  return (await tabs?.get(tabId))?.status === 'loading';
}
