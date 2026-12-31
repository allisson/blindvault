import { RecordType } from '@blindvault/crypto';
import {
  DISPLAY_NAME_MAX,
  type Preferences,
  type RecordKey,
  type VaultSession,
} from '@blindvault/vault';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  ACCENTS,
  type Appearance,
  THEMES,
  currentAppearance,
  setAppearance,
} from '../app/appearance';
import { download, phraseLabel, recordIdPrefix } from '../app/backup-file';
import { devicesOf, eraseAdvice, peerSyncState, rejectedPeersOf } from '../app/devices';
import { folderNameOf } from '../app/folders';
import { datedYear, dayTime, shortDate } from '../app/short-date';
import {
  type DevicesFocus,
  type Navigation,
  type SettingsFocus,
  type SettingsPage,
} from '../app/nav';
import {
  type BackupExport,
  type ExportAuth,
  type PasskeySetup,
  type PhraseCheck,
  type VaultController,
} from '../app/controller';
import { type KeystoreStatus } from '../app/keystore';
import { type SiteFeature, browserSiteSwitch } from '../extension/passkey-browser';
import { fillShortcut, shortcutKeys } from '../extension/popup-client';
import { useLanguage } from '../i18n/context';
import { LANGUAGES, type Language, type Messages, format } from '../i18n/messages';
import { platform } from '../platform';
import type { Platform } from '../platform/platform';
import { AboutBuild } from './About';
import {
  Alert,
  Badge,
  Button,
  CardMark,
  ConfirmDialog,
  describedBy,
  Field,
  INPUT,
  MainTitle,
  Notice,
  Overflow,
  PAGE,
  SCREEN_TITLE,
  TARGET,
  TextArea,
  Tile,
} from './components';
import { EraseVault } from './EraseVault';
import { ExportPassword } from './ExportPassword';
import { ImportItems } from './ImportItems';
import { MergeBackup } from './MergeBackup';
import { NewPassword } from './NewPassword';
import { MeshResult, RelayPage } from './AutomaticSync';
import { InviteDevice, OpenStun, ReadmitDevice, StunPage } from './Pairing';
import { SyncDevice } from './Sync';
import { PasswordHealth } from './PasswordHealth';
import { Recovery, useRecovery } from './Recovery';
import { RefoundVault } from './RefoundVault';
import {
  OpenBackup,
  RegenerateCard,
  RegeneratePhrase,
  focusBackup,
  useOpenBackup,
} from './RegeneratePhrase';
import { Icon, type IconName } from './icons';
import { keystoreError } from './keystore';
import { DeviceStorage, bytes } from './StorageState';

/** The index's groups, in order (D252). */
const GROUPS: readonly (readonly [
  keyof Messages['settings']['groups'],
  readonly SettingsPage[],
])[] = [
  ['preferences', ['appearance', 'language', 'locking']],
  ['security', ['password', 'passkey', 'sitePasskeys', 'saveLogins', 'recovery', 'health']],
  ['data', ['copies', 'backup', 'merge', 'import', 'storage']],
  ['danger', ['refound', 'erase']],
  ['about', ['about']],
];

const PAGE_ICON: Readonly<Record<SettingsPage, IconName>> = {
  appearance: 'eye',
  language: 'globe',
  locking: 'clock',
  password: 'key-round',
  passkey: 'fingerprint',
  sitePasskeys: 'app-window',
  saveLogins: 'key',
  recovery: 'shield-check',
  regenerate: 'refresh-cw',
  copies: 'history',
  health: 'check',
  backup: 'upload',
  merge: 'refresh-cw',
  import: 'download',
  storage: 'devices',
  risk: 'triangle-alert',
  refound: 'history',
  erase: 'trash-2',
  about: 'info',
};

/** A page's content, grouped in a card (D315). */
const CARD = 'flex flex-col gap-4 rounded-card border border-line bg-raised p-4';

/** The pages that lay out their own cards, under the page's heading (D317). */
const BARE: ReadonlySet<SettingsPage> = new Set([
  'appearance',
  'language',
  'locking',
  'passkey',
  'sitePasskeys',
  'saveLogins',
  'recovery',
  'regenerate',
  'copies',
  'health',
  'backup',
  'merge',
  'import',
  'storage',
  'risk',
  'refound',
  'about',
]);

const LANGUAGE_NAME: Readonly<Record<Language, string>> = {
  en: 'English',
  'pt-BR': 'Português',
};

/** The page's title: on Android, the unlock passkey's page is biometric unlock's (android.md §5). */
function pageTitle(m: Messages, page: SettingsPage, keystore: boolean): string {
  return page === 'passkey' && keystore ? m.keystore.title : m.settings.pages[page];
}

/** Settings › Passkeys and Save logins exist only in the extension, which works on sites (§6.5, §7.1). */
function shown(page: SettingsPage): boolean {
  return !['sitePasskeys', 'saveLogins'].includes(page) || import.meta.env.MODE === 'extension';
}

/**
 * Whether to warn that the app hidden by the browser's save dialog locks the vault mid-export: with
 * the immediate hidden-app lock, not in the Android app, whose picker does not lock it (D294, D298).
 */
export function warnsHiddenExport(kind: Platform['kind'], hiddenLockSeconds: number): boolean {
  return hiddenLockSeconds === 0 && kind !== 'android';
}

/**
 * Settings (D252, D317): an index of pages in groups, each row with its current value where one
 * helps; a row opens its page in place of the index, and back returns to it.
 */
export function Settings({
  controller,
  session,
  nav,
  page,
  focus,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly page?: SettingsPage | undefined;
  /**
   * Opened from the backup reminder (D188), "Vault ready" (D198) or the clock notice (D221): where
   * the cursor goes on `page`.
   */
  readonly focus?: SettingsFocus | undefined;
}) {
  const openBackup = useCallback(() => {
    nav.openSettings('backup');
  }, [nav]);
  return (
    <OpenBackup.Provider value={openBackup}>
      {page ? (
        <SettingsPageView
          key={page}
          controller={controller}
          session={session}
          nav={nav}
          page={page}
          focus={focus}
        />
      ) : (
        <SettingsIndex controller={controller} session={session} nav={nav} />
      )}
    </OpenBackup.Provider>
  );
}

function SettingsIndex({
  controller,
  session,
  nav,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
}) {
  const { messages: m, language } = useLanguage();
  const s = m.settings;
  // The Android app: the unlock passkey's row is biometric unlock's (android.md §5).
  const keystore = controller.keystoreSupported;
  const storage = useSyncExternalStore(controller.storage.subscribe, controller.storage.getState);
  const usage = storage?.usage ?? null;
  const last = session.lastBackupAt;
  const appearance = currentAppearance();
  const recovery = useRecovery(controller, session);
  const hint: Partial<Record<SettingsPage, string | undefined>> = {
    appearance: `${s.themes[appearance.theme]}, ${s.accents[appearance.accent]}`,
    language: LANGUAGE_NAME[language],
    locking: format(s.hintMinutes, { n: String(session.preferences.autoLockMinutes) }),
    passkey: keystore
      ? session.keystoreSetUp
        ? s.hintOn
        : s.hintOff
      : session.passkeyCredentialId !== undefined
        ? s.hintPasskeyOn
        : s.hintPasskeyOff,
    recovery: session.recovery
      ? format(s.hintCreated, { date: shortDate(language, session.recovery.phraseCreatedAt) })
      : undefined,
    copies: m.recovery.headline[recovery.headline],
    backup: last === undefined ? s.hintNever : shortDate(language, last),
    storage: usage === null ? undefined : bytes(language, usage),
  };
  return (
    <div className={`@container flex w-full max-w-5xl flex-col gap-6 ${PAGE}`}>
      <MainTitle>
        <h1 className={SCREEN_TITLE}>{s.title}</h1>
      </MainTitle>
      {/* Two columns where there is room, read in rows (D317). */}
      <div className="grid items-start gap-6 @2xl:grid-cols-2">
        {GROUPS.map(([group, pages]) => (
          <SettingsGroup key={group} title={s.groups[group]}>
            {pages.filter(shown).map((page) => (
              // The line between rows stops at the card's padding (D365).
              <li
                key={page}
                className="not-first:before:mx-4 not-first:before:block not-first:before:border-t not-first:before:border-line"
              >
                <button
                  type="button"
                  className={`${TARGET} flex w-full items-center gap-3 px-4 py-[0.6875rem] text-start hover:bg-subtle ${group === 'danger' ? 'text-danger' : ''}`}
                  onClick={() => {
                    // Both rows of the Risk zone open its page, at the row's card (D317).
                    nav.open(
                      page === 'refound' || page === 'erase'
                        ? { name: 'settings', page: 'risk', focus: page }
                        : { name: 'settings', page },
                    );
                  }}
                  data-testid={`settings-${page}`}
                >
                  <Icon name={PAGE_ICON[page]} />
                  {/* A value that does not fit beside the label goes under it, whole (D318). */}
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
                    <span className="font-[550]">{pageTitle(m, page, keystore)}</span>
                    {hint[page] ? (
                      <span
                        className={`min-w-0 text-sm break-words ${page === 'backup' && last === undefined ? 'text-danger' : 'text-muted'}`}
                      >
                        {hint[page]}
                      </span>
                    ) : null}
                  </span>
                  <Icon name="chevron-right" />
                </button>
              </li>
            ))}
          </SettingsGroup>
        ))}
      </div>
    </div>
  );
}

