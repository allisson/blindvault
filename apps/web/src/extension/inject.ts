// The function the session host runs in a page's frames, in the extension's isolated world
// (extension.md §6.1, §6.5, D283, D287, D371, D372): to probe a frame for a sign-in field, then to fill
// one, or to read the login typed in one when the user asks to save it. The browser
// serializes it for `scripting.executeScript`, so it is self-contained: it uses nothing outside its
// own body, and takes and returns plain data.

/** A card's value a fill writes: never its PIN (§6.4, D371). */
export type CardField = 'number' | 'cardholder' | 'expiry' | 'cvv';

/** A card's values, as the vault holds them, the number and the CVV without separators (§6.4). */
export interface CardValues {
  readonly number?: string;
  readonly cardholder?: string;
  /** `YYYY-MM`. */
  readonly expiry?: string;
  readonly cvv?: string;
}

/** An identity's value a fill writes (§6.4, D371). */
export type IdentityField = 'firstName' | 'lastName' | 'email' | 'phone' | 'birthDate' | 'address';

/** An identity's values, as the vault holds them (§6.4). */
export type IdentityValues = Readonly<Partial<Record<IdentityField, string>>>;

/** What a fill by declared fields did: whether it wrote, and those whose value did not fit. */
export interface DeclaredFill {
  readonly wrote: boolean;
  readonly left: readonly (CardField | IdentityField)[];
}

/** What the session host asks of a frame. */
export type InPageOrder =
  | { readonly kind: 'probe' }
  | {
      /** What the user typed, to save it (§6.5, D372). */
      readonly kind: 'read';
      /** The top frame's origin, read from the browser before the probe. */
      readonly origin: string;
    }
  | {
      readonly kind: 'fill';
      /** The top frame's origin, read from the browser before the probe. */
      readonly origin: string;
      readonly username?: string;
      readonly password?: string;
      /** The current one-time code (D371). */
      readonly code?: string;
    }
  | ({
      readonly kind: 'fill-card';
      /** The top frame's origin, the one the user confirmed (D371). */
      readonly origin: string;
    } & CardValues)
  | ({
      readonly kind: 'fill-identity';
      /** The top frame's origin, the one the popup showed (D371). */
      readonly origin: string;
    } & IdentityValues);

/** A frame's sign-in fields, as a probe sees them. */
export interface ProbeResult {
  readonly origin: string;
  /** A password field the fill can use. */
  readonly password: boolean;
  /** That field has the focus. */
  readonly focusedPassword: boolean;
  /** A field declared `one-time-code` that the fill can use (D371). */
  readonly code: boolean;
  /** That field has the focus. */
  readonly focusedCode: boolean;
  /** The focus is on a text, email, telephone or number field, a user name's or a code's (D287, D371). */
  readonly focusedText: boolean;
  /** A field declared for a card's value that the fill can use (§6.4, D371). */
  readonly card: boolean;
  /** One of them has the focus. */
  readonly focusedCard: boolean;
  /** A field declared for an identity's value that the fill can use (§6.4, D371). */
  readonly identity: boolean;
  /** One of them has the focus. */
  readonly focusedIdentity: boolean;
  /** A password field holds a value: whether, never the value (§6.5, D372). */
  readonly typed: boolean;
  /**
   * The page still shows a password field, one disabled while the site answers or shown as text
   * included: the site has not taken the login yet (§6.5, D373).
   */
  readonly asks: boolean;
  /** One of those fields holds a value: whether, never the value (§6.5, D379). */
  readonly holds: boolean;
}

/** The login typed in a frame (§6.5, D372); `userName` is empty when the page has none. */
export interface TypedLogin {
  readonly userName: string;
  readonly password: string;
  /** Another password was typed beside it: the old one, in a form that changes it (D379). */
  readonly changed: boolean;
}

/** What a read found: `unclear` when it cannot tell which password is the new one. */
export type ReadResult = TypedLogin | 'none' | 'unclear' | 'moved';

/** What a fill did: `moved` when the frame left the expected origin since the probe. */
export type FillResult = 'filled' | 'no-target' | 'moved';

