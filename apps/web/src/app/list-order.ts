// The order of the item lists (overview §13.1, D361): a non-sensitive UI preference, for the
// installation, in `localStorage` (§7). It names an order, never an item.

import { type ItemView, compareHlc } from '@blindvault/vault';

export const LIST_ORDERS = ['name', 'changed'] as const;
export type ListOrder = (typeof LIST_ORDERS)[number];

const STORAGE_KEY = 'blindvault.list-order';

export function loadListOrder(): ListOrder {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'changed' ? 'changed' : 'name';
  } catch {
    return 'name';
  }
}

export function saveListOrder(order: ListOrder): void {
  try {
    localStorage.setItem(STORAGE_KEY, order);
  } catch {
    // storage unavailable: the order lasts for this app window
  }
}

interface Sortable {
  readonly name: string;
  readonly hlc: ItemView['hlc'];
}

/** By name in the UI's collation, or the last changed first, as sync orders changes (D6). */
export function comparator(
  order: ListOrder,
  compareNames: (a: string, b: string) => number,
): (a: Sortable, b: Sortable) => number {
  return order === 'changed'
    ? (a, b) => compareHlc(b.hlc, a.hlc)
    : (a, b) => compareNames(a.name, b.name);
}
