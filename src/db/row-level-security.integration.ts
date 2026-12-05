import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { createUserRepository } from "../features/auth/user-repository.ts";
import { createBankAccountRepository } from "../features/bank-accounts/bank-accounts-repository.ts";
import { type Database, verifyRowLevelSecurityApplies } from "./db.ts";
import { connectIntegrationDatabases } from "./integration-databases.ts";
import { relations } from "./relations.ts";
import { bankAccountChanges, bankAccounts, categories, categoryChanges, users } from "./schema.ts";
import { withUser } from "./with-user.ts";

const databases = connectIntegrationDatabases();
const { appDb, ownerDb } = databases;
const issuer = `https://idp.example.test/${randomUUID()}`;

let userA: string;
let userB: string;
let accountA: string;
let accountB: string;

before(async () => {
  const userRepository = createUserRepository(appDb);
  userA = await userRepository.upsert({ issuer, subject: "a", email: "a@example.test" });
  userB = await userRepository.upsert({ issuer, subject: "b", email: "b@example.test" });

  const repository = createBankAccountRepository(appDb);
  accountA = await repository.forUser(userA).create("A's account");
  accountB = await repository.forUser(userB).create("B's account");
});

async function assertDatabaseRefuses(work: Promise<unknown>, reason: RegExp) {
  await assert.rejects(work, (error: Error) => {
    assert.match((error.cause as Error | undefined)?.message ?? error.message, reason);
    return true;
  });
}

after(async () => {
  await ownerDb.delete(users).where(eq(users.authIssuer, issuer));
  await databases.close();
});

describe("row level security (real database, as finance_tracker_app)", () => {
  it("inside withUser, a query with no owner filter sees only that user's bank accounts", async () => {
    const rows = await withUser(appDb, userA, (tx) => tx.select().from(bankAccounts));

    assert.ok(rows.length > 0);
    assert.ok(rows.every((row) => row.userId === userA));
    assert.ok(rows.some((row) => row.id === accountA));
    assert.ok(!rows.some((row) => row.id === accountB));
  });

  it("inside withUser, a query with no owner filter sees only that user's changes", async () => {
    const rows = await withUser(appDb, userA, (tx) => tx.select().from(bankAccountChanges));

    assert.ok(rows.some((row) => row.bankAccountId === accountA));
    assert.ok(!rows.some((row) => row.bankAccountId === accountB));
  });

  it("outside withUser, sees no bank accounts or changes at all", async () => {
    assert.deepEqual(await appDb.select().from(bankAccounts), []);
    assert.deepEqual(await appDb.select().from(bankAccountChanges), []);
  });

  it("inside withUser, a query with no owner filter sees only that user's categories and changes", async () => {
    const [rows, changes] = await withUser(appDb, userA, async (tx) => [
      await tx.select().from(categories),
      await tx.select().from(categoryChanges),
    ]);
    const categoryIds = new Set(rows.map((row) => row.id));

    assert.ok(rows.length > 0);
    assert.ok(rows.every((row) => row.userId === userA));
    assert.ok(changes.length > 0);
    assert.ok(changes.every((change) => categoryIds.has(change.categoryId)));
  });

  it("outside withUser, sees no categories or changes at all", async () => {
    assert.deepEqual(await appDb.select().from(categories), []);
    assert.deepEqual(await appDb.select().from(categoryChanges), []);
  });

  it("does not carry the user over to the next query on the same connection", async () => {
    const pool = new Pool({ connectionString: databases.appUrl, max: 1 });
    const singleConnection = drizzle({ client: pool, relations }) as unknown as Database;

    try {
      await withUser(singleConnection, userA, (tx) => tx.select().from(bankAccounts));

      assert.deepEqual(await singleConnection.select().from(bankAccounts), []);
    } finally {
      await pool.end();
    }
  });

  it("cannot create a bank account for another user", async () => {
    await assertDatabaseRefuses(
      withUser(appDb, userA, (tx) =>
        tx.insert(bankAccounts).values({ userId: userB, name: "Sneaky" }),
      ),
      /row-level security/,
    );
  });

  it("cannot change another user's bank account", async () => {
    const updated = await withUser(appDb, userA, (tx) =>
      tx
        .update(bankAccounts)
        .set({ name: "Taken over" })
        .where(eq(bankAccounts.id, accountB))
        .returning(),
    );

    assert.deepEqual(updated, []);
    const [row] = await ownerDb.select().from(bankAccounts).where(eq(bankAccounts.id, accountB));
    assert.equal(row?.name, "B's account");
  });

  it("cannot log a change against another user's bank account", async () => {
    await assertDatabaseRefuses(
      withUser(appDb, userA, (tx) =>
        tx.insert(bankAccountChanges).values({ bankAccountId: accountB, field: "name" }),
      ),
      /row-level security/,
    );
  });

  it("cannot delete bank accounts or users, which the app role has no grant for", async () => {
    await assertDatabaseRefuses(
      withUser(appDb, userA, (tx) =>
        tx.delete(bankAccounts).where(inArray(bankAccounts.id, [accountA])),
      ),
      /permission denied/,
    );
    await assertDatabaseRefuses(
      appDb.delete(users).where(eq(users.id, userA)),
      /permission denied/,
    );
  });
});

describe("verifyRowLevelSecurityApplies", () => {
  it("passes for the app role", async () => {
    await verifyRowLevelSecurityApplies(appDb);
  });

  it("fails for the table owner, which skips row level security", async () => {
    await assert.rejects(verifyRowLevelSecurityApplies(ownerDb), /skips row level security/);
  });
});