function SettingsGroup({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    // min-w-0: a grid item, which a row's value would otherwise widen past the screen (D317).
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h2 id={id} className="px-1 text-sm font-semibold text-muted">
        {title}
      </h2>
      <ul className="overflow-hidden rounded-card border border-line bg-raised">{children}</ul>
    </section>
  );
}

/**
 * One page of Settings, under its heading and a line on what it does (D317). Opened without a
 * focus, the heading takes the cursor.
 */
function SettingsPageView({
  controller,
  session,
  nav,
  page,
  focus,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly page: SettingsPage;
  readonly focus: SettingsFocus | undefined;
}) {
  const { messages: m, language, setLanguage } = useLanguage();
  const languageLabel = useId();
  useEffect(() => {
    if (focus === 'backup') focusBackup();
    // The passkey page shows once support is known: it focuses itself.
    else if (focus === 'recovery') focusPage();
    else if (focus === 'refound' || focus === 'erase') focusCard(focus);
    else if (focus !== 'passkey') focusHeading();
  }, [focus]);
  const leave = () => {
    nav.back();
  };
  const content: Record<SettingsPage, () => ReactNode> = {
    appearance: () => <AppearanceSettings />,
    language: () => (
      <label className="flex max-w-md flex-col gap-1 text-label">
        <span id={languageLabel}>{m.settings.language}</span>
        <select
          className={INPUT}
          aria-describedby={describedBy(platform.kind, languageLabel)}
          value={language}
          onChange={(e) => {
            const next = LANGUAGES.find((l) => l === e.target.value);
            if (next) setLanguage(next);
          }}
        >
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAME[l]}
            </option>
          ))}
        </select>
      </label>
    ),
    locking: () => <LockSettings controller={controller} preferences={session.preferences} />,
    password: () => <ChangePassword controller={controller} />,
    passkey: () =>
      controller.keystoreSupported ? (
        <KeystoreSettings controller={controller} session={session} focus={focus === 'passkey'} />
      ) : (
        <PasskeySettings controller={controller} session={session} focus={focus === 'passkey'} />
      ),
    sitePasskeys: () => <SitePasskeySettings />,
    saveLogins: () => <SaveLoginSettings session={session} />,
    recovery: () => <RecoveryPhraseSettings controller={controller} session={session} nav={nav} />,
    regenerate: () => (
      <RegeneratePhrase controller={controller} session={session} onClose={leave} />
    ),
    copies: () => <Recovery controller={controller} session={session} nav={nav} />,
    health: () => <PasswordHealth controller={controller} session={session} nav={nav} />,
    backup: () => <BackupSettings controller={controller} session={session} nav={nav} />,
    merge: () => <MergeBackup controller={controller} session={session} onClose={leave} />,
    import: () => <ImportItems controller={controller} session={session} onClose={leave} />,
    storage: () => <DeviceStorage controller={controller} session={session} />,
    risk: () => <RiskZone session={session} nav={nav} />,
    refound: () => (
      <RefoundVault controller={controller} session={session} nav={nav} onClose={leave} />
    ),
    erase: () => <EraseSettings controller={controller} session={session} onClose={leave} />,
    about: () => <AboutBuild />,
  };
  const intro: Partial<Record<SettingsPage, string>> = {
    locking: m.settings.lockingIntro,
    password: m.settings.passwordIntro,
    copies: m.recovery.intro,
    backup: m.settings.backupIntro,
    merge: m.merge.intro,
    import: m.import.intro,
    passkey: controller.keystoreSupported ? m.keystore.intro : m.settings.passkeyIntro,
    sitePasskeys: m.settings.sitePasskeysIntro,
    saveLogins: m.settings.saveLoginsIntro,
  };
  return (
    // Recovery lays its cards out in columns (D361); the other pages keep a reading width.
    <div
      className={`flex w-full flex-col gap-6 ${PAGE} ${page === 'copies' ? 'max-w-5xl' : 'max-w-[51rem]'}`}
      data-settings-page={page}
    >
      <div className="flex flex-col gap-2">
        <h1 tabIndex={-1} className={SCREEN_TITLE}>
          {pageTitle(m, page, controller.keystoreSupported)}
        </h1>
        {intro[page] ? (
          <p className="text-action" data-page-intro>
            {intro[page]}
          </p>
        ) : null}
      </div>
      {BARE.has(page) ? content[page]() : <div className={CARD}>{content[page]()}</div>}
    </div>
  );
}

/**
 * Devices, a main destination of its own (D316): the device list, or a page over it. Opened with a focus, the pairing or the re-admission starts open
 * with the cursor in it (D234). It keeps the Settings page's mark, so a wizard opens on a screen of
 * its own (D254).
 */
export function DevicesScreen({
  controller,
  session,
  nav,
  focus,
  page,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  readonly focus: DevicesFocus | undefined;
  readonly page?: 'retired' | 'stun' | 'relay' | undefined;
}) {
  // "Make a backup now" in a sync's result leads to Settings' Backup page, as it does in Settings.
  const openBackup = useCallback(() => {
    nav.openSettings('backup');
  }, [nav]);
  // The connection options' STUN servers: a page over Devices (D316).
  const openStun = useCallback(() => {
    nav.open({ name: 'devices', page: 'stun' });
  }, [nav]);
  useEffect(() => {
    if (focus === 'pair') focusField('invite-password');
    else if (focus === 'readmit') focusField('readmission-first');
    else focusHeading();
  }, [focus, page]);
  return (
    <OpenBackup.Provider value={openBackup}>
      {page === 'retired' ? (
        <RetiredDevices controller={controller} session={session} />
      ) : page === 'relay' ? (
        <div className={`flex w-full max-w-[51rem] flex-col ${PAGE}`} data-settings-page="relay">
          <RelayPage
            controller={controller}
            onDone={() => {
              nav.back();
            }}
          />
        </div>
      ) : page === 'stun' ? (
        <div className={`flex w-full max-w-[51rem] flex-col ${PAGE}`} data-settings-page="stun">
          <StunPage
            heading="h1"
            onDone={() => {
              nav.back();
            }}
          />
        </div>
      ) : (
        <div
          className={`flex w-full max-w-5xl flex-col gap-6 ${PAGE}`}
          data-settings-page="devices"
        >
          <OpenStun.Provider value={openStun}>
            <DeviceSettings controller={controller} session={session} nav={nav} open={focus} />
          </OpenStun.Provider>
        </div>
      )}
    </OpenBackup.Provider>
  );
}

/** A choice of the Appearance page: a card holding a radio, marked while chosen (D317). */
const CHOICE =
  'flex cursor-pointer flex-col gap-2 rounded-card border border-line bg-raised p-3 text-copy font-semibold has-checked:border-accent has-checked:ring-1 has-checked:ring-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus';

/** A theme's look in small: its ground, a raised card and a line of the accent (D317). */
function ThemePreview({
  theme,
  accent,
}: {
  readonly theme: Appearance['theme'];
  readonly accent: Appearance['accent'];
}) {
  const halves = theme === 'system' ? (['light', 'dark'] as const) : [theme];
  return (
    <span
      aria-hidden="true"
      className="flex h-16 overflow-hidden rounded-control border border-line"
    >
      {halves.map((half) => (
        <span
          key={half}
          data-theme={half}
          data-accent={accent}
          className="flex flex-1 bg-surface p-2"
        >
          <span className="flex flex-1 flex-col gap-2 rounded-control bg-raised p-2">
            <span className="h-1.5 w-3/4 rounded-full bg-muted" />
            <span className="h-1.5 w-1/3 rounded-full bg-accent" />
          </span>
        </span>
      ))}
    </span>
  );
}