/**
 * Runs in the page. A probe reports the frame's fields; a fill writes the values into them, only
 * while `location.origin` is still the expected one, and never submits, clicks or presses a key; a
 * read, under the same check, returns the login typed and changes nothing.
 */
export function inPage(order: InPageOrder): ProbeResult | FillResult | DeclaredFill | ReadResult {
  const TEXT = ['text', 'email', 'tel'];
  const CODE = ['text', 'tel', 'number', 'password'];
  type FormField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

  /** Every input, list and text area of the document and its open shadow roots, in document order. */
  function inputs(): FormField[] {
    const found: FormField[] = [];
    const walk = (root: Document | ShadowRoot) => {
      for (const el of Array.from(root.querySelectorAll('*'))) {
        if (
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement
        ) {
          found.push(el);
        }
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    return found;
  }

  /**
   * Whether the user can see the field: a box of some size, and neither it nor an ancestor, across
   * open shadow roots, fully transparent (E-03). A field outside the viewport is still visible: a
   * sign-in form below the fold is filled.
   */
  function visible(el: FormField): boolean {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    let node: Element | null = el;
    while (node) {
      if (Number(getComputedStyle(node).opacity) === 0) return false;
      node = node.parentElement ?? (node.getRootNode() as Partial<ShadowRoot>).host ?? null;
    }
    return true;
  }

  function shown(el: FormField): boolean {
    return (
      el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && visible(el)
    );
  }

  function usable(el: FormField, readOnly = false): boolean {
    return !el.disabled && (readOnly || !('readOnly' in el && el.readOnly)) && shown(el);
  }

  function autocomplete(el: FormField): string[] {
    return (el.getAttribute('autocomplete') ?? '').trim().toLowerCase().split(/\s+/);
  }

  /** What the field declares: its last token, or the one before `webauthn` (§6.4). */
  function meaning(el: FormField): string {
    const tokens = autocomplete(el);
    if (tokens.at(-1) === 'webauthn') tokens.pop();
    return tokens.at(-1) ?? '';
  }

  /** The focused element, through open shadow roots. */
  function focused(): Element | null {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  const every = inputs();
  const fields = every.filter((el) => usable(el));
  const all = fields.filter((el) => el instanceof HTMLInputElement);
  const active = focused();
  // A field declared for a one-time code takes the code alone, whatever its type, and one declared
  // for a card, such as a security code of type password, takes nothing of a login (D371).
  const isCode = (el: HTMLInputElement) => autocomplete(el).includes('one-time-code');
  const declared = (el: HTMLInputElement) => isCode(el) || meaning(el).startsWith('cc-');
  const codes = all.filter((el) => CODE.includes(el.type) && isCode(el));
  const passwords = all.filter((el) => el.type === 'password' && !declared(el));
  const texts = all.filter((el) => TEXT.includes(el.type) && !declared(el));
  const typed = passwords.filter((el) => el.value !== '');
  // A password the page shows as text.
  const asText = (el: HTMLInputElement) =>
    autocomplete(el).some((token) => token.endsWith('-password'));

  // The password fields the page shows, usable or not.
  const asking = every.filter(
    (el) =>
      el instanceof HTMLInputElement &&
      (el.type === 'password' ? !declared(el) : asText(el)) &&
      shown(el),
  );

  // The focused password field, else the first one not meant for a new password (D287).
  const password =
    passwords.find((el) => el === active) ??
    passwords.find((el) => !autocomplete(el).includes('new-password'));
  const code = codes.find((el) => el === active) ?? codes[0];
  const focusedText = texts.find((el) => el === active);
  const focusedNumber = all.find((el) => el === active && el.type === 'number' && !declared(el));

  const CARD: readonly (readonly [token: string, field: CardField])[] = [
    ['cc-number', 'number'],
    ['cc-name', 'cardholder'],
    ['cc-exp', 'expiry'],
    ['cc-exp-month', 'expiry'],
    ['cc-exp-year', 'expiry'],
    ['cc-csc', 'cvv'],
  ];
  const cards = fields.filter(
    (el) =>
      CARD.some(([token]) => token === meaning(el)) &&
      (el instanceof HTMLSelectElement ||
        CODE.includes(el.type) ||
        (el.type === 'month' && meaning(el) === 'cc-exp')),
  );

  // The address's two forms last: the whole one first, and one line of it only when it is all of it.
  const IDENTITY: readonly (readonly [token: string, ...fields: IdentityField[]])[] = [
    ['name', 'firstName', 'lastName'],
    ['given-name', 'firstName'],
    ['family-name', 'lastName'],
    ['email', 'email'],
    ['tel', 'phone'],
    ['bday', 'birthDate'],
    ['street-address', 'address'],
    ['address-line1', 'address'],
  ];
  const identities = fields.filter(
    (el) =>
      IDENTITY.some(([token]) => token === meaning(el)) &&
      (!(el instanceof HTMLInputElement) ||
        TEXT.includes(el.type) ||
        (el.type === 'date' && meaning(el) === 'bday')),
  );

  if (order.kind === 'probe') {
    return {
      origin: location.origin,
      password: password !== undefined,
      focusedPassword: password !== undefined && password === active,
      code: code !== undefined,
      focusedCode: code !== undefined && code === active,
      focusedText: (focusedText ?? focusedNumber) !== undefined,
      card: cards.length > 0,
      focusedCard: cards.some((el) => el === active),
      identity: identities.length > 0,
      focusedIdentity: identities.some((el) => el === active),
      typed: typed.length > 0,
      asks: asking.length > 0,
      holds: asking.some((el) => el.value !== ''),
    };
  }

  // A navigation between the probe and the fill or the read: write and read nothing.
  if (location.origin !== order.origin) return 'moved';

  /** The user name's field of `field`, among `among`: `autocomplete="username"`, else the last before it. */
  function usernameOf(
    field: HTMLInputElement,
    among: readonly HTMLInputElement[],
  ): HTMLInputElement | undefined {
    const scope = among.filter((el) => (field.form ? el.form === field.form : true));
    const named = scope.find((el) => autocomplete(el).includes('username'));
    if (named) return named;
    const at = every.indexOf(field);
    return scope.filter((el) => every.indexOf(el) < at).pop();
  }

  if (order.kind === 'read') {
    const only = (values: readonly string[]) =>
      new Set(values).size === 1 ? values[0] : undefined;
    const values = typed.map((el) => el.value);
    // Of several, the one declared new, else the one value typed twice: anything else is a guess.
    const value =
      only(values.length === 1 ? values : []) ??
      only(typed.filter((el) => autocomplete(el).includes('new-password')).map((el) => el.value)) ??
      only(values.filter((v) => values.filter((other) => other === v).length === 2));
    const from = typed.find((el) => el.value === value);
    if (value === undefined || !from) return typed.length === 0 ? 'none' : 'unclear';
    const names = every.filter(
      (el): el is HTMLInputElement =>
        el instanceof HTMLInputElement &&
        TEXT.includes(el.type) &&
        el.value !== '' &&
        !declared(el) &&
        !asText(el) &&
        usable(el, true),
    );
    return {
      userName: usernameOf(from, names)?.value ?? '',
      password: value,
      changed: values.some((v) => v !== value),
    };
  }

  function changed(el: FormField): void {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  if (order.kind !== 'fill') {
    const [year = '', month = ''] = (
      (order.kind === 'fill-card' ? order.expiry : undefined) ?? ''
    ).split('-');
    const form = active && 'form' in active ? active.form : null;

    /** The value in the form the field declares, and nothing else about it guessed (§6.4). */
    const valueFor = (el: FormField, token: string, value: string): string => {
      const max = 'maxLength' in el ? el.maxLength : -1;
      if (token === 'cc-exp-month') return month;
      if (token === 'cc-exp-year') return max === 2 ? year.slice(-2) : year;
      if (token !== 'cc-exp') return value;
      // As declared: Firefox and Safari show the type as a text field, which keeps its format.
      if (el.getAttribute('type')?.toLowerCase() === 'month') return value;
      // The year's letters, in the languages that write them so: YYYY, AAAA, JJJJ.
      const letters = /([yaj])\1+\s*$/i.exec(el.getAttribute('placeholder') ?? '')?.[0].trim();
      const long = letters === undefined ? max === 7 : letters.length === 4;
      return `${month}/${long ? year : year.slice(-2)}`;
    };

    /** The one option of a list that is the value, a month or a year compared as a number. */
    const optionFor = (el: HTMLSelectElement, token: string, value: string): number => {
      const same = (text: string) => {
        if (token === 'cc-exp-month') return /^\d{1,2}$/.test(text) && +text === +value;
        if (token === 'cc-exp-year' && /^\d{2}$/.test(text)) return text === value.slice(-2);
        return text === value;
      };
      const found = Array.from(el.options).filter(
        (o) => !o.disabled && (same(o.value.trim()) || same(o.text.trim())),
      );
      return found.length === 1 && found[0] ? found[0].index : -1;
    };

    let wrote = false;
    const left = new Set<CardField | IdentityField>();
    const declared = order.kind === 'fill-card' ? cards : identities;
    const values: CardValues & IdentityValues = order;
    for (const [token, ...names] of order.kind === 'fill-card' ? CARD : IDENTITY) {
      const has = names.filter((name) => values[name] !== undefined);
      const value = has.map((name) => values[name]).join(' ');
      const declaring = declared.filter((el) => meaning(el) === token);
      const el =
        declaring.find((e) => e === active) ??
        declaring.find((e) => form !== null && e.form === form) ??
        declaring[0];
      if (has.length === 0 || !el) continue;
      const text = valueFor(el, token, value);
      if (el instanceof HTMLSelectElement) {
        const index = optionFor(el, token, text);
        if (index < 0) {
          for (const name of has) left.add(name);
          continue;
        }
        Reflect.set(HTMLSelectElement.prototype, 'selectedIndex', index, el);
        changed(el);
      } else {
        const digits = token === 'cc-number' || token === 'cc-csc' || el.type === 'number';
        // A single-line field would run the lines of an address together.
        const lines =
          /[\r\n]/.test(text) && (el instanceof HTMLInputElement || token === 'address-line1');
        if (
          (el.maxLength >= 0 && text.length > el.maxLength) ||
          (digits && !/^\d+$/.test(text)) ||
          lines
        ) {
          for (const name of has) left.add(name);
          continue;
        }
        write(el, text);
      }
      wrote = true;
    }
    return { wrote, left: [...left] };
  }

  /**
   * The code's field: the declared one, else, with no password field, the focused one when it
   * declares digits. A numeric field may ask for a user name made of digits, such as a CPF, so an
   * item with one keeps it unless the field has the code's exact length (D371).
   */
  function codeField(value: string): HTMLInputElement | undefined {
    if (code) return code;
    const el = focusedText ?? focusedNumber;
    if (password || !el || el.type === 'email') return undefined;
    if (autocomplete(el).some((token) => token === 'username' || token === 'email'))
      return undefined;
    if (el.maxLength >= 0) return el.maxLength === value.length ? el : undefined;
    const numeric =
      el.type === 'number' || el.getAttribute('inputmode')?.toLowerCase() === 'numeric';
    const digits = order.kind === 'fill' && /^[\d\s.()/+-]+$/.test(order.username ?? '');
    return numeric && !digits ? el : undefined;
  }

  function write(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    // The prototype's native setter, past any the page defined on the element, so a page's
    // framework sees the change through the events.
    const { prototype } = el instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
    Reflect.set(prototype, 'value', value, el);
    changed(el);
  }

  let wrote = false;
  const otp = order.code === undefined ? undefined : codeField(order.code);
  const user =
    order.username === undefined ? undefined : password ? usernameOf(password, texts) : focusedText;
  if (user && user !== otp && order.username !== undefined) {
    write(user, order.username);
    wrote = true;
  }
  if (password && order.password !== undefined) {
    write(password, order.password);
    wrote = true;
  }
  // A field too short for the code, one box per digit, gets none of it (D371).
  if (
    otp &&
    order.code !== undefined &&
    (otp.maxLength < 0 || otp.maxLength >= order.code.length)
  ) {
    write(otp, order.code);
    wrote = true;
  }
  return wrote ? 'filled' : 'no-target';
}
