import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dueDatesIn, monthTotal, nextDueDates, type VersionSchedule } from "./due-dates.ts";

const date = (value: string) => Temporal.PlainDate.from(value);
const month = (value: string) => Temporal.PlainYearMonth.from(value);

function version(values: Partial<VersionSchedule> = {}): VersionSchedule {
  return {
    amountMinor: 10_000,
    frequency: { count: 1, unit: "month" },
    anchorDate: date("2026-01-31"),
    endDate: null,
    effectiveFrom: date("2020-01-01"),
    effectiveTo: null,
    ...values,
  };
}

function datesIn(schedule: VersionSchedule, from: string, to: string) {
  return dueDatesIn(schedule, date(from), date(to)).map(String);
}

function datesInMonth(schedule: VersionSchedule, yearMonth: string) {
  return monthTotal({ archived: false, versions: [schedule] }, month(yearMonth)).payments.map(
    (payment) => String(payment.dueDate),
  );
}

describe("dueDatesIn", () => {
  describe("monthly", () => {
    it("follows the feature doc: 31 Jan, then 28 Feb, then 31 Mar", () => {
      assert.deepEqual(datesIn(version(), "2026-01-01", "2026-03-31"), [
        "2026-01-31",
        "2026-02-28",
        "2026-03-31",
      ]);
    });

    it("goes back to the 31st after a short month, counting from the anchor", () => {
      assert.deepEqual(datesIn(version(), "2026-04-01", "2026-05-31"), [
        "2026-04-30",
        "2026-05-31",
      ]);
    });

    it("uses 29 February in a leap year", () => {
      assert.deepEqual(datesInMonth(version({ anchorDate: date("2028-01-31") }), "2028-02"), [
        "2028-02-29",
      ]);
    });

    it("keeps a mid-month day the same in every month", () => {
      const rent = version({ anchorDate: date("2026-01-15") });

      assert.deepEqual(datesIn(rent, "2026-01-01", "2026-04-30"), [
        "2026-01-15",
        "2026-02-15",
        "2026-03-15",
        "2026-04-15",
      ]);
    });

    it("gives one date a month for two years without drifting", () => {
      const dates = datesIn(version(), "2026-01-01", "2027-12-31");

      assert.equal(dates.length, 24);
      assert.equal(dates.at(-1), "2027-12-31");
      assert.ok(dates.includes("2027-02-28"));
      assert.ok(dates.includes("2027-06-30"));
    });

    it("every 3 months", () => {
      const quarterly = version({
        anchorDate: date("2026-01-15"),
        frequency: { count: 3, unit: "month" },
      });

      assert.deepEqual(datesIn(quarterly, "2026-01-01", "2026-12-31"), [
        "2026-01-15",
        "2026-04-15",
        "2026-07-15",
        "2026-10-15",
      ]);
    });
  });

  describe("weekly", () => {
    it("every week from the anchor", () => {
      const weekly = version({
        anchorDate: date("2026-12-04"),
        frequency: { count: 1, unit: "week" },
      });

      assert.deepEqual(datesInMonth(weekly, "2026-12"), [
        "2026-12-04",
        "2026-12-11",
        "2026-12-18",
        "2026-12-25",
      ]);
    });

    it("every 6 weeks, across month ends", () => {
      const sixWeekly = version({
        anchorDate: date("2026-01-05"),
        frequency: { count: 6, unit: "week" },
      });

      assert.deepEqual(datesIn(sixWeekly, "2026-01-01", "2026-04-30"), [
        "2026-01-05",
        "2026-02-16",
        "2026-03-30",
      ]);
    });
  });

  describe("yearly", () => {
    it("is due on 28 Feb in normal years and 29 Feb in leap years when anchored on 29 Feb", () => {
      const leapDay = version({
        anchorDate: date("2028-02-29"),
        frequency: { count: 1, unit: "year" },
      });

      assert.deepEqual(datesIn(leapDay, "2027-01-01", "2032-12-31"), [
        "2027-02-28",
        "2028-02-29",
        "2029-02-28",
        "2030-02-28",
        "2031-02-28",
        "2032-02-29",
      ]);
    });
  });

  describe("before the anchor", () => {
    it("runs back from the anchor inside the version's dates", () => {
      const rent = version({ anchorDate: date("2027-01-01"), effectiveFrom: date("2026-12-01") });

      assert.deepEqual(datesInMonth(rent, "2026-12"), ["2026-12-01"]);
    });

    it("keeps month ends when running back", () => {
      const rent = version({ anchorDate: date("2026-03-31"), effectiveFrom: date("2026-02-01") });

      assert.deepEqual(datesInMonth(rent, "2026-02"), ["2026-02-28"]);
    });

    it("runs weekly dates back too", () => {
      const weekly = version({
        anchorDate: date("2026-12-18"),
        frequency: { count: 1, unit: "week" },
        effectiveFrom: date("2026-12-01"),
      });

      assert.deepEqual(datesInMonth(weekly, "2026-12"), [
        "2026-12-04",
        "2026-12-11",
        "2026-12-18",
        "2026-12-25",
      ]);
    });
  });

  describe("the version's dates", () => {
    it("counts a payment due on the end date", () => {
      const ending = version({ anchorDate: date("2026-01-28"), endDate: date("2026-02-28") });

      assert.deepEqual(datesIn(ending, "2026-01-01", "2026-04-30"), ["2026-01-28", "2026-02-28"]);
    });

    it("counts a payment due on the last effective day", () => {
      const ending = version({ anchorDate: date("2026-01-28"), effectiveTo: date("2026-02-28") });

      assert.deepEqual(datesIn(ending, "2026-01-01", "2026-04-30"), ["2026-01-28", "2026-02-28"]);
    });

    it("skips a payment due before the version starts", () => {
      const starting = version({
        anchorDate: date("2026-01-01"),
        effectiveFrom: date("2026-01-02"),
      });

      assert.deepEqual(datesInMonth(starting, "2026-01"), []);
      assert.deepEqual(datesInMonth(starting, "2026-02"), ["2026-02-01"]);
    });

    it("returns nothing when the range is outside the version", () => {
      const ended = version({ effectiveTo: date("2025-12-31") });

      assert.deepEqual(datesIn(ended, "2026-01-01", "2026-12-31"), []);
    });
  });

  describe("ad hoc", () => {
    const oneOff = version({ frequency: null, anchorDate: date("2026-03-10") });

    it("is due once, on its date", () => {
      assert.deepEqual(datesIn(oneOff, "2026-01-01", "2026-12-31"), ["2026-03-10"]);
    });

    it("is not due in other months", () => {
      assert.deepEqual(datesInMonth(oneOff, "2026-04"), []);
    });

    it("is not due before its version starts", () => {
      assert.deepEqual(
        datesInMonth({ ...oneOff, effectiveFrom: date("2026-03-11") }, "2026-03"),
        [],
      );
    });
  });
});

