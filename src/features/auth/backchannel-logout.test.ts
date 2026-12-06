import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import createApp from "../../app.ts";
import type { Database } from "../../db/db.ts";
import { createFakeBankAccounts } from "../bank-accounts/bank-accounts.fake.ts";
import { createFakeCategories } from "../categories/categories.fake.ts";
import { createFakeExpenses } from "../expenses/expenses.fake.ts";
import { createFakeIdempotencyKeys } from "../idempotency/idempotency.fake.ts";
import { createFakeAuth, FAKE_LOGIN, VALID_LOGOUT_TOKEN } from "./auth.fake.ts";
import { createRequireAuth } from "./require-auth.ts";

const fake = createFakeAuth();

let server: Server;
let baseUrl: string;

before(() => {
  const app = createApp({
    db: {} as Database,
    auth: fake.options,
    bankAccounts: createFakeBankAccounts().repository,
    categories: createFakeCategories().repository,
    expenses: createFakeExpenses().repository,
    idempotencyKeys: createFakeIdempotencyKeys(),
    requireAuth: createRequireAuth(fake.options.sessions),
  });
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

after(() => {
  server.close();
});

beforeEach(() => {
  fake.endSessionsByAuthSessionId.mock.resetCalls();
  fake.verifyLogoutToken.mock.resetCalls();
});

function postForm(path: string, fields: Record<string, string>) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
}

describe("POST /api/auth/backchannel-logout", () => {
  it("ends the app sessions for the token's Keycloak session, with no cookie or CSRF token", async () => {
    const res = await postForm("/api/auth/backchannel-logout", {
      logout_token: VALID_LOGOUT_TOKEN,
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(fake.verifyLogoutToken.mock.calls[0]?.arguments, [VALID_LOGOUT_TOKEN]);
    assert.deepEqual(fake.endSessionsByAuthSessionId.mock.calls[0]?.arguments, [
      FAKE_LOGIN.authSessionId,
    ]);
  });

  it("answers 400 and ends nothing when the token is not valid", async () => {
    const res = await postForm("/api/auth/backchannel-logout", { logout_token: "forged" });

    assert.equal(res.status, 400);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), {
      title: "Bad Request",
      status: 400,
      detail: "Invalid logout token",
    });
    assert.equal(fake.endSessionsByAuthSessionId.mock.callCount(), 0);
  });

  it("answers 400 when there is no logout token", async () => {
    const res = await postForm("/api/auth/backchannel-logout", {});

    assert.equal(res.status, 400);
    assert.equal(fake.verifyLogoutToken.mock.callCount(), 0);
  });

  it("does not turn off CSRF checks for other routes", async () => {
    const res = await postForm("/api/auth/logout", {});

    assert.equal(res.status, 403);
  });
});

describe("POST /api/auth/backchannel-logout rate limit", () => {
  it("answers 429 once the limit is used up", async () => {
    const limited = createFakeAuth();
    const app = createApp({
      db: {} as Database,
      auth: { ...limited.options, backchannelLogoutRateLimit: { windowMs: 60_000, limit: 2 } },
      bankAccounts: createFakeBankAccounts().repository,
      categories: createFakeCategories().repository,
      expenses: createFakeExpenses().repository,
      idempotencyKeys: createFakeIdempotencyKeys(),
      requireAuth: createRequireAuth(limited.options.sessions),
    });
    const limitedServer = app.listen(0);
    const { port } = limitedServer.address() as AddressInfo;
    const post = () =>
      fetch(`http://localhost:${port}/api/auth/backchannel-logout`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ logout_token: VALID_LOGOUT_TOKEN }),
      });

    try {
      assert.equal((await post()).status, 200);
      assert.equal((await post()).status, 200);

      const res = await post();

      assert.equal(res.status, 429);
      assert.ok(Number(res.headers.get("retry-after")) > 0);
      assert.equal(limited.endSessionsByAuthSessionId.mock.callCount(), 2);
    } finally {
      limitedServer.close();
    }
  });
});
