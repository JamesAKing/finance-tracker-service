import assert from "node:assert/strict";
import { createDb } from "./db.ts";

export function connectIntegrationDatabases() {
  const appUrl = process.env.DATABASE_URL;
  const ownerUrl = process.env.DATABASE_OWNER_URL;
  assert.ok(appUrl, "DATABASE_URL must be set to run integration tests");
  assert.ok(ownerUrl, "DATABASE_OWNER_URL must be set to run integration tests");

  const appDb = createDb(appUrl);
  const ownerDb = createDb(ownerUrl);

  return {
    appUrl,
    appDb,
    ownerDb,
    async close() {
      await Promise.all([appDb.$client.end(), ownerDb.$client.end()]);
    },
  };
}
