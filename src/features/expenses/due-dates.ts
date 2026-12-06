export type IntervalUnit = "week" | "month" | "year";

export type Frequency = { count: number; unit: IntervalUnit };

export type VersionSchedule = {
  amountMinor: number;
  frequency: Frequency | null;
  anchorDate: Temporal.PlainDate;
  endDate: Temporal.PlainDate | null;
  effectiveFrom: Temporal.PlainDate;
  effectiveTo: Temporal.PlainDate | null;
};

export type ExpenseSchedule = {
  archived: boolean;
  versions: VersionSchedule[];
};

export type Payment = { dueDate: Temporal.PlainDate; amountMinor: number };

export type MonthTotal = { totalMinor: number; payments: Payment[] };

type DateWindow = { start: Temporal.PlainDate; end: Temporal.PlainDate };

const compare = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);

function latest(...dates: Temporal.PlainDate[]) {
  return dates.reduce((later, date) => (compare(date, later) > 0 ? date : later));
}

function earliest(...dates: (Temporal.PlainDate | null)[]) {
  return dates
    .filter((date) => date !== null)
    .reduce((earlier, date) => (compare(date, earlier) < 0 ? date : earlier));
}

function paymentWindow(
  version: VersionSchedule,
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
): DateWindow | undefined {
  const start = latest(from, version.effectiveFrom);
  const end = earliest(to, version.effectiveTo, version.endDate);
  return compare(start, end) <= 0 ? { start, end } : undefined;
}

function isInside(date: Temporal.PlainDate, { start, end }: DateWindow) {
  return compare(date, start) >= 0 && compare(date, end) <= 0;
}

function nthDueDate(anchor: Temporal.PlainDate, { count, unit }: Frequency, n: number) {
  const steps = n * count;
  switch (unit) {
    case "week":
      return anchor.add({ days: steps * 7 });
    case "month":
      return anchor.add({ months: steps });
    case "year":
      return anchor.add({ years: steps });
  }
}

function indexBefore(
  anchor: Temporal.PlainDate,
  { count, unit }: Frequency,
  date: Temporal.PlainDate,
) {
  if (unit === "week") {
    const days = anchor.until(date, { largestUnit: "days" }).days;
    return Math.floor(days / (count * 7)) - 1;
  }

  const monthsPerStep = unit === "year" ? count * 12 : count;
  const months = (date.year - anchor.year) * 12 + (date.month - anchor.month);
  return Math.floor(months / monthsPerStep) - 1;
}

export function dueDatesIn(
  version: VersionSchedule,
  from: Temporal.PlainDate,
  to: Temporal.PlainDate,
): Temporal.PlainDate[] {
  const window = paymentWindow(version, from, to);
  if (!window) return [];

  const { anchorDate, frequency } = version;
  if (!frequency) return isInside(anchorDate, window) ? [anchorDate] : [];

  const dates: Temporal.PlainDate[] = [];
  for (let n = indexBefore(anchorDate, frequency, window.start); ; n++) {
    const dueDate = nthDueDate(anchorDate, frequency, n);
    if (compare(dueDate, window.end) > 0) return dates;
    if (compare(dueDate, window.start) >= 0) dates.push(dueDate);
  }
}

export function monthTotal(expense: ExpenseSchedule, month: Temporal.PlainYearMonth): MonthTotal {
  if (expense.archived) return { totalMinor: 0, payments: [] };

  const from = month.toPlainDate({ day: 1 });
  const to = month.toPlainDate({ day: month.daysInMonth });

  const payments = expense.versions
    .flatMap((version) =>
      dueDatesIn(version, from, to).map((dueDate) => ({
        dueDate,
        amountMinor: version.amountMinor,
      })),
    )
    .sort((a, b) => compare(a.dueDate, b.dueDate));

  return {
    totalMinor: payments.reduce((total, payment) => total + payment.amountMinor, 0),
    payments,
  };
}

function searchEnd(version: VersionSchedule, from: Temporal.PlainDate, count: number) {
  if (!version.frequency) return version.anchorDate;

  const { count: step, unit } = version.frequency;
  return from.add({ [`${unit}s`]: step * (count + 1) });
}

export function nextDueDates(
  expense: ExpenseSchedule,
  from: Temporal.PlainDate,
  count: number,
): Temporal.PlainDate[] {
  if (expense.archived) return [];

  return expense.versions
    .flatMap((version) => dueDatesIn(version, from, searchEnd(version, from, count)))
    .sort(compare)
    .slice(0, count);
}
