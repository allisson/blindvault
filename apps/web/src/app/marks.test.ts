import { describe, expect, it } from 'vitest';

import {
  type Marks,
  NO_MARKS,
  extend,
  markAll,
  marked,
  marksKey,
  marksScope,
  toggle,
} from './marks';

const key = (
  k: string,
  mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {},
) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

const ROWS = ['a', 'b', 'c', 'd', 'e'];

describe('marked items (D347)', () => {
  const all = marksScope({ name: 'vault' }, '', undefined);

  it('has a new scope for another list, folder, search or type filter', () => {
    const scopes = [
      all,
      marksScope({ name: 'trash' }, '', undefined),
      marksScope({ name: 'folder', id: new Uint8Array([1]) }, '', undefined),
      marksScope({ name: 'folder', id: new Uint8Array([2]) }, '', undefined),
      marksScope({ name: 'vault' }, 'mail', undefined),
      marksScope({ name: 'vault' }, '', 'login'),
    ];
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(marksScope({ name: 'vault' }, ' mail ', undefined)).toBe(scopes[4]);
  });

  it('forgets the marks of another scope', () => {
    const marks = toggle(NO_MARKS, all, ROWS, 'b');
    expect(marked(marks, all, ROWS)).toEqual(['b']);
    const trash = marksScope({ name: 'trash' }, '', undefined);
    expect(marked(marks, trash, ROWS)).toEqual([]);
    expect(marked(toggle(marks, trash, ROWS, 'c'), trash, ROWS)).toEqual(['c']);
  });

  it('keeps only the marked rows still shown, in the order shown', () => {
    let marks: Marks = NO_MARKS;
    for (const id of ['d', 'a', 'c']) marks = toggle(marks, all, ROWS, id);
    expect(marked(marks, all, ROWS)).toEqual(['a', 'c', 'd']);
    expect(marked(marks, all, ['a', 'b', 'd'])).toEqual(['a', 'd']);
  });

  it('toggles a row and makes it the anchor of a Shift range', () => {
    let marks = toggle(NO_MARKS, all, ROWS, 'b');
    marks = toggle(marks, all, ROWS, 'b');
    expect(marked(marks, all, ROWS)).toEqual([]);
    marks = toggle(marks, all, ROWS, 'd');
    marks = extend(marks, all, ROWS, 'b');
    expect(marked(marks, all, ROWS)).toEqual(['b', 'c', 'd']);
    marks = extend(marks, all, ROWS, 'e');
    expect(marked(marks, all, ROWS)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('marks the row alone on Shift with no anchor in the scope', () => {
    const other = toggle(NO_MARKS, marksScope({ name: 'trash' }, '', undefined), ROWS, 'a');
    expect(marked(extend(other, all, ROWS, 'c'), all, ROWS)).toEqual(['c']);
  });

  it('marks every row shown', () => {
    expect(marked(markAll(all, ROWS), all, ROWS)).toEqual(ROWS);
  });

  it('reads Space, Ctrl/⌘ + A and Esc, and nothing else', () => {
    expect(marksKey(key(' '))).toBe('toggle');
    expect(marksKey(key('a', { ctrlKey: true }))).toBe('all');
    expect(marksKey(key('A', { metaKey: true }))).toBe('all');
    expect(marksKey(key('Escape'))).toBe('exit');
    for (const k of [
      key('a'),
      key(' ', { shiftKey: true }),
      key(' ', { ctrlKey: true }),
      key('a', { ctrlKey: true, shiftKey: true }),
      key('a', { ctrlKey: true, altKey: true }),
      key('Escape', { ctrlKey: true }),
      key('Enter'),
    ]) {
      expect(marksKey(k)).toBeUndefined();
    }
  });
});
