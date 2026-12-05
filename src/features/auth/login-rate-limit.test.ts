import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import createApp from "../../app.ts";
import type { Database } from "../../db/db.ts";
import { createFakeBankAccounts } from "../bank-accounts/bank-accounts.fake.ts";
import { createFakeAuth } from "./auth.fake.ts";
import { createRequireAuth } from "./require-auth.ts";

const LIMIT = 2;

let server: Server;
let baseUrl: string;

before(() => {
  const auth = createFakeAuth().options;
  const app = createApp({
    db: {} as Database,
    auth: { ...auth, loginRateLimit: { windowMs: 60_000, limit: LIMIT } },
    bankAccounts: createFakeBankAccounts().repository,
    requireAuth: createRequireAuth(auth.sessions),
  });
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

after(() => {
  server.close();
});

function get(path: string) {
  return fetch(`${baseUrl}${path}`, { redirect: "manual" });
}

describe("login rate limit", () => {
  it("allows requests up to the limit, then answers 429 for login and callback", async () => {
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
    const res = await get("/api/auth/csrf");

    assert.equal(res.status, 200);
  });
});
