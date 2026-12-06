import { monthTotal } from "./due-dates.ts";
import type { ExpenseRecord, ExpenseVersionRecord } from "./expenses-repository.ts";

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

  return (
    compare(version.effectiveFrom, lastDay) <= 0 &&
    (version.effectiveTo === null || compare(version.effectiveTo, firstDay) >= 0)
  );
}

export function monthlyView(expense: ExpenseRecord, month: Temporal.PlainYearMonth) {
  const { totalMinor, payments } = monthTotal(expense, month);
  if (payments.length === 0) return undefined;

  const inMonth = expense.versions.filter((version) => appliesIn(version, month));
  const shown = inMonth.toSorted(byEffectiveFrom).at(-1) ?? firstVersion(expense);

  return {
    version: shown,
    totalMinor,
    paymentCount: payments.length,
    dueDates: payments.map((payment) => payment.dueDate),
  };
}
