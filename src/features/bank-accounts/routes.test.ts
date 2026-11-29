import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import createApp from "../../app.ts";
import type { Database } from "../../db/db.ts";
import { ACTIVE_SESSION_TOKEN, createFakeAuth } from "../auth/auth.fake.ts";
import { createRequireAuth, SESSION_COOKIE } from "../auth/require-auth.ts";
import {
  createFakeBankAccounts,
  FAKE_BANK_ACCOUNT_ID,
  MISSING_BANK_ACCOUNT_ID,
} from "./bank-accounts.fake.ts";

const CSRF_TOKEN = "test-csrf-token";

const createdAt = new Date("2026-11-01T10:00:00.000Z");
const archivedAt = new Date("2026-11-02T10:00:00.000Z");

const fake = createFakeBankAccounts(
  [
    {
      id: FAKE_BANK_ACCOUNT_ID,
      userId: "user-1",
      name: "Joint account",
      archivedAt: null,
      createdAt,
      updatedAt: createdAt,
    },
  ],
  [
    {
      id: "11111111-1111-4111-8111-111111111111",
      bankAccountId: FAKE_BANK_ACCOUNT_ID,
      field: "archived",
      oldValue: null,
      newValue: null,
      changedAt: archivedAt,
    },
  ],
);

const auth = createFakeAuth().options;

let server: Server;
let baseUrl: string;

before(() => {
  const app = createApp({
    db: {} as Database,
    auth,
    bankAccounts: fake.repository,
    requireAuth: createRequireAuth(auth.sessions),
  });
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}/api/bank-accounts`;
});

after(() => {
  server.close();
});

beforeEach(() => {
  fake.forUser.mock.resetCalls();
  fake.list.mock.resetCalls();
  fake.create.mock.resetCalls();
  fake.rename.mock.resetCalls();
  fake.archive.mock.resetCalls();
  fake.restore.mock.resetCalls();
  fake.changes.mock.resetCalls();
});

const signedIn = { Cookie: `${SESSION_COOKIE}=${ACTIVE_SESSION_TOKEN}` };

const signedInWithCsrf = {
  Cookie: `${SESSION_COOKIE}=${ACTIVE_SESSION_TOKEN}; __Host-csrf=${CSRF_TOKEN}`,
  "X-CSRF-Token": CSRF_TOKEN,
  "Content-Type": "application/json",
};

function send(method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: signedInWithCsrf };
  if (body !== undefined) init.body = JSON.stringify(body);
  return fetch(`${baseUrl}${path}`, init);
}

describe("GET /api/bank-accounts", () => {
  it("returns 401 without a session", async () => {
    const res = await fetch(baseUrl);

    assert.equal(res.status, 401);
    assert.equal(fake.forUser.mock.callCount(), 0);
  });

  it("lists all of the signed-in user's bank accounts by default", async () => {
    const res = await fetch(baseUrl, { headers: signedIn });

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [
      {
        id: FAKE_BANK_ACCOUNT_ID,
        name: "Joint account",
        archivedAt: null,
        createdAt: createdAt.toISOString(),
        updatedAt: createdAt.toISOString(),
      },
    ]);
    assert.deepEqual(fake.forUser.mock.calls[0]?.arguments, ["user-1"]);
    assert.deepEqual(fake.list.mock.calls[0]?.arguments, [undefined]);
  });

  for (const status of ["active", "archived"]) {
    it(`passes the ${status} filter through`, async () => {
      await fetch(`${baseUrl}?status=${status}`, { headers: signedIn });

      assert.deepEqual(fake.list.mock.calls[0]?.arguments, [status]);
    });
  }
});

describe("POST /api/bank-accounts", () => {
  it("creates a bank account and returns its location with no body", async () => {
    const res = await send("POST", "", { name: "Savings" });

    assert.equal(res.status, 201);
    assert.equal(res.headers.get("location"), `/api/bank-accounts/${FAKE_BANK_ACCOUNT_ID}`);
    assert.equal(await res.text(), "");
    assert.deepEqual(fake.create.mock.calls[0]?.arguments, ["Savings"]);
  });

  it("returns 400 for a name that is only spaces", async () => {
    const res = await send("POST", "", { name: "   " });

    assert.equal(res.status, 400);
    assert.equal(fake.create.mock.callCount(), 0);
  });

  it("returns 403 without a CSRF token", async () => {
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: { ...signedIn, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Savings" }),
    });

    assert.equal(res.status, 403);
    assert.equal(fake.create.mock.callCount(), 0);
  });
});

describe("PATCH /api/bank-accounts/:bankAccountId", () => {
  it("renames the bank account", async () => {
    const res = await send("PATCH", `/${FAKE_BANK_ACCOUNT_ID}`, { name: "Bills" });

    assert.equal(res.status, 204);
    assert.deepEqual(fake.rename.mock.calls[0]?.arguments, [FAKE_BANK_ACCOUNT_ID, "Bills"]);
  });

  it("returns 404 for a bank account the user does not own", async () => {
    const res = await send("PATCH", `/${MISSING_BANK_ACCOUNT_ID}`, { name: "Bills" });

    assert.equal(res.status, 404);
  });

  it("returns 400 for an ID that is not a UUID", async () => {
    const res = await send("PATCH", "/not-a-uuid", { name: "Bills" });

    assert.equal(res.status, 400);
    assert.equal(fake.rename.mock.callCount(), 0);
  });
});

for (const action of ["archive", "restore"] as const) {
  describe(`POST /api/bank-accounts/:bankAccountId/${action}`, () => {
    it(`calls ${action} and returns 204`, async () => {
      const res = await send("POST", `/${FAKE_BANK_ACCOUNT_ID}/${action}`);

      assert.equal(res.status, 204);
      assert.deepEqual(fake[action].mock.calls[0]?.arguments, [FAKE_BANK_ACCOUNT_ID]);
    });

    it("returns 404 for a bank account the user does not own", async () => {
      const res = await send("POST", `/${MISSING_BANK_ACCOUNT_ID}/${action}`);

      assert.equal(res.status, 404);
    });
  });
}

describe("GET /api/bank-accounts/:bankAccountId/changes", () => {
  it("returns the changes", async () => {
    const res = await fetch(`${baseUrl}/${FAKE_BANK_ACCOUNT_ID}/changes`, { headers: signedIn });

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [
      {
        id: "11111111-1111-4111-8111-111111111111",
        field: "archived",
        oldValue: null,
        newValue: null,
        changedAt: archivedAt.toISOString(),
      },
    ]);
  });

  it("returns 404 for a bank account the user does not own", async () => {
    const res = await fetch(`${baseUrl}/${MISSING_BANK_ACCOUNT_ID}/changes`, {
      headers: signedIn,
    });

    assert.equal(res.status, 404);
  });
});
