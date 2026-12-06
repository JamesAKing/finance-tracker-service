import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import createApp from "../../app.ts";
import type { Database } from "../../db/db.ts";
import { createFakeBankAccounts } from "../bank-accounts/bank-accounts.fake.ts";
import { createFakeCategories } from "../categories/categories.fake.ts";
import { createFakeExpenses } from "../expenses/expenses.fake.ts";
import { createFakeIdempotencyKeys } from "../idempotency/idempotency.fake.ts";
import { createFakeAuth } from "./auth.fake.ts";
import { createRequireAuth } from "./require-auth.ts";

const LIMIT = 2;

const servers: Server[] = [];

after(() => {
  for (const server of servers) server.close();
});

function startApp({ trustProxyHops = 0 } = {}) {
  const auth = createFakeAuth().options;
  const app = createApp({
    db: {} as Database,
    auth: { ...auth, loginRateLimit: { windowMs: 60_000, limit: LIMIT } },
    bankAccounts: createFakeBankAccounts().repository,
    categories: createFakeCategories().repository,
    expenses: createFakeExpenses().repository,
    idempotencyKeys: createFakeIdempotencyKeys(),
    requireAuth: createRequireAuth(auth.sessions),
    trustProxyHops,
  });
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://localhost:${port}`;

  return (path: string, forwardedFor?: string) =>
    fetch(`${baseUrl}${path}`, {
      redirect: "manual",
      headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {},
    });
}

async function useUpLimit(get: ReturnType<typeof startApp>, forwardedFor?: string) {
  for (let i = 0; i < LIMIT; i++) {
    assert.equal((await get("/api/auth/login", forwardedFor)).status, 302);
  }
}

describe("login rate limit", () => {
  it("allows requests up to the limit, then answers 429 for login and callback", async () => {
    const get = startApp();

    assert.equal((await get("/api/auth/login")).status, 302);
    assert.equal((await get("/api/auth/callback")).status, 302);

    for (const path of ["/api/auth/login", "/api/auth/callback"]) {
      const res = await get(path);

      assert.equal(res.status, 429);
      assert.equal(res.headers.get("content-type"), "application/problem+json; charset=utf-8");
      assert.ok(Number(res.headers.get("retry-after")) > 0);
      assert.deepEqual(await res.json(), {
        title: "Too Many Requests",
        status: 429,
        detail: "Too many login attempts. Try again later.",
      });
    }
  });

  it("does not limit other auth routes", async () => {
    const get = startApp();
    await useUpLimit(get);

    assert.equal((await get("/api/auth/csrf")).status, 200);
  });

  it("without trusted proxies, ignores X-Forwarded-For", async () => {
    const get = startApp();
    await useUpLimit(get, "203.0.113.1");

    assert.equal((await get("/api/auth/login", "203.0.113.2")).status, 429);
  });

  describe("behind one trusted proxy", () => {
    it("limits each client IP on its own", async () => {
      const get = startApp({ trustProxyHops: 1 });
      await useUpLimit(get, "203.0.113.1");

      assert.equal((await get("/api/auth/login", "203.0.113.1")).status, 429);
      assert.equal((await get("/api/auth/login", "203.0.113.2")).status, 302);
    });

    it("uses the address the proxy added, not one the client wrote", async () => {
      const get = startApp({ trustProxyHops: 1 });
      await useUpLimit(get, "203.0.113.1");

      const res = await get("/api/auth/login", "198.51.100.7, 203.0.113.1");

      assert.equal(res.status, 429);
    });
  });
});