/** Theme and accent (D231): applied at once and kept for the installation, never synchronized. */
function AppearanceSettings() {
  const m = useLanguage().messages;
  const [appearance, setState] = useState(currentAppearance);
  const choose = (next: Appearance) => {
    setAppearance(next);
    setState(next);
  };
  return (
    <section className="flex flex-col gap-6" data-section="appearance">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 font-semibold">{m.settings.theme}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {THEMES.map((theme) => (
            <label key={theme} className={CHOICE}>
              <input
                type="radio"
                className="sr-only"
                aria-label={m.settings.themes[theme]}
                name="appearance-theme"
                checked={appearance.theme === theme}
                onChange={() => {
                  choose({ ...appearance, theme });
                }}
              />
              <ThemePreview theme={theme} accent={appearance.accent} />
              {m.settings.themes[theme]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 font-semibold">{m.settings.accent}</legend>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {ACCENTS.map((accent) => (
            <label key={accent} className={`${CHOICE} items-center text-center`}>
              <input
                type="radio"
                className="sr-only"
                aria-label={m.settings.accents[accent]}
                name="appearance-accent"
                checked={appearance.accent === accent}
                onChange={() => {
                  choose({ ...appearance, accent });
                }}
              />
              {/* Scoped by `data-accent`, the swatch shows its own accent in the current theme. */}
              <span
                aria-hidden="true"
                data-accent={accent}
                data-testid="accent-swatch"
                className="size-8 rounded-full bg-accent"
              />
              {m.settings.accents[accent]}
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  );
}

function ChangePassword({ controller }: { readonly controller: VaultController }) {
  const m = useLanguage().messages;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'wrong'>('idle');
  const [form, setForm] = useState(0);
  const onChange = useCallback((p: string | null) => {
    setNext(p);
  }, []);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!next) return;
        setState('working');
        void controller.changePassword(current, next).then((outcome) => {
          setCurrent('');
          if (outcome === 'ok') {
            setState('done');
            setForm((f) => f + 1);
          } else if (outcome === 'wrong-password') {
            setState('wrong');
          } else {
            // Locked meanwhile: this screen is gone, and nothing changed.
            setState('idle');
          }
        });
      }}
    >
      <Field
        label={m.settings.current}
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => {
          setCurrent(e.target.value);
          setState('idle');
        }}
        error={state === 'wrong' ? m.settings.wrong : undefined}
        data-testid="current-password"
      />
      <NewPassword
        key={form}
        label={m.settings.next}
        confirmLabel={m.settings.confirm}
        onChange={onChange}
      />
      <Button
        type="submit"
        className="self-start"
        disabled={current === '' || !next || state === 'working'}
      >
        {state === 'working' ? m.settings.changing : m.settings.change}
      </Button>
      {state === 'done' ? <p role="status">{m.settings.changed}</p> : null}
    </form>
  );
}

function LockSettings({
  controller,
  preferences,
}: {
  readonly controller: VaultController;
  readonly preferences: Preferences;
}) {
  const m = useLanguage().messages;
  const [values, setValues] = useState(() => ({
    autoLockMinutes: String(preferences.autoLockMinutes),
    hiddenLockSeconds: String(preferences.hiddenLockSeconds),
    clipboardClearSeconds: String(preferences.clipboardClearSeconds),
  }));
  const [state, setState] = useState<'idle' | 'saved' | 'invalid'>('idle');
  const field = (
    key: keyof typeof values,
    label: string,
    unit: string,
    min: number,
    max: number,
  ) => (
    <Field
      label={label}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={1}
      value={values[key]}
      onChange={(e) => {
        setValues({ ...values, [key]: e.target.value });
        setState('idle');
      }}
      after={
        <>
          <span className="flex-1">{unit}</span>
          <span className="text-sm whitespace-nowrap">
            {format(m.settings.range, { min: String(min), max: String(max) })}
          </span>
        </>
      }
      data-testid={key}
    />
  );
  const rule = 'border-t border-line pt-4';
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        // Refused, never clamped (D151).
        controller
          .setPreferences({
            autoLockMinutes: Number(values.autoLockMinutes),
            hiddenLockSeconds: Number(values.hiddenLockSeconds),
            clipboardClearSeconds: Number(values.clipboardClearSeconds),
          })
          .then(
            () => {
              setState('saved');
            },
            () => {
              setState('invalid');
            },
          );
      }}
    >
      <div className={CARD}>
        {field('autoLockMinutes', m.settings.autoLock, m.settings.minutes, 1, 60)}
        <div className={`flex flex-col gap-2 ${rule}`}>
          {field('hiddenLockSeconds', m.settings.hiddenLock, m.settings.seconds, 0, 900)}
          {/* A lock ends an open pairing and an open sync (D93, D225); at 0 hiding the app locks at once. */}
          <p className="text-sm text-muted" data-testid="hidden-lock-hint">
            {m.settings.hiddenLockHint}
          </p>
          {values.hiddenLockSeconds === '0' ? (
            <p className="text-sm text-muted">{m.settings.hiddenImmediate}</p>
          ) : null}
        </div>
        <div className={rule}>
          {field('clipboardClearSeconds', m.settings.clipboard, m.settings.seconds, 10, 120)}
        </div>
      </div>
      <Button type="submit" className="self-start">
        {m.settings.save}
      </Button>
      {state === 'saved' ? <p role="status">{m.settings.saved}</p> : null}
      {state === 'invalid' ? (
        <p role="alert" className="text-copy text-danger">
          {m.settings.outOfRange}
        </p>
      ) : null}
    </form>
  );
}

type PasskeyState =
  | { readonly kind: 'idle' | 'working' | 'removed' | 'removed-by-hand' }
  | { readonly kind: 'done'; readonly backupEligible: boolean }
  | { readonly kind: Exclude<PasskeySetup['kind'], 'ok'> };

/**
 * Passkey unlock (§5.5): says what then protects a lost device (D75) and, for a synced passkey,
 * what it then depends on (D84). Setup asks for the local password (D172).
 */
/**
 * The Risk zone (D317): a card for Re-found the vault and one for Erase from this device, each
 * opening its flow on a page over this one.
 */
function RiskZone({ session, nav }: { readonly session: VaultSession; readonly nav: Navigation }) {
  const m = useLanguage().messages;
  const r = m.refound;
  const refound = useId();
  const erase = useId();
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby={refound}
        className="flex flex-col gap-4 rounded-card border border-danger bg-raised p-4"
        data-testid="risk-refound"
      >
        <h2 id={refound} tabIndex={-1} className="text-heading">
          {m.settings.pages.refound}
        </h2>
        <p className="text-copy">{r.intro}</p>
        <div className="flex flex-col gap-1 rounded-control bg-subtle p-4 text-copy">
          <h3 className="text-heading">{r.before}</h3>
          <p>{session.retired ? r.warnRetired : r.warnSync}</p>
        </div>
        <Button
          variant="secondary"
          className="self-start text-danger-text!"
          data-testid="refound-start"
          onClick={() => {
            nav.open({ name: 'settings', page: 'refound' });
          }}
        >
          {r.start}
        </Button>
      </section>
      <section aria-labelledby={erase} className={CARD} data-testid="risk-erase">
        <h2 id={erase} tabIndex={-1} className="text-heading">
          {m.settings.pages.erase}
        </h2>
        <p className="text-copy">{m.erase.intro}</p>
        <Button
          variant="secondary"
          className="self-start text-danger-text!"
          data-testid="erase-start"
          onClick={() => {
            nav.open({ name: 'settings', page: 'erase' });
          }}
        >
          <Icon name="trash-2" className="me-2" />
          {m.erase.choose}
        </Button>
      </section>
    </div>
  );
}

/** Erase, while unlocked: it names this device's Device record (§7, D41, D205). */
function EraseSettings({
  controller,
  session,
  onClose,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  /** Leaves the page: Cancel. */
  readonly onClose: () => void;
}) {
  const openBackup = useOpenBackup();
  return (
    <section className="flex flex-col gap-4" data-section="erase">
      <EraseVault
        controller={controller}
        advice={eraseAdvice(devicesOf(session))}
        onBackup={openBackup}
        onCancel={onClose}
      />
    </section>
  );
}

/** The open page's heading takes the cursor, as a new screen (D252). */
function focusHeading(): void {
  document.querySelector<HTMLElement>('[data-title-place] h1, [data-settings-page] h1')?.focus();
  // On a phone the title may be in the fixed header (D365), so its focus does not scroll the page.
  document.querySelector('[data-testid="scroller"]')?.scrollTo(0, 0);
}

/** Puts the cursor on a Risk zone card's heading, the card of the row chosen (D317). */
function focusCard(card: 'refound' | 'erase'): void {
  const heading = document.querySelector<HTMLElement>(`[data-testid="risk-${card}"] h2`);
  heading?.scrollIntoView({ block: 'center' });
  heading?.focus();
}

/** Puts the cursor in the open page's first field, or on its heading (D198, D252). */
function focusPage(): void {
  const page = document.querySelector('[data-settings-page]');
  const target = page?.querySelector<HTMLElement>('input, textarea') ?? page?.querySelector('h1');
  target?.scrollIntoView({ block: 'center' });
  target?.focus();
}

/**
 * The pairing or re-admission "Vault ready" opened: its first control, a card's radio for a card,
 * or Devices if blocked.
 */
function focusField(testId: string): void {
  const found = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const target = found?.querySelector<HTMLElement>('input') ?? found;
  if (!target) {
    focusPage();
    return;
  }
  target.scrollIntoView({ block: 'center' });
  target.focus();
}

