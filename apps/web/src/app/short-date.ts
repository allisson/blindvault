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
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(language, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' as const }),
  })
    .formatToParts(date)
    .map((part) => (part.type === 'literal' && /\p{L}/u.test(part.value) ? ' ' : part.value))
    .join('');
}
