import { type VaultSession } from '@blindvault/vault';
import {
  type ComponentProps,
  type RefObject,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { type VaultController } from '../app/controller';
import { type Navigation, type Screen, isDetail, isList, isMain } from '../app/nav';
import { SearchIndex } from '../app/search';
import { commandKey, newItemShortcut } from '../app/shortcuts';
import { platform } from '../platform';
import { useMessages } from '../i18n/context';
import { format } from '../i18n/messages';
import {
  Brand,
  Button,
  Notice,
  SharedOriginWarning,
  TitlePlace,
  UpdateDialog,
  UpdateEntry,
  WizardPlace,
} from './components';
import { useLayout } from './hooks';
import { treeItems } from '../app/folders';
import { hex } from '../app/ids';
import { FirstSteps } from './FirstSteps';
import { ItemDetail } from './ItemDetail';
import { ItemEditor } from './ItemEditor';
import { ItemHistory } from './ItemHistory';
import { ItemList } from './ItemList';
import { NoticesScreen, StatusLine, StatusPill } from './Notices';
import { Ready } from './Ready';
import { DevicesScreen, Settings } from './Settings';
import { Sidebar } from './Sidebar';
import { useStorageRefresh } from './StorageState';
import { Icon } from './icons';
import { ToastRegion } from './Toast';

// One set of panes, three shells (overview §13.1, D15, D316): the shells place the panes, the
// sidebar, the headers and the bottom bar, and hold no vault or security logic.

function DetailPane({
  controller,
  session,
  nav,
  onChange,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly onChange: () => void;
}) {
  const m = useMessages();
  // An attachment waiting for its blob checks again each time a sync writes one (attachments.md §7).
  const blobWrites = useSyncExternalStore(controller.subscribe, () => controller.syncBlobs);
  // On a phone the whole screen scrolls, so the editor's bar sticks to it (D254).
  const scrolls = useLayout() !== 'mobile';
  const screen = useSyncExternalStore(nav.subscribe, nav.current);
  const list = useSyncExternalStore(nav.subscribe, nav.list);
  // An empty vault's first steps fill the detail beside its list; a phone's list holds them (D316).
  if (
    !isDetail(screen) &&
    scrolls &&
    list.name === 'vault' &&
    treeItems(session.tree(() => 0)).length === 0
  ) {
    return (
      <section
        aria-label={m.vault.detail}
        className="flex min-w-0 flex-1 justify-center overflow-y-auto"
      >
        <div className="w-full max-w-2xl px-6 py-10">
          <FirstSteps session={session} nav={nav} pane />
        </div>
      </section>
    );
  }
  if (!isDetail(screen)) {
    return (
      <section aria-label={m.vault.detail} className="flex flex-1 items-center justify-center p-4">
        <p className="text-sm text-muted">{m.vault.nothingSelected}</p>
      </section>
    );
  }
  // Keyed by screen and item, so a revealed secret or a draft never carries to another item, and
  // by opening for a new item, so each New item starts from the template picker (D210).
  const key =
    screen.name === 'new'
      ? `new-${String(nav.opening(screen))}`
      : `${screen.name}-${hex(screen.id)}`;
  return (
    <section
      aria-label={m.vault.detail}
      className={`flex min-w-0 flex-1 justify-center ${scrolls ? 'overflow-y-auto' : ''}`}
    >
      {screen.name === 'item' ? (
        <ItemDetail
          key={key}
          session={session}
          id={screen.id}
          nav={nav}
          onChange={onChange}
          blobWrites={blobWrites}
        />
      ) : screen.name === 'history' ? (
        <ItemHistory
          key={key}
          session={session}
          id={screen.id}
          nav={nav}
          onChange={onChange}
          blobWrites={blobWrites}
        />
      ) : (
        <ItemEditor
          key={key}
          session={session}
          {...(screen.name === 'edit' ? { id: screen.id } : {})}
          prefill={screen.name === 'new' ? screen.prefill : undefined}
          nav={nav}
          onChange={onChange}
        />
      )}
    </section>
  );
}

/** A phone's bottom bar shows on every screen but the item editor, and a wizard hides it (D365). */
function tabbed(screen: Screen): boolean {
  return screen.name !== 'new' && screen.name !== 'edit';
}

/**
 * Devices or the Settings index opened as a main destination (D316): no Back above it where Menu or
 * the sidebar leads elsewhere; a page over it keeps its own (D318).
 */
function destinationHome(screen: Screen): boolean {
  return (screen.name === 'devices' || screen.name === 'settings') && !screen.page;
}

/**
 * The header of a tablet and a phone; a desktop has the sidebar instead (D316). A tablet opens the
 * sidebar from Menu and shows the notices or the live sync as a pill. A phone has no bar over the
 * title: a main destination's title shares its line with Lock, and New item on a list; a detail, a
 * Settings page and Notices have Back in its place, with a wizard's Cancel (D245, D254, D365).
 */
function Header({
  controller,
  session,
  nav,
  mobile,
  backTo,
  title,
  wizard,
  lock,
  menu,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly mobile: boolean;
  /** The screen of Settings or Devices Back returns to, named on a phone (D365). */
  readonly backTo: string | undefined;
  /** Where a main destination's title goes on a phone (D365). */
  readonly title: (element: HTMLElement | null) => void;
  /** Where a wizard's Cancel goes on a phone (D254). */
  readonly wizard: (element: HTMLElement | null) => void;
  readonly lock: ComponentProps<'button'>;
  /** A tablet's Menu, which opens the sidebar's drawer. */
  readonly menu: ComponentProps<'button'> & { readonly ref: RefObject<HTMLButtonElement | null> };
}) {
  const m = useMessages();
  const screen = useSyncExternalStore(nav.subscribe, nav.current);
  const back = mobile
    ? isDetail(screen) ||
      screen.name === 'notices' ||
      ((screen.name === 'settings' || screen.name === 'devices') && !!screen.page)
    : isMain(screen) && !destinationHome(screen);
  // Under "Vault ready" a new item would open unseen (D198).
  const adds = isList(screen) && screen.name !== 'trash' && session.writable && !controller.ready;
  const lockButton = (
    <Button variant="secondary" className="ms-auto flex shrink-0 items-center" {...lock}>
      <Icon name="lock" className="me-2" />
      {m.app.lock}
    </Button>
  );
  return (
    <header
      className={`flex items-center gap-2 ${mobile ? 'flex-wrap px-gutter pt-3 pb-2' : 'border-b border-line bg-raised px-5 py-rail'}`}
    >
      {mobile ? null : (
        <Button
          variant="quiet"
          className="flex w-11 shrink-0 items-center justify-center px-0!"
          aria-label={m.shell.menu}
          {...menu}
        >
          <Icon name="menu" className="size-5!" />
        </Button>
      )}
      {back ? (
        <Button
          variant="quiet"
          className={mobile ? '-ms-2 px-2!' : 'shrink-0 ps-2!'}
          aria-label={
            !mobile ? undefined : backTo ? format(m.app.backTo, { name: backTo }) : m.app.back
          }
          onClick={() => {
            nav.back();
          }}
        >
          <Icon name={mobile ? 'arrow-left' : 'chevron-left'} className={mobile ? '' : 'me-1'} />
          {!mobile ? (
            m.app.back
          ) : isDetail(screen) ? null : (
            // The arrow alone leaves a wizard's Cancel its room.
            <span className="ms-2 group-has-[[data-wizard]]:hidden">{backTo ?? m.app.back}</span>
          )}
        </Button>
      ) : null}
      {mobile ? null : <Brand mark={false} />}
      {mobile ? null : <span className="flex-1" />}
      {mobile ? null : <StatusPill controller={controller} session={session} nav={nav} />}
      {mobile ? (
        // Under Cancel and Lock while a wizard is open, where one line has no room for the three.
        <div
          ref={title}
          data-title-place
          className="min-w-0 flex-1 empty:hidden [&>h1]:truncate group-has-[[data-wizard]]:order-last group-has-[[data-wizard]]:basis-full"
        />
      ) : null}
      {mobile ? <span ref={wizard} className="contents" /> : null}
      {/* Lock, shown only while the vault is open, says so on a tablet and a phone (D365). */}
      {lockButton}
      {mobile && adds ? (
        <Button
          className="flex w-11 shrink-0 items-center justify-center px-0!"
          aria-label={m.items.new}
          title={`${m.items.new} (N)`}
          aria-keyshortcuts="N"
          onClick={() => {
            nav.select({ name: 'new' });
          }}
        >
          <Icon name="plus" className="size-5!" />
        </Button>
      ) : null}
    </header>
  );
}

/** A text field types the key instead of taking it as a shortcut. */
function editable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT')
  );
}

