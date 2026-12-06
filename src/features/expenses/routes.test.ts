import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import createApp from "../../app.ts";
import type { Database } from "../../db/db.ts";
import { fixedClock } from "../../time/today.ts";
import { ACTIVE_SESSION_TOKEN, createFakeAuth } from "../auth/auth.fake.ts";
import { createRequireAuth, SESSION_COOKIE } from "../auth/require-auth.ts";
import { createFakeBankAccounts } from "../bank-accounts/bank-accounts.fake.ts";
import { createFakeCategories } from "../categories/categories.fake.ts";
import { createFakeIdempotencyKeys } from "../idempotency/idempotency.fake.ts";
import {
  CURRENT_ACCOUNT,
  date,
  expenseRecord,
  HOUSING,
  versionRecord,
} from "./expense-records.fake.ts";
import { createFakeExpenses, FAKE_EXPENSE_ID, MISSING_EXPENSE_ID } from "./expenses.fake.ts";

const CSRF_TOKEN = "test-csrf-token";
const TODAY = "2026-12-06";

const RENT_ID = FAKE_EXPENSE_ID;
const BOILER_ID = "4e5f6071-8293-4da4-9eb5-d6e7f8091a2b";

const rent = expenseRecord(RENT_ID);
const boilerRepair = expenseRecord(
  BOILER_ID,
  [
    versionRecord({
      amountMinor: 20_000,
      frequency: null,
      anchorDate: date("2026-11-20"),
      effectiveFrom: date("2026-11-20"),
    }),
  ],
  { name: "Boiler repair" },
);

const archivedGym = expenseRecord("5f607182-93a4-4eb5-8fc6-e7f8091a2b3c", undefined, {
  name: "Gym",
  archived: true,
  archivedAt: new Date("2026-11-01T09:00:00.000Z"),
});

const fake = createFakeExpenses([rent, boilerRepair, archivedGym]);
const auth = createFakeAuth().options;
const idempotencyKeys = createFakeIdempotencyKeys();

let server: Server;
let baseUrl: string;

