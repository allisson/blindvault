// @ts-check
/* global window, inPage */
// The save script (extension.md §6.5, D372, D373): registered only while the automatic offer is on, in
// every frame, in the isolated world. A password field that takes the focus asks the session host
// whether this frame may be read, with no value; then the login is read once, at the send, and handed
// over. Nothing is read while the user types, and nothing is kept. The origin is not its to send: the
// service worker reads it from the browser. `inPage`, the reader "Save this login" uses, comes from
// `save-read.js`, loaded just before. A classic script, shipped as written.

(function install(window, runtime, read) {
  const BUTTON =
    'button:not([type="reset" i]), input:is([type="submit" i], [type="image" i], [type="button" i])';

  /** Whether the session host said this frame may be read at its next send. */
  let armed = false;
  /** @type {any} The password field that took the focus. */
  let field;
  let asked = 0;
  let sends = 0;
  let next = 0;

  /** @param {object} message @returns {Promise<boolean>} Whether the answer is a yes. */
  async function send(message) {
    const id = next++;
    try {
      // Throws at once in a page left open through an update of the extension.
      const a = await runtime.sendMessage({ v: 1, id, ...message });
      return typeof a === 'object' && a !== null && a.v === 1 && a.id === id && a.ok === true;
    } catch {
      return false;
    }
  }

  async function arm() {
    const ask = ++asked;
    const yes = await send({ type: 'save-arm' });
    if (ask === asked) armed = yes;
  }

  /** @returns {{ userName: string, password: string, changed: boolean } | undefined} */
  function login() {
    const found = read({ kind: 'read', origin: window.location.origin });
    return typeof found === 'object' ? found : undefined;
  }

  /** @param {{ userName: string, password: string, changed: boolean } | undefined} typed */
  function sent(typed) {
    if (!armed || !typed) return;
    armed = false;
    sends++;
    const { userName, password, changed } = typed;
    void send({ type: 'save-sent', userName, password, changed });
    // A site may refuse the login and keep its page: the next send is another one.
    void arm();
  }

  /** Only the user's own send, never one the page makes. @param {any} event */
  const byUser = (event) =>
    armed && event.isTrusted === true && window.navigator.userActivation?.isActive === true;

  /** @param {string} type @param {(event: any) => void} listener */
  const listen = (type, listener) => {
    window.addEventListener(type, listener, true);
  };

  listen('focus', (event) => {
    const el = event.composedPath()[0];
    if (el?.localName !== 'input' || el.type !== 'password') return;
    field = el;
    void arm();
  });
  listen('submit', (event) => {
    if (byUser(event)) sent(login());
  });
  listen('keydown', (event) => {
    if (event.key === 'Enter' && event.composedPath()[0] === field && byUser(event)) sent(login());
  });
  listen('click', (event) => {
    if (!byUser(event)) return;
    const button = event.composedPath().find((/** @type {any} */ el) => el.matches?.(BUTTON));
    if (!button || button.form !== field?.form) return;
    const typed = login();
    const before = sends;
    // Known once the click was handled: a button that only shows the password sends nothing, and the
    // form's own submit has already sent it.
    window.setTimeout(() => {
      if (sends === before && field?.type === 'password') sent(typed);
    }, 0);
  });
  // @ts-expect-error -- declared by `save-read.js`, in the same world.
})(window, /** @type {any} */ (globalThis).chrome.runtime, inPage);
