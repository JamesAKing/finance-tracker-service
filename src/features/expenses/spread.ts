import type { Frequency } from "./due-dates.ts";

const MONTHS_PER_YEAR = 12;
const WEEKS_PER_YEAR = 52;
const SHORTEST_SPREAD = { week: 5, month: 2, year: 1 } as const;

export function isSpread(frequency: Frequency | null): frequency is Frequency {
  return frequency !== null && frequency.count >= SHORTEST_SPREAD[frequency.unit];
}

function perMonth({ count, unit }: Frequency) {
  switch (unit) {
    case "year":
      return { times: 1, every: count * MONTHS_PER_YEAR };
    case "month":
      return { times: 1, every: count };
    case "week":
      return { times: WEEKS_PER_YEAR, every: count * MONTHS_PER_YEAR };
  }
}

export function monthlyShare(amountMinor: number, frequency: Frequency) {
  const { times, every } = perMonth(frequency);
  return Math.ceil((amountMinor * times) / every);
}

export function shareDate(anchorDate: Temporal.PlainDate, month: Temporal.PlainYearMonth) {
  return month.toPlainDate({ day: Math.min(anchorDate.day, month.daysInMonth) });
}
