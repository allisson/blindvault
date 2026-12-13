// The marked items of a bulk action (overview §13.1, D347): IDs only, held in the item list's
// memory and never persisted. Marks belong to one scope, the list as shown (which list, the search
// and the type filter): a new scope starts with none, and the list's shell goes on lock.

import { hex } from './ids';
import { type ListScreen } from './nav';
import { type ShortcutKey } from './shortcuts';

export interface Marks {
  /** The scope the marks were made in, from `marksScope`. */
  readonly scope: string;
  /** Hex item IDs. */
  readonly ids: ReadonlySet<string>;
  /** The row the last plain mark was on, where a Shift range starts. */
  readonly anchor?: string;
}

export const NO_MARKS: Marks = { scope: '', ids: new Set() };

/** The scope of the list as shown: a change of list, search or type filter clears the marks. */
export function marksScope(list: ListScreen, query: string, filter: string | undefined): string {
  const where = list.name === 'folder' ? `folder:${hex(list.id)}` : list.name;
  return JSON.stringify([where, query.trim(), filter ?? '']);
}

/** The marked rows still shown in `scope`, in the order shown. */
export function marked(marks: Marks, scope: string, shown: readonly string[]): string[] {
  return marks.scope === scope ? shown.filter((id) => marks.ids.has(id)) : [];
}

/** Marks or unmarks row `id`, which becomes the anchor of a range. */
export function toggle(marks: Marks, scope: string, shown: readonly string[], id: string): Marks {
  const ids = new Set(marked(marks, scope, shown));
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { scope, ids, anchor: id };
}

/** Marks every row from the anchor to `id`, keeping the others; with no anchor, `id` alone. */
export function extend(marks: Marks, scope: string, shown: readonly string[], id: string): Marks {
  const anchor = marks.scope === scope ? marks.anchor : undefined;
  const from = anchor === undefined ? -1 : shown.indexOf(anchor);
  const to = shown.indexOf(id);
  if (from < 0 || to < 0) return toggle(marks, scope, shown, id);
  const ids = new Set(marked(marks, scope, shown));
  for (const row of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(row);
  return { scope, ids, ...(anchor === undefined ? {} : { anchor }) };
}

/** Every row shown: "select all" is the filtered list on screen. */
export function markAll(scope: string, shown: readonly string[]): Marks {
  return { scope, ids: new Set(shown) };
}

/**
 * The keys of selection mode on a focused row (D347): Space marks it, Ctrl/⌘ + A marks the whole
 * list, Esc leaves the mode.
 */
export function marksKey(e: ShortcutKey): 'toggle' | 'all' | 'exit' | undefined {
  if (e.altKey) return undefined;
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === ' ' && !mod && !e.shiftKey) return 'toggle';
  if (e.key.toLowerCase() === 'a' && mod && !e.shiftKey) return 'all';
  if (e.key === 'Escape' && !mod && !e.shiftKey) return 'exit';
  return undefined;
}
