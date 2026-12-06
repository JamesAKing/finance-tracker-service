import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { date, expenseRecord, versionRecord } from "./expense-records.fake.ts";
import { currentVersion, monthlyView, statusOf } from "./expense-views.ts";

const EXPENSE_ID = "3d4e5f60-7182-4c93-8da4-c5d6e7f8091a";
const month = (value: string) => Temporal.PlainYearMonth.from(value);

const priceRise = expenseRecord(EXPENSE_ID, [
  versionRecord({ effectiveTo: date("2026-03-14") }),
  versionRecord({ version: 2, amountMinor: 99_000, effectiveFrom: date("2026-03-15") }),
]);

describe("currentVersion", () => {
  it("is the version in effect today", () => {
    assert.equal(currentVersion(priceRise, date("2026-03-14")).version, 1);
    assert.equal(currentVersion(priceRise, date("2026-03-15")).version, 2);
  });

  it("is the first version before the expense starts", () => {
    assert.equal(currentVersion(priceRise, date("2025-12-31")).version, 1);
  });
});

describe("statusOf", () => {
  const withEnd = (endDate: string) =>
    expenseRecord(EXPENSE_ID, [versionRecord({ endDate: date(endDate) })]);

  it("is active with no end date", () => {
    assert.equal(statusOf(expenseRecord(EXPENSE_ID), date("2026-12-06")), "active");
  });

  it("is ending until the end date has passed", () => {
    assert.equal(statusOf(withEnd("2026-12-06"), date("2026-12-06")), "ending");
  });

  it("is ended after the end date", () => {
    assert.equal(statusOf(withEnd("2026-12-05"), date("2026-12-06")), "ended");
  });

  it("is active for a one-off until its date, then ended", () => {
    const oneOff = expenseRecord(EXPENSE_ID, [
      versionRecord({ frequency: null, anchorDate: date("2026-12-06") }),
    ]);

    assert.equal(statusOf(oneOff, date("2026-12-06")), "active");
    assert.equal(statusOf(oneOff, date("2026-12-07")), "ended");
  });
});

describe("monthlyView", () => {
  it("shows the latest version in the month, with each payment at its own price", () => {
    const view = monthlyView(
      expenseRecord(EXPENSE_ID, [
        versionRecord({ anchorDate: date("2026-01-01"), effectiveTo: date("2026-03-14") }),
        versionRecord({
          version: 2,
          amountMinor: 99_000,
          anchorDate: date("2026-03-20"),
          effectiveFrom: date("2026-03-15"),
        }),
      ]),
      month("2026-03"),
    );

    assert.equal(view?.version.version, 2);
    assert.equal(view?.totalMinor, 95_000 + 99_000);
    assert.equal(view?.paymentCount, 2);
    assert.deepEqual(view?.dueDates.map(String), ["2026-03-01", "2026-03-20"]);
  });

  it("leaves out an expense with no payment that month", () => {
    const oneOff = expenseRecord(EXPENSE_ID, [
      versionRecord({ frequency: null, anchorDate: date("2026-03-10") }),
    ]);

    assert.equal(monthlyView(oneOff, month("2026-04")), undefined);
  });

  it("leaves out an archived expense", () => {
    const archived = expenseRecord(EXPENSE_ID, undefined, { archived: true });

    assert.equal(monthlyView(archived, month("2026-03")), undefined);
  });
});
