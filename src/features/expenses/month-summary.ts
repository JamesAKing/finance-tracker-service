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

function paymentsIn(expenses: ExpenseRecord[], month: Temporal.PlainYearMonth): DuePayment[] {
  return expenses
    .flatMap(({ id, name, ...expense }) =>
      monthTotal(expense, month).payments.map((payment) => ({ id, name, ...payment })),
    )
    .sort((a, b) => compareDates(a.dueDate, b.dueDate));
}

function totalToPutAside(expenses: ExpenseRecord[], month: Temporal.PlainYearMonth) {
  return expenses.reduce(
    (total, expense) => total + (monthlyView(expense, month)?.totalMinor ?? 0),
    0,
  );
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
  const payments = paymentsIn(expenses, month);
  const period = periodOf(month, today);
  const notYetPaid =
    period === "current"
      ? payments.filter((payment) => compareDates(payment.dueDate, today) >= 0)
      : payments;

  return {
    period,
    totalMinor: totalToPutAside(expenses, month),
    previousTotalMinor: totalToPutAside(expenses, month.subtract({ months: 1 })),
    stillToPayMinor: period === "past" ? 0 : sum(notYetPaid),
    nextDue: period === "past" ? null : firstDue(notYetPaid),
  };
}