function PasskeySettings({
  controller,
  session,
  focus,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly focus: boolean;
}) {
  const m = useLanguage().messages;
  const [supported, setSupported] = useState<boolean>();
  const [password, setPassword] = useState('');
  const [state, setState] = useState<PasskeyState>({ kind: 'idle' });
  useEffect(() => {
    let live = true;
    void controller.passkeysSupported().then((s) => {
      if (live) setSupported(s);
    });
    return () => {
      live = false;
    };
  }, [controller]);
  useEffect(() => {
    if (focus && supported !== undefined) focusPage();
  }, [focus, supported]);
  if (supported === undefined) return null;
  const on = session.passkeyCredentialId !== undefined;
  const error = {
    'wrong-password': m.settings.wrong,
    cancelled: m.settings.passkeyCancelled,
    'no-user-verification': m.settings.passkeyNoVerification,
    unavailable: m.settings.passkeyUnavailable,
  };
  return (
    <section className="flex flex-col gap-4" data-section="passkey">
      {!supported && !on ? (
        <p className="text-sm text-muted">{m.settings.passkeyUnsupported}</p>
      ) : null}
      {state.kind === 'done' ? <p role="status">{m.settings.passkeyDone}</p> : null}
      {state.kind === 'done' && state.backupEligible ? (
        <Notice>
          <span data-testid="passkey-synced">{m.settings.passkeySynced}</span>
        </Notice>
      ) : null}
      {state.kind === 'removed' ? <p role="status">{m.settings.passkeyRemoved}</p> : null}
      {state.kind === 'removed-by-hand' ? (
        <p role="status">{m.settings.passkeyRemovedByHand}</p>
      ) : null}
      {on ? (
        <div className={CARD}>
          <p className="text-copy">{m.settings.passkeyOn}</p>
          <Button
            small
            variant="quiet"
            className="self-start"
            disabled={state.kind === 'working'}
            onClick={() => {
              setState({ kind: 'working' });
              void controller.removePasskey().then((outcome) => {
                setState({ kind: outcome === 'forgotten' ? 'removed' : 'removed-by-hand' });
              });
            }}
          >
            {m.settings.passkeyRemove}
          </Button>
        </div>
      ) : null}
      {!on && supported ? (
        <Notice tone="warning" icon="triangle-alert">
          {m.settings.passkeyLostDevice}
        </Notice>
      ) : null}
      {!on && supported ? (
        <form
          className={CARD}
          onSubmit={(e) => {
            e.preventDefault();
            setState({ kind: 'working' });
            // Called in the submit itself: WebAuthn needs the user activation.
            void controller.setUpPasskey(password).then((outcome) => {
              setPassword('');
              setState(
                outcome.kind === 'ok'
                  ? { kind: 'done', backupEligible: outcome.backupEligible }
                  : { kind: outcome.kind },
              );
            });
          }}
        >
          <Field
            label={m.settings.passkeyPassword}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setState({ kind: 'idle' });
            }}
            error={state.kind in error ? error[state.kind as keyof typeof error] : undefined}
            data-testid="passkey-password"
          />
          <Button
            type="submit"
            className="flex items-center self-start"
            disabled={password === '' || state.kind === 'working'}
          >
            <Icon name="fingerprint" className="me-2" />
            {state.kind === 'working' ? m.settings.passkeySettingUp : m.settings.passkeySetUp}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

type KeystoreState =
  | { readonly kind: 'idle' | 'working' | 'done' | 'removed' }
  | { readonly kind: 'wrong-password' | 'cancelled' | 'unavailable' | 'locked' };

/**
 * Biometric unlock, the Keystore KEK (android.md §5, D172, D292): set up with the current local
 * password, offered only with a strong biometric enrolled, removed with nothing more asked. Shows
 * where the key lives, as the shell reads it.
 */
function KeystoreSettings({
  controller,
  session,
  focus,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly focus: boolean;
}) {
  const m = useLanguage().messages;
  const k = m.keystore;
  const on = session.keystoreSetUp;
  const [status, setStatus] = useState<KeystoreStatus>();
  const [password, setPassword] = useState('');
  const [state, setState] = useState<KeystoreState>({ kind: 'idle' });
  useEffect(() => {
    let live = true;
    void controller.keystoreStatus().then((s) => {
      if (live) setStatus(s ?? { available: false });
    });
    return () => {
      live = false;
    };
  }, [controller, on]);
  useEffect(() => {
    if (focus && status !== undefined) focusPage();
  }, [focus, status]);
  if (status === undefined) return null;
  const error = {
    'wrong-password': m.settings.wrong,
    cancelled: k.setupCancelled,
    locked: k.setupCancelled,
    unavailable: k.noBiometric,
  };
  return (
    <section className="flex flex-col gap-4" data-section="passkey">
      {state.kind === 'done' ? <p role="status">{k.done}</p> : null}
      {state.kind === 'removed' ? <p role="status">{k.removed}</p> : null}
      {on ? (
        <div className={CARD}>
          <p className="text-copy">{k.on}</p>
          {status.strongBox === undefined ? null : (
            <p className="text-sm text-muted" data-testid="keystore-holder">
              {status.strongBox ? k.strongBox : k.tee}
            </p>
          )}
          <Button
            small
            variant="quiet"
            className="self-start"
            disabled={state.kind === 'working'}
            onClick={() => {
              setState({ kind: 'working' });
              void controller.removeKeystore().then(() => {
                setState({ kind: 'removed' });
              });
            }}
          >
            {k.remove}
          </Button>
        </div>
      ) : null}
      {!on && !status.available ? <p className="text-sm text-muted">{k.noBiometric}</p> : null}
      {!on && status.available ? (
        <Notice tone="warning" icon="triangle-alert">
          {k.lostDevice}
        </Notice>
      ) : null}
      {!on && status.available ? (
        <form
          className={CARD}
          onSubmit={(e) => {
            e.preventDefault();
            setState({ kind: 'working' });
            void controller.setUpKeystore(password).then((outcome) => {
              setPassword('');
              setState({ kind: outcome.kind === 'ok' ? 'done' : outcome.kind });
            });
          }}
        >
          <Field
            label={k.password}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setState({ kind: 'idle' });
            }}
            error={state.kind in error ? error[state.kind as keyof typeof error] : undefined}
            data-testid="keystore-password"
          />
          <Button
            type="submit"
            className="flex items-center self-start"
            disabled={password === '' || state.kind === 'working'}
          >
            <Icon name="fingerprint" className="me-2" />
            {state.kind === 'working' ? k.settingUp : k.setUp}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

/**
 * One switch over the access to sites (extension.md §7.1, D372), off by default. Turning it on asks the
 * host permission on the click and registers its content scripts; turning it off unregisters them, and
 * gives the permission back unless the other switch needs it.
 */
function SiteSwitchCard({
  feature,
  label,
  permission,
  denied: deniedText,
  kept,
  testId,
}: {
  readonly feature: SiteFeature;
  readonly label: string;
  readonly permission: string;
  readonly denied: string;
  readonly kept: string;
  readonly testId: string;
}) {
  const scripts = useMemo(() => browserSiteSwitch(feature), [feature]);
  const [on, setOn] = useState<boolean>();
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => {
      void scripts?.on().then(
        (held) => {
          if (live) setOn(held);
        },
        () => undefined,
      );
    };
    read();
    // The permission can be revoked in the browser with this page open (§7.1).
    const stop = scripts?.watch(read);
    return () => {
      live = false;
      stop?.();
    };
  }, [scripts]);
  if (!scripts || on === undefined) return null;
  // The switch stays native (D312).
  return (
    <div className={CARD}>
      <label className={`${TARGET} flex items-center justify-between gap-4 font-semibold`}>
        {label}
        <input
          type="checkbox"
          aria-label={label}
          role="switch"
          checked={on}
          disabled={busy}
          onChange={(e) => {
            const next = e.target.checked;
            setDenied(false);
            setBusy(true);
            // Called in the click itself: the browser asks the permission only in a user gesture.
            const work = next ? scripts.enable() : scripts.disable().then(() => false);
            void work
              .then(
                (held) => {
                  if (next && !held) setDenied(true);
                },
                () => undefined,
              )
              .then(() => scripts.on())
              .then(setOn, () => undefined)
              .finally(() => {
                setBusy(false);
              });
          }}
          data-testid={testId}
        />
      </label>
      <Notice icon="info">{permission}</Notice>
      {denied ? <p role="status">{deniedText}</p> : null}
      <p className="text-sm text-muted">{kept}</p>
    </div>
  );
}

/** Settings › Passkeys (extension.md §7.1, D268): its switch, and the fill shortcut's keys. */
function SitePasskeySettings() {
  const m = useLanguage().messages;
  // The fill shortcut's keys as the browser holds them: the user can change or clear them (D283).
  const [keys, setKeys] = useState<readonly string[]>();
  useEffect(() => {
    let live = true;
    void fillShortcut().then((shortcut) => {
      if (live) setKeys(shortcut === undefined ? undefined : shortcutKeys(shortcut));
    });
    return () => {
      live = false;
    };
  }, []);
  // The switch in a card, the shortcut in a second one (D316).
  return (
    <section className="flex flex-col gap-4" data-section="site-passkeys">
      <SiteSwitchCard
        feature="passkeys"
        label={m.settings.sitePasskeysSwitch}
        permission={m.settings.sitePasskeysPermission}
        denied={m.settings.sitePasskeysDenied}
        kept={m.settings.sitePasskeysKept}
        testId="site-passkeys-switch"
      />
      {keys === undefined ? null : (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-raised px-4 py-3 text-copy"
          data-testid="fill-shortcut"
        >
          <span className="text-muted">{m.settings.sitePasskeysShortcut}</span>
          <span className="flex gap-1">
            {keys.map((key, i) => (
              <kbd
                key={`${String(i)}${key}`}
                className="rounded-control border border-line bg-surface px-2 py-1 font-mono text-xs font-semibold text-fg"
              >
                {key}
              </kbd>
            ))}
          </span>
        </div>
      )}
    </section>
  );
}

/**
 * Settings › Save logins (extension.md §6.5, D372): the automatic offer's switch, and the sites the user
 * refused it on, kept on this device alone, each with the way to be asked again.
 */
function SaveLoginSettings({ session }: { readonly session: VaultSession }) {
  const m = useLanguage().messages;
  const heading = useRef<HTMLHeadingElement>(null);
  const [, setChanges] = useState(0);
  const refused = session.saveRefused;
  return (
    <section className="flex flex-col gap-4" data-section="save-logins">
      <SiteSwitchCard
        feature="offer"
        label={m.settings.saveLoginsSwitch}
        permission={m.settings.saveLoginsPermission}
        denied={m.settings.saveLoginsDenied}
        kept={m.settings.saveLoginsKept}
        testId="save-logins-switch"
      />
      <div className={CARD}>
        <h2 ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {m.settings.saveRefused}
        </h2>
        <p className="text-sm text-muted">
          {refused.length === 0 ? m.settings.saveRefusedNone : m.settings.saveRefusedIntro}
        </p>
        {refused.length === 0 ? null : (
          <ul className="flex flex-col" data-testid="save-refused">
            {refused.map((origin) => (
              <li key={origin} className="flex items-center justify-between gap-3">
                <span className="min-w-0 break-all">{origin}</span>
                <Button
                  small
                  variant="quiet"
                  aria-label={`${m.settings.saveRefusedRemove}: ${origin}`}
                  onClick={() => {
                    // A write that fails, as one a lock aborts, leaves the site listed.
                    void session
                      .setSaveRefused(origin, false)
                      .catch(() => undefined)
                      .then(() => {
                        if (session.locked) return;
                        // The button goes with its row: the focus stays on the list's heading.
                        heading.current?.focus();
                        setChanges((n) => n + 1);
                      });
                  }}
                >
                  {m.settings.saveRefusedRemove}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** What a check result says, and whether it is good news (§5.4, D24, D179, D180). */
export function phraseResult(
  m: Messages,
  check: PhraseCheck,
): { readonly ok: boolean; readonly text: string } {
  const s = m.settings;
  switch (check.kind) {
    case 'opens':
      return { ok: true, text: s.recoveryOpens };
    case 'wrong-phrase':
      return { ok: false, text: s.recoveryWrong };
    case 'public-key-mismatch':
      return { ok: false, text: s.recoveryPublicKey };
    case 'master-key-mismatch':
      return { ok: false, text: s.recoveryMasterKey };
    case 'no-envelope':
      return { ok: false, text: s.recoveryNone };
    case 'corrupt-envelope':
      return { ok: false, text: s.recoveryCorrupt };
    case 'locked':
      return { ok: false, text: '' };
    case 'invalid':
      if (check.reason === 'word-count') return { ok: false, text: s.recoveryWordCount };
      if (check.reason === 'checksum') return { ok: false, text: s.recoveryChecksum };
      return {
        ok: false,
        text: format(s.recoveryUnknownWord, { n: String(check.position ?? '') }),
      };
  }
}

/**
 * Check Recovery Phrase (§5.4, D24, D180): the typed words are checked, then dropped from the field
 * at once. A vault without an envelope (D179) or with a corrupt one says so instead. Then
 * regeneration (D185), which also replaces a corrupt envelope.
 */
function RecoveryPhraseSettings({
  controller,
  session,
  nav,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
}) {
  const { messages: m, language } = useLanguage();
  const [input, setInput] = useState('');
  const [check, setCheck] = useState<PhraseCheck>();
  const envelope = controller.recoveryEnvelope();
  const recovery = session.recovery;
  const result = check ? phraseResult(m, check) : undefined;
  const last = session.lastBackupAt;
  return (
    <section className="flex flex-col gap-4" data-section="recovery">
      {/* The page's line: when the current phrase was created (D317). */}
      {envelope === 'held' && recovery ? (
        <p className="-mt-4 text-muted" data-testid="recovery-current">
          {format(m.settings.recoveryCreated, {
            date: new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(
              recovery.phraseCreatedAt,
            ),
            id: phraseLabel(recovery.phraseId),
          })}
        </p>
      ) : null}
      <div className={`${CARD} empty:hidden`}>
        {envelope === 'none' ? <Notice>{m.settings.recoveryNone}</Notice> : null}
        {envelope === 'corrupt' ? <Notice>{m.settings.recoveryCorrupt}</Notice> : null}
        {envelope === 'held' && recovery ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setCheck(controller.checkRecoveryPhrase(input));
              setInput('');
            }}
          >
            <h2 className="text-heading">{m.settings.recoveryCheckTitle}</h2>
            {last !== undefined && last < recovery.phraseCreatedAt ? (
              <Notice>
                <span data-testid="recovery-no-backup">{m.settings.recoveryNoBackup}</span>
              </Notice>
            ) : null}
            <p className="text-copy">{m.settings.recoveryIntro}</p>
            <TextArea
              label={m.settings.recoveryInput}
              mono
              autoCapitalize="none"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setCheck(undefined);
              }}
              data-testid="check-phrase"
            />
            <Button type="submit" className="self-start" disabled={input.trim() === ''}>
              {m.settings.recoveryCheck}
            </Button>
            {result?.ok ? <p role="status">{result.text}</p> : null}
            {result && !result.ok && result.text !== '' ? (
              <p role="alert" className="text-copy text-danger">
                {result.text}
              </p>
            ) : null}
          </form>
        ) : null}
      </div>
      {envelope === 'held' && recovery?.keyslot.kind === 'x25519' ? (
        <Notice tone="warning" icon="triangle-alert">
          <span data-testid="recovery-not-post-quantum">{m.settings.recoveryNotPostQuantum}</span>
        </Notice>
      ) : null}
      {session.regenerationBlock?.reason === 'no-envelope' ? null : (
        <div className={CARD}>
          <RegenerateCard
            session={session}
            onStart={() => {
              nav.open({ name: 'settings', page: 'regenerate' });
            }}
          />
        </div>
      )}
    </section>
  );
}

function hex(id: Uint8Array): string {
  return Array.from(id, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Renames a Device record, this device's own included (D118); no password, as a retirement. */
export function DeviceNameForm({
  controller,
  deviceId,
  initial,
  onDone,
}: {
  readonly controller: VaultController;
  readonly deviceId: Uint8Array;
  readonly initial: string;
  readonly onDone: () => void;
}) {
  const { messages: m } = useLanguage();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  return (
    <form
      noValidate
      className="flex w-full flex-col gap-2"
      data-testid="device-rename-form"
      onSubmit={(e) => {
        e.preventDefault();
        const result = folderNameOf(name, DISPLAY_NAME_MAX);
        if (!result.ok) {
          setError(
            result.error === 'required'
              ? m.settings.devicesNameRequired
              : result.error === 'too-long'
                ? m.settings.devicesNameTooLong
                : m.settings.devicesNameSingleLine,
          );
          return;
        }
        void controller.renameDevice(deviceId, result.name).then((outcome) => {
          if (outcome === 'ok' || outcome === 'locked') onDone();
          else if (outcome === 'refused') setFailure(m.settings.devicesRenameRefused);
          else setFailure(m.settings.devicesRenameBlocked);
        });
      }}
    >
      <Field
        label={m.settings.devicesName}
        value={name}
        error={error}
        autoFocus
        onChange={(e) => {
          setName(e.target.value);
          setError(undefined);
          setFailure(undefined);
        }}
        data-testid="device-name"
      />
      {failure ? (
        <p role="alert" className="text-copy text-danger">
          {failure}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit">{m.settings.devicesNameSave}</Button>
        <Button variant="quiet" onClick={onDone}>
          {m.settings.devicesRetireCancel}
        </Button>
      </div>
    </form>
  );
}

type RetireState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'confirm' | 'working' | 'done'; readonly id: string; readonly name: string }
  | { readonly kind: 'refused' };

/**
 * Devices (§8.4, D30, D34, D119, D186, D203, D316, D361): Pair beside the heading, the one primary
 * action, then the non-retired Device records, this device's first, each with its state: the live
 * sync, the last completed sync, or a pairing not completed; then automatic sync's card with its
 * state, and Re-admit, saying when to use it. A registered device, not retired, syncs with each
 * other one (§9.1, D113, D216), and ends a live sync from its row. An unregistered device is told to
 * get re-admitted; the only device gets one card, to pair another and make a backup. Retiring another
 * device asks for a confirmation that states it cannot be undone, is not revocation, and points to
 * re-founding; no password (D186). The retired ones are counted, and listed on a page of their own.
 */
function DeviceSettings({
  controller,
  session,
  nav,
  open,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
  /** Opened from "Vault ready": the pairing or the re-admission starts open (D234). */
  readonly open?: 'pair' | 'readmit' | undefined;
}) {
  const { messages: m, language } = useLanguage();
  const openBackup = useOpenBackup();
  const [retire, setRetire] = useState<RetireState>({ kind: 'idle' });
  const [renaming, setRenaming] = useState<string>();
  // A live sync outlives this screen: back in it, its panel shows again (D225).
  const [syncWith, setSyncWith] = useState<string | undefined>(() => {
    const peer = controller.syncPeer;
    return peer ? hex(peer.deviceId) : undefined;
  });
  // The open sync on its peer's row, and its dates once it commits (D226).
  const stage = useSyncExternalStore(controller.subscribe, () => controller.sync);
  const syncing = useSyncExternalStore(controller.subscribe, () => controller.syncPeer);
  const devices = devicesOf(session);
  const { syncs } = devices;
  // A pairing or a re-admission that adds a device keeps the layout it started in: its card moving
  // would end it on screen (D316).
  const flow = useSyncExternalStore(controller.subscribe, () => controller.pairingFlow);
  const onlyNow = devices.advice === 'only-device';
  const [only, setOnly] = useState(onlyNow);
  if (flow === undefined && only !== onlyNow) setOnly(onlyNow);
  const isPeer = (d: { deviceId: Uint8Array }) => hex(d.deviceId) === syncWith;
  // A sync's peer retired during it stays found, so the sync shows why it ended (D220).
  const peer = devices.listed.find((d) => !d.own && isPeer(d)) ?? devices.retired.find(isPeer);
  const state = peerSyncState(stage);
  // Each automatic session on its peer's row, as `hex:state` pairs: a snapshot that compares by value.
  const meshStates = useSyncExternalStore(controller.subscribe, () =>
    controller.meshSessions
      .map((s) => `${hex(s.peer.deviceId)}:${peerSyncState(s.stage) ?? ''}`)
      .join(' '),
  );
  const meshState = (id: string) => {
    const found = meshStates.split(' ').find((pair) => pair.startsWith(`${id}:`));
    const value = found?.slice(id.length + 1);
    return value === 'live' || value === 'syncing' ? value : undefined;
  };
  // The relays automatic sync uses, 0 while off: a snapshot that compares by value.
  const relays = useSyncExternalStore(controller.subscribe, () => {
    const relay = controller.relay;
    return relay?.on ? relay.relays.length : 0;
  });
  // "Go to Re-admit" from a pairing whose other device holds a vault: the re-admission opens anew.
  const [readmitOpened, setReadmitOpened] = useState(0);
  const invite = (
    <InviteDevice
      controller={controller}
      session={session}
      open={open === 'pair'}
      onReadmit={() => {
        setReadmitOpened((n) => n + 1);
      }}
      onLocking={() => {
        nav.open({ name: 'settings', page: 'locking' });
      }}
      idle={(start) => (
        <Button
          className={`inline-flex items-center justify-center gap-2 ${only ? '' : 'sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:self-start'}`}
          onClick={start}
          data-testid="invite-start"
        >
          <Icon name="plus" />
          {m.pairing.start}
        </Button>
      )}
    />
  );
  return (
    <section className="flex flex-col gap-6" data-testid="devices" data-section="devices">
      {/* The heading is a direct child, so a wizard anywhere on the page leaves it shown (D254). */}
      <div className="grid gap-x-6 gap-y-3 empty:hidden sm:grid-cols-[1fr_auto] sm:gap-y-2">
        <MainTitle>
          <h1 tabIndex={-1} className={SCREEN_TITLE}>
            {m.settings.pages.devices}
          </h1>
        </MainTitle>
        {only ? null : (
          <>
            <p className="max-w-2xl text-muted max-sm:hidden">{m.settings.devicesIntro}</p>
            {invite}
          </>
        )}
      </div>
      {devices.advice === 'readmit' ? (
        <Notice>
          <span data-testid="devices-readmit">{m.settings.devicesReadmit}</span>
        </Notice>
      ) : null}
      {/* A wizard started from the card takes the screen: what holds it steps aside (D254). */}
      {only ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-line bg-raised p-6 text-center has-[[data-wizard]]:contents has-[[data-wizard]]:text-start">
          <span
            aria-hidden="true"
            className="flex size-14 items-center justify-center rounded-card bg-accent-soft text-accent-text"
          >
            <Icon name="devices" className="size-6!" />
          </span>
          <h2 className="text-title">{m.settings.devicesOnlyTitle}</h2>
          <p className="text-sm text-muted" data-testid="devices-only">
            {platform.kind === 'android' ? m.settings.devicesOnlyAndroid : m.settings.devicesOnly}
          </p>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row has-[[data-wizard]]:contents">
            {invite}
            <Button
              variant="secondary"
              className="inline-flex items-center justify-center gap-2"
              onClick={openBackup}
            >
              <Icon name="upload" />
              {m.ready.backupAction}
            </Button>
          </div>
        </div>
      ) : null}
      <ul className="divide-y divide-line rounded-card border border-line bg-raised px-4 sm:px-5">
        {devices.listed.map((d) => {
          const id = hex(d.deviceId);
          const name = d.device.displayName;
          const manual = state && syncing && !d.own && hex(syncing.deviceId) === id;
          const rowState = manual ? state : d.own ? undefined : meshState(id);
          const askRetire = () => {
            setRetire({ kind: 'confirm', id, name });
          };
          const rename = () => {
            setRenaming(id);
          };
          const sync = () => {
            setSyncWith(id);
          };
          return (
            <li
              key={id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4 max-sm:items-start"
              data-testid="device"
            >
              <Tile icon="devices" tone={d.own ? 'accent' : 'neutral'} />
              {/* On a phone the text takes the row's width and the actions go on a line under it (D318). */}
              <span className="flex min-w-0 flex-1 basis-32 flex-col gap-1 max-sm:basis-[calc(100%-3.5rem)]">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-heading break-words" data-testid="device-label">
                    {name}
                  </span>
                  {d.own ? (
                    <Badge tone="accent" data-testid="device-this">
                      {m.settings.devicesThis}
                    </Badge>
                  ) : null}
                  {rowState ? (
                    <Badge
                      tone={rowState === 'live' ? 'success' : 'accent'}
                      role="status"
                      className="inline-flex items-center gap-2"
                      data-testid="device-sync-state"
                      data-state={rowState}
                    >
                      <span aria-hidden="true" className="size-2 rounded-full bg-current" />
                      {rowState === 'live' ? m.settings.devicesLive : m.settings.devicesSyncing}
                    </Badge>
                  ) : null}
                  {d.pending ? (
                    <Badge tone="warning">{m.settings.devicesPendingBadge}</Badge>
                  ) : null}
                </span>
                {d.own ? (
                  <span className="text-sm text-muted">
                    {format(m.settings.devicesRegistered, {
                      date: datedYear(language, Number(d.device.registeredAt)),
                    })}
                  </span>
                ) : rowState === 'live' ? (
                  <span className="text-sm text-muted">{m.settings.devicesLiveHint}</span>
                ) : d.pending ? (
                  <span className="text-sm text-muted" data-testid="device-pending">
                    {m.settings.devicesPending}
                  </span>
                ) : (
                  <span className="text-sm text-muted" data-testid="device-last-sync">
                    {d.lastSyncAt === undefined
                      ? m.settings.devicesNeverSynced
                      : format(m.settings.devicesLastSync, {
                          date: dayTime(language, d.lastSyncAt),
                        })}
                  </span>
                )}
              </span>
              {d.own ? (
                <Button
                  small
                  variant="quiet"
                  className="max-sm:ms-10"
                  onClick={rename}
                  data-testid="device-rename"
                >
                  {m.settings.devicesRename}
                </Button>
              ) : (
                <span className="flex items-center gap-2 max-sm:ms-14">
                  {rowState ? (
                    <Button
                      small
                      variant="secondary"
                      onClick={() => {
                        // An automatic session's End ends them all (D349).
                        if (manual) {
                          controller.cancelSync();
                          setSyncWith(undefined);
                        } else controller.endMesh();
                      }}
                      data-testid="device-end"
                    >
                      {m.settings.devicesEnd}
                    </Button>
                  ) : d.pending ? (
                    <Button
                      small
                      variant="secondary"
                      className="text-danger-text"
                      disabled={retire.kind === 'working'}
                      onClick={askRetire}
                      data-testid="device-retire"
                    >
                      {m.settings.devicesRetire}
                    </Button>
                  ) : syncs ? (
                    <Button
                      small
                      variant="secondary"
                      className="inline-flex items-center gap-2"
                      onClick={sync}
                      data-testid="device-sync"
                    >
                      <Icon name="refresh-cw" />
                      {m.sync.start}
                    </Button>
                  ) : null}
                  <Overflow label={m.settings.devicesMore} sheet testId="device-more">
                    {d.pending && syncs && !rowState ? (
                      <Button
                        small
                        variant="quiet"
                        className="text-left"
                        onClick={sync}
                        data-testid="device-sync"
                      >
                        <Icon name="refresh-cw" className="me-2" />
                        {m.sync.start}
                      </Button>
                    ) : null}
                    <Button
                      small
                      variant="quiet"
                      className="text-left"
                      onClick={rename}
                      data-testid="device-rename"
                    >
                      <Icon name="pencil" className="me-2" />
                      {m.settings.devicesRename}
                    </Button>
                    {d.pending ? null : (
                      <Button
                        small
                        variant="quiet"
                        className="text-left text-danger-text"
                        disabled={retire.kind === 'working'}
                        onClick={askRetire}
                        data-testid="device-retire"
                      >
                        <Icon name="trash-2" className="me-2" />
                        {m.settings.devicesRetire}
                      </Button>
                    )}
                  </Overflow>
                </span>
              )}
              {renaming === id ? (
                <DeviceNameForm
                  key={id}
                  controller={controller}
                  deviceId={d.deviceId}
                  initial={name}
                  onDone={() => {
                    setRenaming(undefined);
                  }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {syncs && !only ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border border-line bg-raised px-4 py-gutter sm:p-5">
          <span className="max-sm:hidden">
            <Tile icon="refresh-cw" tone="card" />
          </span>
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-heading">{m.settings.devicesAutoTitle}</h2>
              <Badge tone={relays > 0 ? 'success' : 'neutral'} data-testid="relay-state">
                {relays > 0 ? m.settings.devicesAutoStateOn : m.settings.devicesAutoStateOff}
              </Badge>
            </div>
            <p className="text-copy text-action">
              {relays > 0
                ? format(m.settings.devicesAutoOn, { n: String(relays) })
                : m.settings.devicesAutoOff}
            </p>
          </div>
          <Button
            small
            variant="secondary"
            onClick={() => {
              nav.open({ name: 'devices', page: 'relay' });
            }}
            data-testid="relay-open"
            data-state={relays > 0 ? 'on' : 'off'}
          >
            {relays > 0 ? m.settings.devicesAutoOpen : m.settings.devicesAutoSetUp}
          </Button>
        </div>
      ) : null}
      <MeshResult controller={controller} session={session} />
      <ReadmitDevice
        key={readmitOpened}
        controller={controller}
        session={session}
        open={open === 'readmit' || readmitOpened > 0}
        idle={(start) => (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 sm:px-5">
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <h2 className="text-base font-[650]">{m.settings.devicesMissing}</h2>
              <p className="text-copy text-action">{m.settings.devicesMissingWhen}</p>
            </div>
            {/* What an unregistered device needs first, so it does not stay quiet there (D22). */}
            <Button
              small
              variant={devices.advice === 'readmit' ? 'secondary' : 'quiet'}
              className="inline-flex items-center gap-2 max-sm:-ms-3"
              onClick={start}
              data-testid="readmission-start"
            >
              <Icon name="history" />
              {m.readmission.start}
            </Button>
          </div>
        )}
      />
      {devices.retiredCount > 0 ? (
        <button
          type="button"
          className={`${TARGET} self-start rounded-control px-1 text-start text-sm font-semibold text-action underline hover:text-fg sm:px-5`}
          onClick={() => {
            nav.open({ name: 'devices', page: 'retired' });
          }}
          data-testid="devices-retired-count"
        >
          {format(m.settings.devicesRetiredCount, { n: String(devices.retiredCount) })}
        </button>
      ) : null}
      {retire.kind === 'confirm' || retire.kind === 'working' ? (
        <ConfirmDialog
          data-testid="retire-confirm"
          title={format(m.settings.devicesRetireTitle, { name: retire.name })}
          confirm={m.settings.devicesRetire}
          cancel={m.settings.devicesRetireCancel}
          busy={retire.kind === 'working'}
          onConfirm={() => {
            const target = devices.listed.find((d) => hex(d.deviceId) === retire.id);
            if (!target) return;
            setRetire({ ...retire, kind: 'working' });
            void controller.retireDevice(target.deviceId).then((outcome) => {
              if (outcome === 'ok') setRetire({ ...retire, kind: 'done' });
              else if (outcome === 'refused') setRetire({ kind: 'refused' });
              // Locked meanwhile: this screen is gone, and nothing changed.
              else setRetire({ kind: 'idle' });
            });
          }}
          onCancel={() => {
            setRetire({ kind: 'idle' });
          }}
        >
          <CardMark name="triangle-alert" tone="danger" />
          <p>{m.settings.devicesRetireLead}</p>
          {devices.listed.some((d) => d.pending && hex(d.deviceId) === retire.id) ? (
            <Notice tone="warning">
              {format(m.settings.devicesPendingRetire, { name: retire.name })}
            </Notice>
          ) : null}
          {/* Not revocation, and learnt only at a sync (D186, D219). */}
          <div
            role="note"
            className="flex flex-col gap-2 rounded-control bg-subtle px-3 py-2 text-copy"
          >
            <p>
              <strong>{m.settings.devicesNotRevoked}</strong> {m.settings.devicesNotRevokedWhy}
            </p>
            <p>{m.settings.devicesRetireLearns}</p>
          </div>
        </ConfirmDialog>
      ) : null}
      {retire.kind === 'done' ? (
        <p role="status">{format(m.settings.devicesRetired, { name: retire.name })}</p>
      ) : null}
      {retire.kind === 'refused' ? <Alert>{m.settings.devicesRefused}</Alert> : null}
      {peer && syncWith ? (
        // Kept while this device turns retired during it, so it shows why the sync ended (D219).
        <SyncDevice
          key={hex(peer.deviceId)}
          controller={controller}
          session={session}
          peer={{ deviceId: peer.deviceId, name: peer.device.displayName }}
          onClose={() => {
            setSyncWith(undefined);
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * The retired Device records, over Devices (D219, D316): each with the date of its retirement, the
 * time of its record's last write, and, on a device that syncs, a sync that tells it it is retired.
 * Whether one was told is not kept, so it is not shown.
 */
function RetiredDevices({
  controller,
  session,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
}) {
  const { messages: m, language } = useLanguage();
  const [notify, setNotify] = useState<string>();
  const devices = devicesOf(session);
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'long' });
  const peer = devices.retired.find((d) => hex(d.deviceId) === notify);
  return (
    <div
      className={`flex w-full max-w-[51rem] flex-col gap-6 ${PAGE}`}
      data-settings-page="retired-devices"
    >
      <div className="flex flex-col gap-2">
        <h1 tabIndex={-1} className={SCREEN_TITLE}>
          {m.settings.devicesRetiredList}
        </h1>
        <p className="text-muted">{m.settings.devicesRetiredNotify}</p>
      </div>
      <ul
        className="divide-y divide-line rounded-card border border-line bg-raised px-5"
        data-testid="retired-devices"
      >
        {devices.retired.map((d) => {
          const id = hex(d.deviceId);
          const name = d.device.displayName;
          return (
            <li
              key={id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4"
              data-testid="retired-device"
            >
              <Tile icon="devices" tone="neutral" />
              <span className="flex min-w-0 flex-1 basis-32 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold break-words">{name}</span>
                  <Badge>{m.settings.devicesRetiredBadge}</Badge>
                </span>
                <span className="text-sm text-muted">
                  {format(m.settings.devicesRetiredOn, { date: date.format(d.hlc.physicalMs) })}
                </span>
              </span>
              {devices.syncs ? (
                <Button
                  small
                  variant="secondary"
                  onClick={() => {
                    setNotify(id);
                  }}
                  data-testid="device-notify"
                >
                  {format(m.settings.devicesNotify, { name })}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Notice icon="info">
        <strong>{m.settings.devicesNotRevoked}</strong> {m.settings.devicesNotRevokedWhy}
      </Notice>
      {peer ? (
        <SyncDevice
          key={hex(peer.deviceId)}
          controller={controller}
          session={session}
          peer={{ deviceId: peer.deviceId, name: peer.device.displayName }}
          purpose="retirement"
          onClose={() => {
            setNotify(undefined);
          }}
        />
      ) : null}
    </div>
  );
}

/** The title of each Item of `keys`, as the vault holds it (D279). */
export function itemTitles(m: Messages, session: VaultSession, keys: readonly RecordKey[]): string {
  return keys.map((k) => session.item(k.recordId)?.item?.title ?? m.items.newerTitle).join(', ');
}

/** The name of a record type for the UI, by its registry number (crypto-spec.md §9.1). */
export function recordTypeName(m: Messages, recordType: number): string {
  const names = m.settings.recordTypes;
  const entry = Object.entries(RecordType).find(([, value]) => value === recordType);
  return entry ? names[entry[0] as keyof typeof names] : String(recordType);
}

/** What an export that made no file says (backup-format.md §8, D64, D179, D181). */
export function exportError(
  m: Messages,
  outcome: BackupExport,
  keystore = false,
): string | undefined {
  const s = m.settings;
  if (keystore) {
    const text = keystoreError(m, outcome.kind);
    if (text) return text;
  }
  switch (outcome.kind) {
    case 'ok':
    case 'locked':
      return undefined;
    case 'wrong-password':
      return s.backupWrong;
    case 'no-envelope':
      return s.backupNone;
    case 'cancelled':
      return s.backupPasskeyCancelled;
    case 'rejected':
      return s.backupPasskeyRejected;
    case 'no-user-verification':
      return s.backupPasskeyNoVerification;
    case 'unavailable':
      return s.backupPasskeyUnavailable;
    case 'invalidated':
      return m.keystore.removedInvalidated;
    case 'kdf-failed':
      return s.backupKdfFailed;
    case 'corrupt-record':
      return format(s.backupCorrupt, {
        type: recordTypeName(m, outcome.recordType),
        id: outcome.recordId,
      });
  }
}

/**
 * Export (§10, D36, D134, D155, D181): the Recovery Phrase always opens the file; an export
 * password is optional, with the warning that it yields the Master Key. The local password, or the
 * passkey, is asked for again. Shows the last backup made on this device (§13.4).
 */
/** The peers of the incomplete-backup warning, each labelled by its device name, or its ID (D115). */
export function incompleteBackupPeers(session: Parameters<typeof rejectedPeersOf>[0]) {
  return rejectedPeersOf(session).map((p) => ({
    ...p,
    id: hex(p.deviceId),
    label: p.name ?? recordIdPrefix(p.deviceId),
  }));
}

/**
 * The export warning while peers' records were rejected for their format or type, naming the peers,
 * each dismissable after a confirmation, for a device lost or retired (D68, D115, D227).
 */
function IncompleteBackup({
  controller,
  session,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
}) {
  const { messages: m } = useLanguage();
  const [confirm, setConfirm] = useState<string>();
  const [working, setWorking] = useState(false);
  const peers = incompleteBackupPeers(session);
  const asked = peers.find((p) => p.id === confirm);
  return (
    <div className="flex flex-col gap-2" data-testid="backup-incomplete">
      <Notice>
        {format(m.settings.backupIncomplete, { names: peers.map((p) => p.label).join(', ') })}
      </Notice>
      {asked ? (
        <ConfirmDialog
          data-testid="backup-incomplete-confirm"
          confirm={format(m.settings.backupIncompleteConfirm, { name: asked.label })}
          cancel={m.settings.backupIncompleteCancel}
          busy={working}
          onConfirm={() => {
            setWorking(true);
            void controller.dismissRejectedPeer(asked.deviceId).then(() => {
              setWorking(false);
              setConfirm(undefined);
            });
          }}
          onCancel={() => {
            setConfirm(undefined);
          }}
        >
          <Notice>{format(m.settings.backupIncompleteWarning, { name: asked.label })}</Notice>
        </ConfirmDialog>
      ) : null}
      {asked ? null : (
        <div className="flex flex-wrap gap-2">
          {peers.map((p) => (
            <Button
              key={p.id}
              variant="quiet"
              onClick={() => {
                setConfirm(p.id);
              }}
              data-testid="backup-incomplete-dismiss"
            >
              {format(m.settings.backupIncompleteDismiss, { name: p.label })}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Backup (D317): the last backup made here, the export in a card, then a card that opens Merge a
 * backup over this page.
 */
function BackupSettings({
  controller,
  session,
  nav,
}: {
  readonly controller: VaultController;
  readonly session: VaultSession;
  readonly nav: Navigation;
}) {
  const { messages: m, language } = useLanguage();
  const [protect, setProtect] = useState(false);
  const [exportPassword, setExportPassword] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<BackupExport>();
  // Whether the file reached the user: on Android, through the shell's picker (android.md §6.2).
  const [saved, setSaved] = useState<boolean>();
  const [form, setForm] = useState(0);
  const onExportPassword = useCallback((p: string | null) => {
    setExportPassword(p);
  }, []);
  const merge = (
    // On a phone the text takes the card's width and the button goes under it (D318).
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-raised p-4">
      <Tile icon="refresh-cw" tone="card" />
      <span className="flex min-w-0 flex-1 flex-col max-sm:basis-[calc(100%-3.25rem)]">
        <span className="font-semibold">{m.merge.title}</span>
        <span className="text-sm text-muted">{m.merge.card}</span>
      </span>
      <Button
        small
        variant="secondary"
        className="shrink-0 max-sm:ms-13"
        data-testid="merge-open"
        onClick={() => {
          nav.open({ name: 'settings', page: 'merge' });
        }}
      >
        {m.merge.open}
      </Button>
    </div>
  );
  if (!session.recovery) {
    return (
      <>
        <Notice>{m.settings.backupNone}</Notice>
        {merge}
      </>
    );
  }
  const last = session.lastBackupAt;
  const { phraseId, phraseCreatedAt } = session.recovery;
  const run = (auth: ExportAuth) => {
    setWorking(true);
    setOutcome(undefined);
    setSaved(undefined);
    // Called in the click itself: a passkey assertion needs the user activation.
    void controller
      .exportBackup(auth, protect ? (exportPassword ?? undefined) : undefined)
      .then((result) => {
        setPassword('');
        setWorking(false);
        setOutcome(result);
        if (result.kind === 'ok') {
          // The date is recorded once the file is saved (D291): on the web, once handed over.
          if (platform.files) {
            platform.files.save(result.file, result.name).then(
              (done) => {
                setSaved(done === 'saved');
                if (done === 'saved') void controller.backupSaved();
              },
              () => {
                setSaved(false);
              },
            );
          } else {
            download(result.file, result.name);
            setSaved(true);
            void controller.backupSaved();
          }
          setProtect(false);
          setExportPassword(null);
          setForm((f) => f + 1);
        }
      });
  };
  const ready = !working && (!protect || exportPassword !== null);
  const error = outcome ? exportError(m, outcome, controller.keystoreSupported) : undefined;
  return (
    <>
      <Notice
        tone={last === undefined ? 'warning' : 'accent'}
        icon={last === undefined ? 'triangle-alert' : 'check'}
      >
        <span data-testid="last-backup">
          {last === undefined
            ? m.settings.backupNever
            : format(m.settings.backupLast, {
                date: new Intl.DateTimeFormat(language, {
                  dateStyle: 'long',
                  timeStyle: 'short',
                }).format(last),
              })}
        </span>
      </Notice>
      {session.backupMayBeIncomplete ? (
        <IncompleteBackup controller={controller} session={session} />
      ) : null}
      <form
        className={CARD}
        onSubmit={(e) => {
          e.preventDefault();
          run({ kind: 'password', password });
        }}
      >
        <label className={`${TARGET} flex items-center gap-2 text-copy`}>
          <input
            type="checkbox"
            aria-label={m.settings.backupProtect}
            checked={protect}
            onChange={(e) => {
              setProtect(e.target.checked);
            }}
            data-testid="backup-protect"
          />
          {m.settings.backupProtect}
        </label>
        {protect ? (
          <>
            <Notice>
              <span data-testid="backup-master-key">{m.settings.backupMasterKey}</span>
            </Notice>
            <ExportPassword key={form} onChange={onExportPassword} />
          </>
        ) : null}
        <Field
          label={m.settings.backupAuth}
          hint={m.settings.backupAuthIntro}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setOutcome(undefined);
          }}
          data-testid="backup-password"
        />
        {warnsHiddenExport(platform.kind, session.preferences.hiddenLockSeconds) ? (
          <p className="text-sm text-muted">{m.settings.backupHidden}</p>
        ) : null}
        <Button type="submit" className="self-start" disabled={!ready || password === ''}>
          {working ? null : <Icon name="upload" className="me-2" />}
          {working ? m.settings.backupExporting : m.settings.backupExport}
        </Button>
        {controller.hasPasskey ? (
          <Button
            variant="quiet"
            className="self-start"
            disabled={!ready}
            onClick={() => {
              run({ kind: 'passkey' });
            }}
          >
            {m.settings.backupPasskey}
          </Button>
        ) : null}
        {controller.hasKeystore ? (
          <Button
            variant="quiet"
            className="self-start"
            disabled={!ready}
            onClick={() => {
              run({ kind: 'keystore' });
            }}
          >
            {m.keystore.reauth}
          </Button>
        ) : null}
        {saved === false ? (
          <p role="alert" className="text-copy text-danger">
            {m.settings.backupNotSaved}
          </p>
        ) : null}
        {outcome?.kind === 'ok' && saved === true ? (
          <p role="status">
            {format(m.settings.backupDone, {
              id: phraseLabel(phraseId),
              date: new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(
                phraseCreatedAt,
              ),
            })}
          </p>
        ) : null}
        {outcome?.kind === 'ok' && !outcome.postQuantum ? (
          <Notice tone="warning" icon="triangle-alert">
            <span data-testid="backup-not-post-quantum">{m.settings.backupNotPostQuantum}</span>
          </Notice>
        ) : null}
        {outcome?.kind === 'ok' && outcome.missing.length > 0 ? (
          <Notice>
            <span data-testid="backup-missing">
              {format(m.settings.backupMissing, {
                titles: itemTitles(m, session, outcome.missing),
              })}
            </span>
          </Notice>
        ) : null}
        {error ? (
          <p role="alert" className="text-copy text-danger">
            {error}
          </p>
        ) : null}
      </form>
      {merge}
    </>
  );
}