export function VaultShell({
  controller,
  session,
  nav,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
}) {
  const layout = useLayout();
  const tablet = layout === 'tablet';
  const mobile = layout === 'mobile';
  const screen = useSyncExternalStore(nav.subscribe, nav.current);
  const [drawer, setDrawer] = useState(false);
  // The session holds the state; a write only asks the panes to read it again.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useSyncExternalStore(controller.subscribe, () => controller.outsideWrites);
  const m = useMessages();
  useStorageRefresh(controller);
  // "Vault ready" stands in for the panes until it is closed (D198).
  const ready = controller.ready;
  const detail = (
    <DetailPane controller={controller} session={session} nav={nav} onChange={refresh} />
  );
  // The search index and query live in memory only, and go with the shell on lock (D132).
  const index = useMemo(() => new SearchIndex(), []);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      index.clear();
    },
    [index],
  );
  useEffect(() => {
    // Ctrl/⌘ + K focuses search; N alone starts a new item (overview §13.1, D197).
    const keys = (e: KeyboardEvent) => {
      // Under "Vault ready" a new item would open unseen (D198).
      if (e.defaultPrevented || controller.ready) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (
        newItemShortcut(e, {
          editing: editable(e.target),
          screen: nav.current(),
          list: nav.list(),
          writable: session.writable,
        })
      ) {
        e.preventDefault();
        nav.select({ name: 'new' });
      }
    };
    window.addEventListener('keydown', keys);
    return () => {
      window.removeEventListener('keydown', keys);
    };
  }, [controller, nav, session]);
  const list = (
    <ItemList
      session={session}
      nav={nav}
      onChange={refresh}
      index={index}
      query={query}
      onQuery={setQuery}
      searchRef={searchRef}
      status={
        mobile && !ready ? (
          <>
            <StatusLine controller={controller} session={session} nav={nav} />
            <UpdateEntry />
          </>
        ) : undefined
      }
    />
  );
  const lock: ComponentProps<'button'> = {
    onClick: () => {
      controller.lock();
    },
    title: `${commandKey(navigator.userAgent)} + Shift + L`,
    'aria-keyshortcuts': 'Control+Shift+L Meta+Shift+L',
  };

  // The tablet drawer closes on any navigation, and when the layout is no longer tablet (D197).
  const [wizardHeader, setWizardHeader] = useState<HTMLElement | null>(null);
  const [titleHeader, setTitleHeader] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setDrawer(false);
  }, [screen, layout]);
  const open = tablet && drawer;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // Opening moves the focus into the drawer; closing returns it to its button.
    if (open) drawerRef.current?.querySelector('button')?.focus();
    else if (wasOpen.current) toggleRef.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // Escape closes the drawer and nothing else.
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(false);
    };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  // One tree for every layout, so a resize remounts nothing (D197): each pane keeps its place and
  // the layout only styles or hides it. A main destination hides the panes without unmounting them.
  const main = isMain(screen);
  // Over a page of Settings or Devices, Back names the one below it (D317, D365).
  const below =
    (screen.name === 'settings' || screen.name === 'devices') && screen.page
      ? nav.below()
      : undefined;
  const backTo =
    below?.name === 'settings'
      ? below.page
        ? m.settings.pages[below.page]
        : m.settings.title
      : below?.name === 'devices'
        ? m.settings.pages.devices
        : undefined;
  // A desktop has no header, so Back sits over the page.
  const backShown = layout === 'desktop' && main && !destinationHome(screen);
  const detailShown = isDetail(screen);
  // Mobile drills down: a list, then the detail; its folders are the list's pill (D254).
  const shown = {
    list: !mobile || !detailShown,
    detail: !mobile || detailShown,
  };
  // Tablet and desktop: the panes fill the frame and each scrolls on its own. Mobile: one pane at
  // a time, scrolled with the status line between the header and the bottom bar.
  const fill = !mobile && (main || !ready);
  const panes = {
    desktop: 'grid min-h-0 grid-cols-[23.25rem_1fr] grid-rows-[minmax(0,1fr)]',
    tablet: 'grid min-h-0 grid-cols-[18rem_1fr] grid-rows-[minmax(0,1fr)]',
    mobile: 'flex flex-col',
  }[layout];
  const listPlace = mobile ? 'flex-1' : 'min-h-0 border-r border-line bg-raised';
  // A main destination: from the left edge, under Back, scrolling on its own beside the sidebar
  // (D317, D318, D365).
  const place = mobile ? 'flex' : 'flex min-h-0 flex-1 overflow-y-auto';
  const body = (
    <>
      {ready && !main ? (
        <Ready controller={controller} session={session} nav={nav} ready={ready} />
      ) : null}
      <div className={`flex-1 ${panes} ${main || ready ? 'hidden' : ''}`} data-testid="panes">
        <div className={`flex min-w-0 flex-col ${listPlace} ${shown.list ? '' : 'hidden'}`}>
          {/* On mobile the whole screen scrolls, so the list's sticky top sticks to it. */}
          <div className={`min-h-0 flex-1 ${mobile ? '' : 'overflow-y-auto'}`}>{list}</div>
        </div>
        <div className={`flex min-w-0 flex-1 ${shown.detail ? '' : 'hidden'}`}>{detail}</div>
      </div>
      {screen.name === 'settings' ? (
        <div className={place}>
          <Settings
            controller={controller}
            session={session}
            nav={nav}
            page={screen.page}
            focus={screen.focus}
          />
        </div>
      ) : screen.name === 'devices' ? (
        <div className={place}>
          <DevicesScreen
            controller={controller}
            session={session}
            nav={nav}
            focus={screen.focus}
            page={screen.page}
          />
        </div>
      ) : screen.name === 'notices' ? (
        <div className={place}>
          <NoticesScreen controller={controller} session={session} nav={nav} />
        </div>
      ) : null}
    </>
  );
  const sidebar = (
    <Sidebar controller={controller} session={session} nav={nav} onChange={refresh} lock={lock} />
  );

  return (
    <ToastRegion>
      <div data-layout={layout} className="flex h-dvh overflow-hidden bg-surface text-fg">
        {layout === 'desktop' ? (
          <aside className="w-62 shrink-0 overflow-y-auto border-r border-line">{sidebar}</aside>
        ) : null}
        {tablet ? (
          <>
            {open ? (
              // Escape and Menu close it too: the backdrop is for the pointer only.
              <div
                aria-hidden="true"
                data-testid="drawer-backdrop"
                className="fixed inset-0 z-10 bg-scrim"
                onClick={() => {
                  setDrawer(false);
                }}
              />
            ) : null}
            <div
              ref={drawerRef}
              id="sidebar-drawer"
              className={`fixed inset-y-0 left-0 z-20 w-72 overflow-y-auto border-r border-line bg-surface shadow-raised ${open ? '' : 'hidden'}`}
            >
              {sidebar}
            </div>
          </>
        ) : null}
        <div className="group flex min-w-0 flex-1 flex-col" data-back={backShown ? '' : undefined}>
          {layout === 'desktop' ? null : (
            <Header
              controller={controller}
              session={session}
              nav={nav}
              mobile={mobile}
              backTo={backTo}
              title={setTitleHeader}
              wizard={setWizardHeader}
              lock={lock}
              menu={{
                ref: toggleRef,
                'aria-expanded': drawer,
                'aria-controls': 'sidebar-drawer',
                onClick: () => {
                  setDrawer(!drawer);
                },
              }}
            />
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="scroller">
            <SharedOriginWarning />
            <UpdateDialog />
            {/* The extension's tab is the session host: closing it locks the vault (D319). */}
            {platform.kind === 'extension' ? (
              <div className="px-gutter pt-3 sm:px-4" data-testid="host-tab-note">
                <div className="w-fit">
                  <Notice icon="puzzle">{m.vault.hostTab}</Notice>
                </div>
              </div>
            ) : null}
            {/* A desktop has no header: a main destination's Back sits above it (D316), naming
                the Settings screen it returns to (D317); Devices and the Settings index have none (D318). */}
            {backShown ? (
              <div className="px-12 pt-4">
                <Button
                  small
                  variant="quiet"
                  className="-ms-3"
                  aria-label={backTo ? format(m.app.backTo, { name: backTo }) : undefined}
                  onClick={() => {
                    nav.back();
                  }}
                >
                  <Icon name={backTo ? 'arrow-left' : 'chevron-left'} className="me-1" />
                  {backTo ?? m.app.back}
                </Button>
              </div>
            ) : null}
            <main className={`flex flex-col ${fill ? 'min-h-0 flex-1' : 'shrink-0'}`}>
              <WizardPlace.Provider value={{ header: mobile ? wizardHeader : null }}>
                <TitlePlace.Provider value={mobile && (main || !ready) ? titleHeader : null}>
                  {body}
                </TitlePlace.Provider>
              </WizardPlace.Provider>
            </main>
          </div>
          {mobile && tabbed(screen) ? (
            // A wizard's screen takes the foot of a phone for its main action (D316). An open item
            // marks the list it came from (D365). The tabs take
            // the whole width, no gap between them, each its label's width and an equal share of the
            // rest, so "Configurações" stays whole and clear of the screen's edge with the system's
            // text at 115 % (D320, D367).
            <footer className="grid grid-cols-[repeat(4,auto)] border-t border-line bg-raised pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] group-has-[[data-wizard]]:hidden">
              {(
                [
                  [
                    'list',
                    m.vault.items,
                    !main && nav.list().name !== 'trash',
                    () => {
                      nav.showList({ name: 'vault' });
                    },
                  ],
                  [
                    'trash-2',
                    m.vault.trash,
                    !main && nav.list().name === 'trash',
                    () => {
                      nav.showList({ name: 'trash' });
                    },
                  ],
                  [
                    'devices',
                    m.settings.pages.devices,
                    screen.name === 'devices',
                    () => {
                      nav.openMain({ name: 'devices' });
                    },
                  ],
                  [
                    'sliders',
                    m.app.settings,
                    screen.name === 'settings',
                    () => {
                      nav.openSettings();
                    },
                  ],
                ] as const
              ).map(([icon, label, current, go]) => (
                <Button
                  key={icon}
                  variant="quiet"
                  className="flex min-w-0 flex-col items-center justify-center gap-1 px-0! text-tab! text-muted aria-[current]:text-accent-text"
                  aria-current={current ? 'page' : undefined}
                  data-testid={icon === 'devices' ? 'nav-devices' : undefined}
                  onClick={go}
                >
                  <Icon name={icon} className="size-5!" />
                  <span className="max-w-full truncate">{label}</span>
                </Button>
              ))}
            </footer>
          ) : null}
        </div>
      </div>
    </ToastRegion>
  );
}
