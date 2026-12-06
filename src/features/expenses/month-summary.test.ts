import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { date, expenseRecord, versionRecord } from "./expense-records.fake.ts";
import { monthSummary } from "./month-summary.ts";

const month = (value: string) => Temporal.PlainYearMonth.from(value);

const rent = expenseRecord("rent-id", [versionRecord({ anchorDate: date("2026-12-01") })]);
const shop = expenseRecord(
  "shop-id",
  [
    versionRecord({
      amountMinor: 10_000,
      frequency: { count: 1, unit: "week" },
      anchorDate: date("2026-12-04"),
      effectiveFrom: date("2026-11-01"),
    }),
  ],
  { name: "Food shop" },
);
const boiler = expenseRecord(
  "boiler-id",
  [
    versionRecord({
      amountMinor: 20_000,
      frequency: null,
      anchorDate: date("2026-12-11"),
      effectiveFrom: date("2026-12-11"),
    }),
  ],
  { name: "Boiler repair" },
);
const archived = expenseRecord("old-id", undefined, { archived: true, name: "Old" });

const expenses = [rent, shop, boiler, archived];
const TODAY = date("2026-12-11");

describe("monthSummary", () => {
  it("gives the total and the month before's total, leaving out archived expenses", () => {
    const summary = monthSummary(expenses, month("2026-12"), TODAY);

    assert.equal(summary.totalMinor, 95_000 + 4 * 10_000 + 20_000);
    assert.equal(summary.previousTotalMinor, 95_000 + 4 * 10_000);
  });

  it("counts payments due today and later as still to pay in the current month", () => {
    const summary = monthSummary(expenses, month("2026-12"), TODAY);

    assert.equal(summary.period, "current");
    assert.equal(summary.stillToPayMinor, 20_000 + 3 * 10_000);
  });

  it("gives every expense due on the next due date, from today", () => {
    const summary = monthSummary(expenses, month("2026-12"), TODAY);

    assert.equal(String(summary.nextDue?.date), "2026-12-11");
    assert.equal(summary.nextDue?.totalMinor, 30_000);
    assert.deepEqual(
      summary.nextDue?.expenses.map((expense) => expense.name),
      ["Food shop", "Boiler repair"],
    );
  });

  it("has nothing still to pay and no next due in a past month", () => {
    const summary = monthSummary(expenses, month("2026-11"), TODAY);

    assert.equal(summary.period, "past");
    assert.equal(summary.stillToPayMinor, 0);
    assert.equal(summary.nextDue, null);
  });

  it("counts the whole month as still to pay in a future month, and gives its first due date", () => {
    const summary = monthSummary(expenses, month("2027-01"), TODAY);

    assert.equal(summary.period, "future");
    assert.equal(summary.stillToPayMinor, summary.totalMinor);
    assert.equal(String(summary.nextDue?.date), "2027-01-01");
    assert.deepEqual(
      summary.nextDue?.expenses.map((expense) => expense.name),
      ["Rent", "Food shop"],
    );
  });

  it("has no next due when nothing is left this month", () => {
    const summary = monthSummary([rent], month("2026-12"), TODAY);

    assert.equal(summary.stillToPayMinor, 0);
    assert.equal(summary.nextDue, null);
  });

  it("counts a spread cost's share, not its real payment, in every card", () => {
    const insurance = expenseRecord(
      "insurance-id",
      [
        versionRecord({
          amountMinor: 48_000,
          frequency: { count: 1, unit: "year" },
          anchorDate: date("2026-12-20"),
          effectiveFrom: date("2026-01-01"),
        }),
      ],
      { name: "Car insurance" },
    );

    const summary = monthSummary([insurance], month("2026-12"), TODAY);

    assert.equal(summary.totalMinor, 4_000);
    assert.equal(summary.previousTotalMinor, 4_000);
    assert.equal(summary.stillToPayMinor, 4_000);
    assert.equal(String(summary.nextDue?.date), "2026-12-20");
    assert.equal(summary.nextDue?.totalMinor, 4_000);
  });

  it("treats a spread cost's share as paid once its day has passed", () => {
    const presents = expenseRecord(
      "presents-id",
      [
        versionRecord({
          amountMinor: 103_000,
          frequency: { count: 1, unit: "year" },
          anchorDate: date("2026-01-01"),
          effectiveFrom: date("2026-01-01"),
        }),
      ],
      { name: "Presents" },
    );

    const december = monthSummary([presents], month("2026-12"), TODAY);
    const january = monthSummary([presents], month("2027-01"), TODAY);

    assert.equal(december.totalMinor, 8_584);
    assert.equal(december.stillToPayMinor, 0);
    assert.equal(december.nextDue, null);
    assert.equal(january.stillToPayMinor, 8_584);
    assert.equal(january.nextDue?.totalMinor, 8_584);
  });
});