before(() => {
  const app = createApp({
    db: {} as Database,
    auth,
    bankAccounts: createFakeBankAccounts().repository,
    categories: createFakeCategories().repository,
    expenses: fake.repository,
    idempotencyKeys,
    requireAuth: createRequireAuth(auth.sessions),
    clock: fixedClock(TODAY),
  });
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}/api/expenses`;
});

after(() => {
  server.close();
});

beforeEach(() => {
  idempotencyKeys.entries.clear();
  for (const method of [
    fake.forUser,
    fake.list,
    fake.find,
    fake.create,
    fake.update,
    fake.archive,
  ]) {
    method.mock.resetCalls();
  }
});

const signedIn = { Cookie: `${SESSION_COOKIE}=${ACTIVE_SESSION_TOKEN}` };

const signedInWithCsrf = {
  Cookie: `${SESSION_COOKIE}=${ACTIVE_SESSION_TOKEN}; __Host-csrf=${CSRF_TOKEN}`,
  "X-CSRF-Token": CSRF_TOKEN,
  "Content-Type": "application/json",
};

const get = (path: string) => fetch(`${baseUrl}${path}`, { headers: signedIn });

function create(body: unknown, idempotencyKey = "key-1") {
  return fetch(baseUrl, {
    method: "POST",
    headers: { ...signedInWithCsrf, "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

const monthlyRent = {
  type: "recurring",
  name: "Rent",
  amountMinor: 95_000,
  frequency: { count: 1, unit: "month" },
  nextDueDate: "2027-01-01",
  bankAccountId: CURRENT_ACCOUNT.id,
  categoryId: HOUSING.id,
};

const rentSummary = {
  id: RENT_ID,
  type: "recurring",
  name: "Rent",
  amountMinor: 95_000,
  frequency: { count: 1, unit: "month" },
  endDate: null,
  bankAccount: CURRENT_ACCOUNT,
  category: HOUSING,
  status: "active",
  nextDueDate: "2027-01-01",
  archivedAt: null,
  createdAt: "2026-01-01T09:00:00.000Z",
};

describe("GET /api/expenses", () => {
  it("returns 401 without a session", async () => {
    const res = await fetch(baseUrl);

    assert.equal(res.status, 401);
    assert.equal(fake.forUser.mock.callCount(), 0);
  });

  it("lists every expense with its current values, status and next due date", async () => {
    const res = await get("");

    assert.equal(res.status, 200);
    const [first, second] = (await res.json()) as Record<string, unknown>[];
    assert.deepEqual(first, rentSummary);
    assert.equal(second?.status, "ended");
    assert.equal(second?.nextDueDate, null);
    assert.deepEqual(fake.forUser.mock.calls[0]?.arguments, ["user-1"]);
    assert.deepEqual(fake.list.mock.calls[0]?.arguments, [undefined]);
  });

  for (const status of ["active", "archived"]) {
    it(`passes the ${status} filter through`, async () => {
      await get(`?status=${status}`);

      assert.deepEqual(fake.list.mock.calls[0]?.arguments, [status]);
    });
  }
});

describe("GET /api/expenses/monthly", () => {
  it("uses the current month when none is sent", async () => {
    const res = await get("/monthly");

    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      month: string;
      summary: { period: string };
      expenses: { id: string }[];
    };
    assert.equal(body.month, "2026-12");
    assert.equal(body.summary.period, "current");
    assert.deepEqual(
      body.expenses.map((expense) => expense.id),
      [RENT_ID],
    );
    assert.deepEqual(fake.list.mock.calls[0]?.arguments, ["active"]);
  });

  it("lists the expenses due in the month sent, with their month totals", async () => {
    const res = await get("/monthly?month=2026-11");

    assert.deepEqual(await res.json(), {
      month: "2026-11",
      summary: {
        period: "past",
        totalMinor: 95_000 + 20_000,
        previousTotalMinor: 95_000,
        stillToPayMinor: 0,
        nextDue: null,
      },
      expenses: [
        {
          id: RENT_ID,
          type: "recurring",
          name: "Rent",
          amountMinor: 95_000,
          frequency: { count: 1, unit: "month" },
          bankAccount: CURRENT_ACCOUNT,
          category: HOUSING,
          monthTotalMinor: 95_000,
          paymentCount: 1,
          dueDates: ["2026-11-01"],
          spread: false,
        },
        {
          id: BOILER_ID,
          type: "ad_hoc",
          name: "Boiler repair",
          amountMinor: 20_000,
          frequency: null,
          bankAccount: CURRENT_ACCOUNT,
          category: HOUSING,
          monthTotalMinor: 20_000,
          paymentCount: 1,
          dueDates: ["2026-11-20"],
          spread: false,
        },
      ],
    });
  });

  it("returns 400 for a month that isn't YYYY-MM", async () => {
    const res = await get("/monthly?month=2026-13");

    assert.equal(res.status, 400);
    assert.equal(fake.list.mock.callCount(), 0);
  });
});

describe("GET /api/expenses/{id}", () => {
  it("returns the expense with its versions and next 3 due dates", async () => {
    const res = await get(`/${RENT_ID}`);

    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, "active");
    assert.deepEqual(body.nextDueDates, ["2027-01-01", "2027-02-01", "2027-03-01"]);
    assert.deepEqual(body.current, {
      version: 1,
      amountMinor: 95_000,
      frequency: { count: 1, unit: "month" },
      anchorDate: "2026-01-01",
      endDate: null,
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      bankAccount: CURRENT_ACCOUNT,
      createdAt: "2026-01-01T09:00:00.000Z",
    });
    assert.equal(body.name, "Rent");
    assert.deepEqual(body.category, HOUSING);
    assert.equal((body.versions as unknown[]).length, 1);
  });

  it("returns 404 for an expense the user can't see", async () => {
    const res = await get(`/${MISSING_EXPENSE_ID}`);

    assert.equal(res.status, 404);
  });
});

describe("POST /api/expenses", () => {
  it("creates an expense that starts on its next due date and returns its location", async () => {
    const res = await create(monthlyRent);

    assert.equal(res.status, 201);
    assert.equal(res.headers.get("location"), `/api/expenses/${FAKE_EXPENSE_ID}`);
    assert.equal(await res.text(), "");
    const [created] = fake.create.mock.calls[0]?.arguments ?? [];
    assert.equal(String(created?.anchorDate), "2027-01-01");
    assert.equal(String(created?.effectiveFrom), "2027-01-01");
    assert.equal(created?.endDate, null);
  });

  it("uses the start date and end date when sent", async () => {
    await create({ ...monthlyRent, startDate: "2026-12-01", endDate: "2027-06-01" });

    const [created] = fake.create.mock.calls[0]?.arguments ?? [];
    assert.equal(String(created?.effectiveFrom), "2026-12-01");
    assert.equal(String(created?.endDate), "2027-06-01");
  });

  it("creates a one-off with no frequency", async () => {
    const { frequency: _, ...oneOff } = monthlyRent;
    const res = await create({ ...oneOff, type: "ad_hoc" });

    assert.equal(res.status, 201);
    assert.equal(fake.create.mock.calls[0]?.arguments[0]?.frequency, null);
  });

  const refusals: { name: string; body: unknown; detail: string }[] = [
    {
      name: "a start date after the next due date",
      body: { ...monthlyRent, startDate: "2027-01-02" },
      detail: "Start date must be on or before the next due date",
    },
    {
      name: "an end date before the start date",
      body: { ...monthlyRent, startDate: "2026-12-01", endDate: "2026-11-30" },
      detail: "End date must be on or after the start date",
    },
    {
      name: "a recurring expense with no frequency",
      body: { ...monthlyRent, frequency: undefined },
      detail: "A recurring expense needs a frequency",
    },
    {
      name: "a one-off with a frequency",
      body: { ...monthlyRent, type: "ad_hoc" },
      detail: "A one-off expense has no frequency",
    },
    {
      name: "a one-off with an end date",
      body: { ...monthlyRent, type: "ad_hoc", frequency: undefined, endDate: "2027-02-01" },
      detail: "A one-off expense has no end date",
    },
  ];

  for (const { name, body, detail } of refusals) {
    it(`returns 400 for ${name}`, async () => {
      const res = await create(body);

      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { detail: string }).detail, detail);
      assert.equal(fake.create.mock.callCount(), 0);
    });
  }

  it("returns 400 for an amount of 0", async () => {
    const res = await create({ ...monthlyRent, amountMinor: 0 });

    assert.equal(res.status, 400);
    assert.equal(fake.create.mock.callCount(), 0);
  });

  it("returns 400 with a clear message for an archived bank account", async () => {
    fake.create.mock.mockImplementationOnce(async () => ({ refused: "bank-account-archived" }));

    const res = await create(monthlyRent);

    assert.equal(res.status, 400);
    assert.equal(
      ((await res.json()) as { detail: string }).detail,
      "Bank account is archived. Choose an active bank account",
    );
  });

  it("returns 400 without an Idempotency-Key", async () => {
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: signedInWithCsrf,
      body: JSON.stringify(monthlyRent),
    });

    assert.equal(res.status, 400);
    assert.equal(fake.create.mock.callCount(), 0);
  });

  it("creates once for a retry with the same key", async () => {
    await create(monthlyRent);
    const retry = await create(monthlyRent);

    assert.equal(retry.status, 201);
    assert.equal(fake.create.mock.callCount(), 1);
  });
});

const ARCHIVED_ID = archivedGym.id;

describe("POST /api/expenses/{id}/update", () => {
  const send = (id: string, body: unknown) =>
    fetch(`${baseUrl}/${id}/update`, {
      method: "POST",
      headers: signedInWithCsrf,
      body: JSON.stringify(body),
    });

  const { type: _, ...rentValues } = monthlyRent;
  const priceRise = { ...rentValues, from: "2027-04-01", amountMinor: 99_000 };

  it("saves the whole form from the date and returns 204", async () => {
    const res = await send(RENT_ID, { ...priceRise, endDate: "2027-12-01" });

    assert.equal(res.status, 204);
    const [id, update] = fake.update.mock.calls[0]?.arguments ?? [];
    assert.equal(id, RENT_ID);
    assert.equal(String(update?.from), "2027-04-01");
    assert.equal(update?.amountMinor, 99_000);
    assert.equal(String(update?.endDate), "2027-12-01");
  });

  it("returns 400 for an end date before the from date", async () => {
    const res = await send(RENT_ID, { ...priceRise, endDate: "2027-03-31" });

    assert.equal(res.status, 400);
    assert.equal(
      ((await res.json()) as { detail: string }).detail,
      "End date must be on or after the start date",
    );
    assert.equal(fake.update.mock.callCount(), 0);
  });

  it("uses the expense's own type: a one-off can't get a frequency", async () => {
    const res = await send(BOILER_ID, priceRise);

    assert.equal(res.status, 400);
    assert.equal(fake.update.mock.callCount(), 0);
  });

  it("returns 400 without a from date", async () => {
    const { from: _from, ...noDate } = priceRise;
    const res = await send(RENT_ID, noDate);

    assert.equal(res.status, 400);
  });

  it("returns 409 for an archived expense", async () => {
    const res = await send(ARCHIVED_ID, priceRise);

    assert.equal(res.status, 409);
    assert.equal(fake.update.mock.callCount(), 0);
  });

  it("returns 404 for an expense the user can't see", async () => {
    const res = await send(MISSING_EXPENSE_ID, priceRise);

    assert.equal(res.status, 404);
  });

  it("returns 400 with a clear message for an archived category", async () => {
    fake.update.mock.mockImplementationOnce(async () => ({ refused: "category-archived" }));

    const res = await send(RENT_ID, priceRise);

    assert.equal(res.status, 400);
    assert.equal(
      ((await res.json()) as { detail: string }).detail,
      "Category is archived. Choose an active category",
    );
  });

  it("returns 403 without a CSRF token", async () => {
    const res = await fetch(`${baseUrl}/${RENT_ID}/update`, {
      method: "POST",
      headers: { ...signedIn, "Content-Type": "application/json" },
      body: JSON.stringify(priceRise),
    });

    assert.equal(res.status, 403);
  });
});

describe("POST /api/expenses/{id}/archive", () => {
  const send = (id: string, action = "archive") =>
    fetch(`${baseUrl}/${id}/${action}`, { method: "POST", headers: signedInWithCsrf });

  it("returns 204", async () => {
    const res = await send(RENT_ID);

    assert.equal(res.status, 204);
    assert.deepEqual(fake.archive.mock.calls[0]?.arguments, [RENT_ID]);
  });

  it("returns 404 for an expense the user can't see", async () => {
    const res = await send(MISSING_EXPENSE_ID);

    assert.equal(res.status, 404);
  });

  it("has no restore: archiving is final", async () => {
    const res = await send(ARCHIVED_ID, "restore");

    assert.equal(res.status, 404);
  });
});
