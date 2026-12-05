import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { connectIntegrationDatabases } from "../../db/integration-databases.ts";
import { idempotencyKeys, users } from "../../db/schema.ts";
import { withUser } from "../../db/with-user.ts";
import { createUserRepository } from "../auth/user-repository.ts";
import { createIdempotencyRepository } from "./idempotency-repository.ts";

const databases = connectIntegrationDatabases();
const db = databases.appDb;
const repository = createIdempotencyRepository(db);
const issuer = `https://idp.example.test/${randomUUID()}`;
const created = { statusCode: 201, location: "/api/bank-accounts/1" };

let ownerId: string;
let otherId: string;
let owner: ReturnType<typeof repository.forUser>;
let otherUser: ReturnType<typeof repository.forUser>;

before(async () => {
  const userRepository = createUserRepository(db);
  ownerId = await userRepository.upsert({ issuer, subject: "owner", email: "o@example.test" });
  otherId = await userRepository.upsert({ issuer, subject: "other", email: "x@example.test" });
  owner = repository.forUser(ownerId);
  otherUser = repository.forUser(otherId);
});

after(async () => {
  await databases.ownerDb.delete(users).where(eq(users.authIssuer, issuer));
  await databases.close();
});

describe("idempotency key repository (real database)", () => {
  it("claims a new key, then replays the stored response for the same request", async () => {
    const key = randomUUID();

    assert.deepEqual(await owner.claim(key, "hash"), { outcome: "claimed" });
    await owner.complete(key, created);

    assert.deepEqual(await owner.claim(key, "hash"), { outcome: "replay", response: created });
  });

  it("reports a key that is still running", async () => {
    const key = randomUUID();
    await owner.claim(key, "hash");

    assert.deepEqual(await owner.claim(key, "hash"), { outcome: "in-progress" });
  });

  it("refuses a key reused for a different request", async () => {
    const key = randomUUID();
    await owner.claim(key, "hash");
    await owner.complete(key, created);

    assert.deepEqual(await owner.claim(key, "other hash"), { outcome: "different-request" });
  });

  it("frees a released key so the request can be retried", async () => {
    const key = randomUUID();
    await owner.claim(key, "hash");
    await owner.release(key);

    assert.deepEqual(await owner.claim(key, "hash"), { outcome: "claimed" });
  });

  it("never releases a key that has a stored response", async () => {
    const key = randomUUID();
    await owner.claim(key, "hash");
    await owner.complete(key, created);
    await owner.release(key);

    assert.deepEqual(await owner.claim(key, "hash"), { outcome: "replay", response: created });
  });

  it("treats an expired key as new", async () => {
    const expiring = createIdempotencyRepository(db, { ttlSeconds: 0 }).forUser(ownerId);
    const key = randomUUID();
    await expiring.claim(key, "hash");
    await expiring.complete(key, created);

    assert.deepEqual(await expiring.claim(key, "other hash"), { outcome: "claimed" });
  });

  it("keeps each user's keys apart", async () => {
    const key = randomUUID();
    await owner.claim(key, "hash");
    await owner.complete(key, created);

    assert.deepEqual(await otherUser.claim(key, "hash"), { outcome: "claimed" });
  });

  it("only lets the database show a user their own keys", async () => {
    const key = randomUUID();
    await owner.claim(key, "hash");

    const seenByOther = await withUser(db, otherId, (tx) =>
      tx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key)),
    );
    const seenOutsideWithUser = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, key));

    assert.deepEqual(seenByOther, []);
    assert.deepEqual(seenOutsideWithUser, []);
  });
});