describe("monthTotal", () => {
  it("gives the total and each payment, like £400 (4 × £100)", () => {
    const weekly = version({
      anchorDate: date("2026-12-04"),
      frequency: { count: 1, unit: "week" },
    });

    const total = monthTotal({ archived: false, versions: [weekly] }, month("2026-12"));

    assert.equal(total.totalMinor, 40_000);
    assert.equal(total.payments.length, 4);
    assert.ok(total.payments.every((payment) => payment.amountMinor === 10_000));
  });

  it("uses the amount in effect on each due date when the price changes mid-month", () => {
    const before = version({
      amountMinor: 1_000,
      anchorDate: date("2026-03-02"),
      frequency: { count: 1, unit: "week" },
      effectiveTo: date("2026-03-14"),
    });
    const after = {
      ...before,
      amountMinor: 1_200,
      effectiveFrom: date("2026-03-15"),
      effectiveTo: null,
    };

    const total = monthTotal({ archived: false, versions: [after, before] }, month("2026-03"));

    assert.deepEqual(
      total.payments.map((payment) => [String(payment.dueDate), payment.amountMinor]),
      [
        ["2026-03-02", 1_000],
        ["2026-03-09", 1_000],
        ["2026-03-16", 1_200],
        ["2026-03-23", 1_200],
        ["2026-03-30", 1_200],
      ],
    );
    assert.equal(total.totalMinor, 5_600);
  });

  it("uses the old amount for a payment due before a rise later in the month", () => {
    const before = version({ anchorDate: date("2026-01-01"), effectiveTo: date("2026-03-14") });
    const after = {
      ...before,
      amountMinor: 12_000,
      effectiveFrom: date("2026-03-15"),
      effectiveTo: null,
    };

    const march = monthTotal({ archived: false, versions: [before, after] }, month("2026-03"));
    const april = monthTotal({ archived: false, versions: [before, after] }, month("2026-04"));

    assert.equal(march.totalMinor, 10_000);
    assert.equal(april.totalMinor, 12_000);
  });

  it("is zero for an archived expense, even in past months", () => {
    const total = monthTotal({ archived: true, versions: [version()] }, month("2026-01"));

    assert.deepEqual(total, { totalMinor: 0, payments: [] });
  });

  it("is zero in a month with no payments", () => {
    const total = monthTotal({ archived: false, versions: [] }, month("2026-01"));

    assert.deepEqual(total, { totalMinor: 0, payments: [] });
  });
});

describe("nextDueDates", () => {
  const next = (versions: VersionSchedule[], from: string, archived = false) =>
    nextDueDates({ archived, versions }, date(from), 3).map(String);

  it("gives the next 3 due dates from a day, counting that day", () => {
    assert.deepEqual(next([version()], "2026-02-28"), ["2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("follows every 6 weeks", () => {
    const sixWeekly = version({
      anchorDate: date("2026-01-05"),
      frequency: { count: 6, unit: "week" },
    });

    assert.deepEqual(next([sixWeekly], "2026-01-06"), ["2026-02-16", "2026-03-30", "2026-05-11"]);
  });

  it("stops at the end date", () => {
    const ending = version({ anchorDate: date("2026-01-15"), endDate: date("2026-02-15") });

    assert.deepEqual(next([ending], "2026-01-01"), ["2026-01-15", "2026-02-15"]);
  });

  it("moves on to the next version", () => {
    const before = version({ anchorDate: date("2026-01-15"), effectiveTo: date("2026-02-28") });
    const after = version({
      anchorDate: date("2026-03-01"),
      effectiveFrom: date("2026-03-01"),
      frequency: { count: 1, unit: "year" },
    });

    assert.deepEqual(next([after, before], "2026-02-01"), [
      "2026-02-15",
      "2026-03-01",
      "2027-03-01",
    ]);
  });

  it("gives a one-off's date until it has passed", () => {
    const oneOff = version({ frequency: null, anchorDate: date("2026-03-10") });

    assert.deepEqual(next([oneOff], "2026-01-01"), ["2026-03-10"]);
    assert.deepEqual(next([oneOff], "2026-03-10"), ["2026-03-10"]);
    assert.deepEqual(next([oneOff], "2026-03-11"), []);
  });

  it("gives nothing for an archived expense", () => {
    assert.deepEqual(next([version()], "2026-01-01", true), []);
  });
});
