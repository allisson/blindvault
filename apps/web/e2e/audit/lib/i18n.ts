// The English accessible names the app's e2e helpers use, in the language of the run: `L(en)` finds
// the message whose English text is `en` and answers its pt-BR counterpart, walking `MESSAGES.en` and
// `MESSAGES['pt-BR']` in parallel. Where one English text has several translations the answer is a
// RegExp of them all; in an English run it is the text itself.

import { MESSAGES, format } from '../../../src/i18n/messages';

export type Language = 'en' | 'pt-BR';

let language: Language = 'en';

export function setLanguage(next: Language): void {
  language = next;
}

export function isPortuguese(): boolean {
  return language === 'pt-BR';
}

const translations = new Map<string, Set<string>>();

function walk(en: unknown, pt: unknown): void {
  if (typeof en === 'string' && typeof pt === 'string') {
    const seen = translations.get(en) ?? new Set<string>();
    seen.add(pt);
    translations.set(en, seen);
  } else if (typeof en === 'object' && en !== null && typeof pt === 'object' && pt !== null) {
    for (const [key, value] of Object.entries(en as Record<string, unknown>)) {
      walk(value, (pt as Record<string, unknown>)[key]);
    }
  }
}
walk(MESSAGES.en, MESSAGES['pt-BR']);

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Every text `en` has in the language of the run. */
export function variants(en: string): string[] {
  if (language === 'en') return [en];
  const found = translations.get(en);
  return found && found.size > 0 ? [...found] : [en];
}

/** `en` in the language of the run: a string, or a RegExp of the translations when there are several. */
export function L(en: string): string | RegExp {
  const all = variants(en);
  const [first] = all;
  if (all.length === 1 && first !== undefined) return first;
  return new RegExp(`^(?:${all.map(escapeRegExp).join('|')})$`);
}

/** The first translation of `en`, for a test id or a text typed into a field. */
export function Ls(en: string): string {
  return variants(en)[0] ?? en;
}

/** Any of the texts, anchored. */
export function anyOf(...texts: readonly string[]): RegExp {
  return new RegExp(`^(?:${texts.flatMap(variants).map(escapeRegExp).join('|')})$`);
}

/** A template such as `Back to {name}` in the language of the run, with any value in its holes. */
export function pattern(template: string): RegExp {
  const parts = variants(template).map((text) => escapeRegExp(text).replace(/\\\{\w+\\\}/g, '.+'));
  return new RegExp(`^(?:${parts.join('|')})$`);
}

/** A template with its holes filled, in the language of the run. */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return format(Ls(template), values);
}
