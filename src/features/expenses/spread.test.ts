import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSpread, monthlyShare, shareDate } from "./spread.ts";

describe("isSpread", () => {
  it("spreads costs that come less often than monthly", () => {
    assert.equal(isSpread({ count: 1, unit: "year" }), true);
    assert.equal(isSpread({ count: 2, unit: "month" }), true);
    assert.equal(isSpread({ count: 3, unit: "month" }), true);
    assert.equal(isSpread({ count: 5, unit: "week" }), true);
    assert.equal(isSpread({ count: 6, unit: "week" }), true);
  });

  it("leaves monthly, weekly and one-off costs as real payments", () => {
    assert.equal(isSpread({ count: 1, unit: "month" }), false);
    assert.equal(isSpread({ count: 1, unit: "week" }), false);
    assert.equal(isSpread({ count: 4, unit: "week" }), false);
    assert.equal(isSpread(null), false);
  });
});

describe("monthlyShare", () => {
  it("divides the cost per year by 12", () => {
    assert.equal(monthlyShare(48_000, { count: 1, unit: "year" }), 4_000);
    assert.equal(monthlyShare(9_000, { count: 3, unit: "month" }), 3_000);
    assert.equal(monthlyShare(48_000, { count: 2, unit: "year" }), 2_000);
  });

  it("rounds up to the penny", () => {
    assert.equal(monthlyShare(1_500, { count: 6, unit: "week" }), 1_084);
    assert.equal(monthlyShare(1_000, { count: 1, unit: "year" }), 84);
  });
});

describe("shareDate", () => {
  const month = (value: string) => Temporal.PlainYearMonth.from(value);

  it("uses the anchor's day in each month", () => {
    assert.equal(
      String(shareDate(Temporal.PlainDate.from("2027-03-01"), month("2026-12"))),
      "2026-12-01",
    );
  });

  it("uses the last day of a short month", () => {
    assert.equal(
      String(shareDate(Temporal.PlainDate.from("2026-01-31"), month("2027-02"))),
      "2027-02-28",
    );
  });
});
