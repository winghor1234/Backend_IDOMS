/** Date-only values (`@db.Date`) travel as `YYYY-MM-DD` and are stored as UTC midnight. */
export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

export const parseDate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);

/** Today as a UTC-midnight date, comparable with `@db.Date` columns. */
export const todayUtc = (now: Date = new Date()): Date => parseDate(isoDate(now));
