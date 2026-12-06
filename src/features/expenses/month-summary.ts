import { monthTotal } from "./due-dates.ts";
import { monthlyView } from "./expense-views.ts";
import type { ExpenseRecord } from "./expenses-repository.ts";

export type MonthPeriod = "past" | "current" | "future";

type DuePayment = { id: string; name: string; dueDate: Temporal.PlainDate; amountMinor: number };

export type NextDue = {
  date: Temporal.PlainDate;
  totalMinor: number;
  expenses: { id: string; name: string; amountMinor: number }[];
};

export type MonthSummary = {
  period: MonthPeriod;
  totalMinor: number;
  previousTotalMinor: number;
  stillToPayMinor: number;
  nextDue: NextDue | null;
};

const compareDates = (a: Temporal.PlainDate, b: Temporal.PlainDate) =>
  Temporal.PlainDate.compare(a, b);

function amountsDue(expense: ExpenseRecord, month: Temporal.PlainYearMonth): DuePayment[] {
  const view = monthlyView(expense, month);
  if (!view) return [];

  const { id, name } = expense;
  if (view.spread) {
    return view.dueDates.map((dueDate) => ({ id, name, dueDate, amountMinor: view.totalMinor }));
  }
  return monthTotal(expense, month).payments.map((payment) => ({ id, name, ...payment }));
}

function amountsDueIn(expenses: ExpenseRecord[], month: Temporal.PlainYearMonth) {
  return expenses
    .flatMap((expense) => amountsDue(expense, month))
    .sort((a, b) => compareDates(a.dueDate, b.dueDate));
}

function sum(payments: DuePayment[]) {
  return payments.reduce((total, payment) => total + payment.amountMinor, 0);
}

function periodOf(month: Temporal.PlainYearMonth, today: Temporal.PlainDate): MonthPeriod {
  const order = Temporal.PlainYearMonth.compare(month, today.toPlainYearMonth());
  if (order < 0) return "past";
  return order === 0 ? "current" : "future";
}

function firstDue(payments: DuePayment[]): NextDue | null {
  const [first] = payments;
  if (!first) return null;

  const sameDay = payments.filter((payment) => compareDates(payment.dueDate, first.dueDate) === 0);
  return {
    date: first.dueDate,
    totalMinor: sum(sameDay),
    expenses: sameDay.map(({ id, name, amountMinor }) => ({ id, name, amountMinor })),
  };
}

export function monthSummary(
  expenses: ExpenseRecord[],
  month: Temporal.PlainYearMonth,
  today: Temporal.PlainDate,
): MonthSummary {
  const payments = amountsDueIn(expenses, month);
  const period = periodOf(month, today);
  const notYetPaid =
    period === "current"
      ? payments.filter((payment) => compareDates(payment.dueDate, today) >= 0)
      : payments;

  return {
    period,
    totalMinor: sum(payments),
    previousTotalMinor: sum(amountsDueIn(expenses, month.subtract({ months: 1 }))),
    stillToPayMinor: period === "past" ? 0 : sum(notYetPaid),
    nextDue: period === "past" ? null : firstDue(notYetPaid),
  };
}
