import { monthTotal } from "./due-dates.ts";
import type { ExpenseRecord, ExpenseVersionRecord } from "./expenses-repository.ts";
import { isSpread, monthlyShare, shareDate } from "./spread.ts";

export type ExpenseStatus = "active" | "ending" | "ended";

const compare = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);

function byEffectiveFrom(a: ExpenseVersionRecord, b: ExpenseVersionRecord) {
  return compare(a.effectiveFrom, b.effectiveFrom);
}

function firstVersion(expense: ExpenseRecord) {
  const [first] = expense.versions.toSorted(byEffectiveFrom);
  if (!first) throw new Error(`Expense ${expense.id} has no versions`);
  return first;
}

function latestStartingBy(versions: ExpenseVersionRecord[], date: Temporal.PlainDate) {
  return versions
    .filter((version) => compare(version.effectiveFrom, date) <= 0)
    .toSorted(byEffectiveFrom)
    .at(-1);
}

export function currentVersion(expense: ExpenseRecord, today: Temporal.PlainDate) {
  return latestStartingBy(expense.versions, today) ?? firstVersion(expense);
}

export function statusOf(expense: ExpenseRecord, today: Temporal.PlainDate): ExpenseStatus {
  const { frequency, anchorDate, endDate } = currentVersion(expense, today);
  const lastDay = frequency ? endDate : anchorDate;

  if (lastDay === null) return "active";
  if (compare(lastDay, today) < 0) return "ended";
  return frequency ? "ending" : "active";
}

function appliesIn(version: ExpenseVersionRecord, month: Temporal.PlainYearMonth) {
  const firstDay = month.toPlainDate({ day: 1 });
  const lastDay = month.toPlainDate({ day: month.daysInMonth });

  const ends = [version.effectiveTo, version.endDate].filter((date) => date !== null);

  return (
    compare(version.effectiveFrom, lastDay) <= 0 && ends.every((end) => compare(end, firstDay) >= 0)
  );
}

function spreadView(version: ExpenseVersionRecord, month: Temporal.PlainYearMonth) {
  if (!isSpread(version.frequency)) return undefined;

  return {
    version,
    totalMinor: monthlyShare(version.amountMinor, version.frequency),
    paymentCount: 1,
    dueDates: [shareDate(version.anchorDate, month)],
    spread: true,
  };
}

export function monthlyView(expense: ExpenseRecord, month: Temporal.PlainYearMonth) {
  if (expense.archived) return undefined;

  const inMonth = expense.versions.filter((version) => appliesIn(version, month));
  const latest = inMonth.toSorted(byEffectiveFrom).at(-1);
  const spread = latest && spreadView(latest, month);
  if (spread) return spread;

  const { totalMinor, payments } = monthTotal(expense, month);
  if (payments.length === 0) return undefined;

  return {
    version: latest ?? firstVersion(expense),
    totalMinor,
    paymentCount: payments.length,
    dueDates: payments.map((payment) => payment.dueDate),
    spread: false,
  };
}
