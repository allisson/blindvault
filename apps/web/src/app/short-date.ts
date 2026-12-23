/**
 * A date short enough for a row's value (D318): the day and the abbreviated month, and the year only
 * when it is not the current one. "Nov 27" and "27 nov." in this year, "Nov 27, 2025" and
 * "27 nov. 2025" in another. Portuguese writes it without the "de" the long form carries.
 */
export function shortDate(
  language: string,
  at: number | Date,
  now: number | Date = Date.now(),
): string {
  const date = new Date(at);
  return date.getFullYear() === new Date(now).getFullYear()
    ? write(language, date, { day: 'numeric', month: 'short' })
    : datedYear(language, date);
}

/**
 * That date and its time, which tells two syncs of one day apart (D226), today by its name:
 * "today, 2:10 PM" and "hoje, 14:10" (D369).
 */
export function dayTime(language: string, at: number, now: number = Date.now()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString();
  const day = today
    ? new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(0, 'day')
    : shortDate(language, at, now);
  return `${day}, ${new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(at)}`;
}

/** The same with its year always: "Nov 27, 2026" and "27 nov. 2026" (D368). */
export function datedYear(language: string, at: number | Date): string {
  return write(language, new Date(at), { day: 'numeric', month: 'short', year: 'numeric' });
}

function write(language: string, date: Date, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(language, options)
    .formatToParts(date)
    .map((part) => (part.type === 'literal' && /\p{L}/u.test(part.value) ? ' ' : part.value))
    .join('');
}
