import { type Item, isFavorite } from '@blindvault/vault';
import { type MouseEvent, useId } from 'react';

import { initial, rowPassword, subtitle } from '../app/row';
import { useMessages } from '../i18n/context';
import { type Messages } from '../i18n/messages';
import { Button, TARGET } from './components';
import { Icon, type IconName } from './icons';

// The list row (D246, D369): an avatar, the title, a subtitle of non-secret fields and Copy for a
// password. Nothing secret is rendered (CRYPTO-INV-024): Copy holds the password in its handler.

export const TEMPLATE_ICON: Record<keyof Messages['templates'], IconName> = {
  login: 'key-round',
  'secure-note': 'sticky-note',
  card: 'credit-card',
  identity: 'id-card',
  'developer-credential': 'code-xml',
  'crypto-wallet': 'wallet',
  document: 'file-text',
};

export type Template = keyof Messages['templates'];

export const known = (id: string): id is Template => Object.hasOwn(TEMPLATE_ICON, id);

const AVATAR = {
  /** The popup's rows. */
  small: 'size-[2.125rem] rounded-[0.625rem] border border-line bg-subtle text-copy text-action',
  list: 'size-10 rounded-control border border-line bg-subtle text-touch text-action',
  large: 'size-14 rounded-card bg-accent-soft text-[1.375rem] text-accent-text',
} as const;

/** A title's initial, on a neutral ground in a list and on the accent's over an item (D369). Decorative. */
export function Avatar({
  title,
  size = 'list',
}: {
  readonly title: string;
  readonly size?: keyof typeof AVATAR;
}) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center font-bold ${AVATAR[size]}`}
    >
      {initial(title)}
    </span>
  );
}

/** One item of the list. `item` is absent for an item from a newer app version. */
export function ItemRow({
  name,
  item,
  selected,
  onSelect,
  onCopy,
  note,
  mark,
}: {
  readonly name: string;
  readonly item?: Item | undefined;
  /** Under the title in place of the subtitle: a trashed item's purge date (D318). */
  readonly note?: string | undefined;
  readonly selected: boolean;
  /** A click, or a press of Enter or Space; in selection mode it marks the row (D347). */
  readonly onSelect: (e: MouseEvent<HTMLButtonElement>) => void;
  readonly onCopy: (password: string) => void;
  /** In selection mode: whether the row is marked (D347). The row is then a checkbox. */
  readonly mark?: { readonly checked: boolean } | undefined;
}) {
  const m = useMessages();
  const id = useId();
  const template = item !== undefined && known(item.templateId) ? item.templateId : undefined;
  const sub = note ?? (item ? subtitle(item) || (template ? m.templates[template] : '') : '');
  const password = item ? rowPassword(item) : undefined;
  const favorite = item !== undefined && isFavorite(item);
  const described = [favorite ? `${id}f` : '', sub ? id : ''].filter((x) => x !== '').join(' ');
  return (
    <div className="group/row relative flex min-h-[3.625rem] items-center gap-1 rounded-[0.75rem] hover:bg-subtle has-aria-[current]:bg-accent-soft has-aria-checked:bg-accent-soft sm:pe-3">
      <button
        type="button"
        aria-current={selected && !mark ? 'true' : undefined}
        role={mark ? 'checkbox' : undefined}
        aria-checked={mark ? mark.checked : undefined}
        data-row
        aria-describedby={described === '' ? undefined : described}
        className={`${TARGET} flex min-w-0 flex-1 items-center gap-3 rounded-[0.75rem] py-2 text-left text-copy sm:ps-3`}
        onClick={onSelect}
      >
        {mark ? (
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center">
            <Icon
              name={mark.checked ? 'square-check' : 'square'}
              className={mark.checked ? 'text-accent-text' : 'text-muted'}
            />
          </span>
        ) : (
          <Avatar title={name} />
        )}
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span data-testid="row-title" className="truncate text-base font-semibold">
              {name}
            </span>
            {favorite ? (
              <>
                <Icon name="star" className="size-3.5! fill-current text-accent-text" />
                {/* Out of the name too: read with the description (D361). */}
                <span id={`${id}f`} hidden>
                  {m.items.favorite}
                </span>
              </>
            ) : null}
          </span>
          {sub ? (
            // Out of the name, which stays the title; read as the description instead.
            <span id={id} aria-hidden="true" className="truncate text-sm text-muted">
              {sub}
            </span>
          ) : null}
        </span>
      </button>
      {password !== undefined && !mark ? (
        <Button
          small
          variant="quiet"
          // With a mouse, seen on the open item's row and on the one under the pointer or the
          // focus (D369); unseen, it takes no room from the title.
          className="shrink-0 max-sm:px-2! pointer-fine:absolute pointer-fine:end-3 pointer-fine:opacity-0 pointer-fine:group-focus-within/row:static pointer-fine:group-focus-within/row:opacity-100 pointer-fine:group-hover/row:static pointer-fine:group-hover/row:opacity-100 pointer-fine:group-has-[[aria-current]]/row:static pointer-fine:group-has-[[aria-current]]/row:opacity-100"
          aria-label={`${m.vault.copyPassword}: ${name}`}
          title={m.vault.copyPassword}
          onClick={() => {
            onCopy(password);
          }}
        >
          <Icon name="copy" className="me-2" />
          {m.items.copy}
        </Button>
      ) : null}
    </div>
  );
}
