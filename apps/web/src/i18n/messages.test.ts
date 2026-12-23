import { FIELD_TYPES, TEMPLATES } from '@blindvault/vault';
import { describe, expect, it } from 'vitest';

import { LANGUAGES, MESSAGES, format, pickLanguage, roleName } from './messages';

/** Every leaf as `[path, value]`; paths join with `/`, since role keys contain dots. */
function leaves(value: unknown, prefix = ''): [string, unknown][] {
  if (typeof value !== 'object' || value === null) return [[prefix, value]];
  return Object.entries(value).flatMap(([k, v]) => leaves(v, `${prefix}/${k}`));
}

describe('UI copy (D165)', () => {
  it('has the same keys, all non-empty, in every language', () => {
    const en = leaves(MESSAGES.en)
      .map(([path]) => path)
      .sort();
    for (const language of LANGUAGES) {
      const all = leaves(MESSAGES[language]);
      expect(all.map(([path]) => path).sort()).toEqual(en);
      for (const [, value] of all) {
        expect(typeof value === 'string' && value.trim().length > 0).toBe(true);
      }
    }
  });

  it('names every template and every template role, in every language', () => {
    for (const language of LANGUAGES) {
      const m = MESSAGES[language];
      for (const t of TEMPLATES) {
        expect(Object.hasOwn(m.templates, t.id)).toBe(true);
        for (const r of t.roles) expect(roleName(m, t.id, r.role)).toBeTruthy();
      }
      expect(roleName(m, 'login', 'unknown')).toBeUndefined();
      expect(roleName(m, 'login', 'constructor')).toBeUndefined();
    }
    const known = TEMPLATES.flatMap((t) => t.roles.map((r) => `${t.id}.${r.role}`)).sort();
    expect(Object.keys(MESSAGES.en.roles).sort()).toEqual(known);
  });

  it('writes apostrophes as ’ and a path in the app with →, in every language (D312)', () => {
    for (const language of LANGUAGES) {
      for (const [path, value] of leaves(MESSAGES[language])) {
        expect(String(value), path).not.toMatch(/\p{L}'\p{L}/u);
        expect(String(value), path).not.toContain(' › ');
      }
    }
  });

  it('uses the glossary’s pt-BR terms, and sends to Devices, not Settings (D316)', () => {
    for (const [path, value] of leaves(MESSAGES['pt-BR'])) {
      expect(String(value), path).not.toMatch(/dispositivo|readmi/i);
    }
    for (const language of LANGUAGES) {
      for (const [path, value] of leaves(MESSAGES[language])) {
        expect(String(value), path).not.toMatch(/(Settings|Configurações) → (Devices|Aparelhos)/);
      }
    }
  });

  it('picks the first supported language of the browser, en otherwise', () => {
    expect(pickLanguage(['pt-BR', 'en'])).toBe('pt-BR');
    expect(pickLanguage(['pt-PT'])).toBe('pt-BR');
    expect(pickLanguage(['fr-FR', 'en-GB', 'pt-BR'])).toBe('en');
    expect(pickLanguage(['fr-FR'])).toBe('en');
    expect(pickLanguage([])).toBe('en');
  });

  it('names every field type, in every language', () => {
    for (const language of LANGUAGES) {
      expect(Object.keys(MESSAGES[language].fieldTypes).sort()).toEqual([...FIELD_TYPES].sort());
    }
  });

  it('sums a merge without a plural that a count of 1 contradicts', () => {
    const one = { added: '1', replaced: '1' };
    expect(format(MESSAGES.en.merge.done, one)).toBe('Merged. Added: 1. Replaced: 1.');
    expect(format(MESSAGES['pt-BR'].merge.done, one)).toBe(
      'Mesclado. Adicionados: 1. Substituídos: 1.',
    );
  });

  it('makes a {count} agree with its noun, singular and plural (D369)', () => {
    for (const language of LANGUAGES) {
      for (const [path, value] of leaves(MESSAGES[language])) {
        // The noun beside a count is written in both forms, never in one alone.
        expect(String(value), path).not.toMatch(/\{count\} \p{L}/u);
        for (const [choice] of String(value).matchAll(/\{[^}]*\|[^}]*\}/g)) {
          expect(choice, path).toMatch(/^\{(count|n)\|[^|]+\|[^|]+\}$/);
        }
      }
    }
    const { en, 'pt-BR': pt } = MESSAGES;
    const counted = (text: string) => ['0', '1', '2'].map((count) => format(text, { count }));
    expect(counted(en.vault.itemCount)).toEqual(['0 items', '1 item', '2 items']);
    expect(counted(pt.vault.itemCount)).toEqual(['0 itens', '1 item', '2 itens']);
    expect(counted(pt.bulk.count).slice(1)).toEqual(['1 item marcado', '2 itens marcados']);
    expect(counted(pt.health.group)[2]).toBe('Mesma senha em 2 logins');
    expect(format(pt.settings.devicesRetiredCount, { n: '1' })).toBe(
      '1 aparelho aposentado não aparece aqui',
    );
    expect(format(MESSAGES['pt-BR'].readmission.rejected, { n: '1', records: 'Item ab' })).toBe(
      'Registros do outro aparelho rejeitados e não mesclados (1): Item ab. O resto foi mesclado.',
    );
  });

  it('fills placeholders, leaving unknown ones as they are', () => {
    expect(format('{bits} bits, {x}', { bits: '66' })).toBe('66 bits, {x}');
    expect(format('{x|a|b}', {})).toBe('{x|a|b}');
  });
});
