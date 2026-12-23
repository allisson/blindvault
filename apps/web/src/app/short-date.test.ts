import { describe, expect, it } from 'vitest';

import { datedYear, dayTime, shortDate } from './short-date';

// Local-time dates, so the result does not depend on the machine's time zone.
const now = new Date(2026, 10, 30, 12, 0);

describe('shortDate (D318)', () => {
  it('writes the day and the abbreviated month in the current year', () => {
    expect(shortDate('en', new Date(2026, 10, 27, 9, 30), now)).toBe('Nov 27');
    expect(shortDate('pt-BR', new Date(2026, 10, 27, 9, 30), now)).toBe('27 nov.');
    expect(shortDate('pt-BR', new Date(2026, 0, 3), now)).toBe('3 jan.');
  });

  it('adds the year when it is not the current one', () => {
    expect(shortDate('en', new Date(2025, 10, 27), now)).toBe('Nov 27, 2025');
    expect(shortDate('pt-BR', new Date(2025, 10, 27), now)).toBe('27 nov. 2025');
    expect(shortDate('pt-BR', new Date(2027, 0, 3), now)).toBe('3 jan. 2027');
  });

  it('takes a timestamp as well as a date', () => {
    expect(shortDate('en', new Date(2026, 10, 27).getTime(), now)).toBe('Nov 27');
  });

  it('keeps the first and the last day of the year in their own year', () => {
    expect(shortDate('en', new Date(2026, 0, 1), now)).toBe('Jan 1');
    expect(shortDate('en', new Date(2025, 11, 31, 23, 59), now)).toBe('Dec 31, 2025');
  });
});

describe('dayTime (D369)', () => {
  it('names today, and dates any other day, each with its time', () => {
    const at = new Date(2026, 10, 30, 0, 5).getTime();
    expect(dayTime('pt-BR', at, now.getTime())).toBe('hoje, 00:05');
    expect(dayTime('en', at, now.getTime())).toMatch(/^today, 12:05\sAM$/);
    const yesterday = new Date(2026, 10, 29, 23, 59).getTime();
    expect(dayTime('pt-BR', yesterday, now.getTime())).toBe('29 nov., 23:59');
  });
});

describe('datedYear (D368)', () => {
  it('writes the year in the current one too, in Portuguese without "de"', () => {
    expect(datedYear('en', new Date(2026, 10, 27))).toBe('Nov 27, 2026');
    expect(datedYear('pt-BR', new Date(2026, 10, 27))).toBe('27 nov. 2026');
  });
});
