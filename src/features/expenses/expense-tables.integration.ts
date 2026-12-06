import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { connectIntegrationDatabases } from "../../db/integration-databases.ts";
import { bankAccounts, categories, expenses, expenseVersions, users } from "../../db/schema.ts";
import { withUser } from "../../db/with-user.ts";
import { createUserRepository } from "../auth/user-repository.ts";
import { createBankAccountRepository } from "../bank-accounts/bank-accounts-repository.ts";

type ExpenseType = "recurring" | "ad_hoc";
type VersionValues = Partial<typeof expenseVersions.$inferInsert>;

const databases = connectIntegrationDatabases();
const db = databases.appDb;
const issuer = `https://idp.example.test/${randomUUID()}`;

type Owner = { userId: string; bankAccountId: string; categoryId: string };

let owner: Owner;
let other: Owner;

async function createOwner(subject: string): Promise<Owner> {
  const userId = await createUserRepository(db).upsert({
    issuer,
    subject,
    email: `${subject}@example.test`,
  });
  const bankAccountId = await createBankAccountRepository(db).forUser(userId).create("Current");
  const [category] = await withUser(db, userId, (tx) =>
    tx.select({ id: categories.id }).from(categories).limit(1),
  );
  assert.ok(category);
  return { userId, bankAccountId, categoryId: category.id };
}

before(async () => {
  owner = await createOwner("owner");
  other = await createOwner("other");
});

after(async () => {
  await databases.ownerDb.delete(users).where(eq(users.authIssuer, issuer));
  await databases.close();
});

function asUser<T>(user: Owner, work: Parameters<typeof withUser<T>>[2]) {
  return withUser(db, user.userId, work);
}

type ExpenseValues = Partial<typeof expenses.$inferInsert>;

function expenseFor(user: Owner, values: ExpenseValues = {}) {
  return {
    userId: user.userId,
    type: "recurring",
    name: "Rent",
    categoryId: user.categoryId,
    ...values,
  } satisfies typeof expenses.$inferInsert;
}

async function createExpense(user: Owner, type: ExpenseType = "recurring") {
  const [row] = await asUser(user, (tx) =>
    tx.insert(expenses).values(expenseFor(user, { type })).returning({ id: expenses.id }),
  );
  assert.ok(row);
  return row.id;
}

function versionFor(user: Owner, expenseId: string, values: VersionValues = {}) {
  return {
    expenseId,
    expenseType: "recurring",
    version: 1,
    amountMinor: 95_000,
    intervalCount: 1,
    intervalUnit: "month",
    anchorDate: "2026-01-31",
    bankAccountId: user.bankAccountId,
    effectiveFrom: "2026-01-01",
    createdBy: user.userId,
    ...values,
  } satisfies typeof expenseVersions.$inferInsert;
}

function addVersion(user: Owner, expenseId: string, values: VersionValues = {}, as = user) {
  return asUser(as, (tx) => tx.insert(expenseVersions).values(versionFor(user, expenseId, values)));
}

async function assertDatabaseRefuses(work: Promise<unknown>, reason: RegExp) {
  await assert.rejects(work, (error: Error) => {
    assert.match((error.cause as Error | undefined)?.message ?? error.message, reason);
    return true;
  });
}

describe("expense tables (real database, as finance_tracker_app)", () => {
  describe("versions", () => {
    it("saves a recurring expense with an open-ended version", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId);

      const rows = await asUser(owner, (tx) =>
        tx.select().from(expenseVersions).where(eq(expenseVersions.expenseId, expenseId)),
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.anchorDate, "2026-01-31");
      assert.equal(rows[0]?.amountMinor, 95_000);
    });

    it("saves an ad hoc expense with no frequency and no end date", async () => {
      const expenseId = await createExpense(owner, "ad_hoc");

      await addVersion(owner, expenseId, {
        expenseType: "ad_hoc",
        intervalCount: null,
        intervalUnit: null,
      });
    });

    it("allows versions that follow each other", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId, { effectiveTo: "2026-02-28" });

      await addVersion(owner, expenseId, { version: 2, effectiveFrom: "2026-03-01" });
    });

    it("refuses a version that overlaps an open-ended one", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId);

      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { version: 2, effectiveFrom: "2026-03-01" }),
        /expense_versions_no_overlap/,
      );
    });

    it("refuses versions that share a single day", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId, { effectiveTo: "2026-03-01" });

      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { version: 2, effectiveFrom: "2026-03-01" }),
        /expense_versions_no_overlap/,
      );
    });

    it("refuses a repeated version number", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId, { effectiveTo: "2026-02-28" });

      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { effectiveFrom: "2026-03-01" }),
        /expense_versions_expense_id_version_key/,
      );
    });
  });

  describe("checks", () => {
    const refusals: { name: string; values: VersionValues; reason: RegExp }[] = [
      { name: "an amount of 0", values: { amountMinor: 0 }, reason: /amount_minor_check/ },
      { name: "a negative amount", values: { amountMinor: -100 }, reason: /amount_minor_check/ },
      {
        name: "a recurring version with no frequency",
        values: { intervalCount: null, intervalUnit: null },
        reason: /frequency_matches_type/,
      },
      { name: "an interval of 0", values: { intervalCount: 0 }, reason: /interval_count_check/ },
      { name: "an unknown unit", values: { intervalUnit: "day" }, reason: /interval_unit_check/ },
      {
        name: "an end date before the version starts",
        values: { endDate: "2025-12-31" },
        reason: /end_after_start/,
      },
      {
        name: "an effective range that ends before it starts",
        values: { effectiveTo: "2025-12-31" },
        reason: /effective_range/,
      },
    ];

    for (const { name, values, reason } of refusals) {
      it(`refuses ${name}`, async () => {
        const expenseId = await createExpense(owner);

        await assertDatabaseRefuses(addVersion(owner, expenseId, values), reason);
      });
    }

    it("allows an end date before the anchor date", async () => {
      const expenseId = await createExpense(owner);

      await addVersion(owner, expenseId, { endDate: "2026-01-15" });
    });

    it("refuses an expense with a blank name", async () => {
      await assertDatabaseRefuses(
        asUser(owner, (tx) => tx.insert(expenses).values(expenseFor(owner, { name: "   " }))),
        /name_check/,
      );
    });

    it("refuses an ad hoc version with a frequency or an end date", async () => {
      const expenseId = await createExpense(owner, "ad_hoc");
      const adHoc = { expenseType: "ad_hoc", intervalCount: null, intervalUnit: null };

      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { ...adHoc, intervalCount: 1, intervalUnit: "month" }),
        /frequency_matches_type/,
      );
      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { ...adHoc, endDate: "2026-02-01" }),
        /frequency_matches_type/,
      );
    });

    it("refuses a version whose type differs from its expense", async () => {
      const expenseId = await createExpense(owner, "ad_hoc");

      await assertDatabaseRefuses(
        addVersion(owner, expenseId),
        /expense_versions_expense_id_expense_type_fkey/,
      );
    });
  });

  describe("deleting (as the owner role)", () => {
    it("removes a deleted user's expenses and versions", async () => {
      const leaving = await createOwner(`leaving-${randomUUID()}`);
      const expenseId = await createExpense(leaving);
      await addVersion(leaving, expenseId);

      await databases.ownerDb.delete(users).where(eq(users.id, leaving.userId));

      const left = await databases.ownerDb
        .select()
        .from(expenseVersions)
        .where(eq(expenseVersions.expenseId, expenseId));
      assert.deepEqual(left, []);
    });

    it("refuses to delete a bank account that a version still uses", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId);

      await assertDatabaseRefuses(
        databases.ownerDb.delete(bankAccounts).where(eq(bankAccounts.id, owner.bankAccountId)),
        /expense_versions_bank_account_id_fkey/,
      );
    });
  });

  describe("row level security", () => {
    it("hides one user's expenses and versions from another", async () => {
      const expenseId = await createExpense(owner);
      await addVersion(owner, expenseId);

      const [seenExpenses, seenVersions] = await asUser(other, async (tx) => [
        await tx.select().from(expenses).where(eq(expenses.id, expenseId)),
        await tx.select().from(expenseVersions).where(eq(expenseVersions.expenseId, expenseId)),
      ]);

      assert.deepEqual(seenExpenses, []);
      assert.deepEqual(seenVersions, []);
    });

    it("sees no expenses or versions outside withUser", async () => {
      assert.deepEqual(await db.select().from(expenses), []);
      assert.deepEqual(await db.select().from(expenseVersions), []);
    });

    it("refuses an expense in another user's name", async () => {
      await assertDatabaseRefuses(
        asUser(owner, (tx) => tx.insert(expenses).values(expenseFor(other))),
        /row-level security/,
      );
    });

    it("refuses a version on another user's expense", async () => {
      const expenseId = await createExpense(other);

      await assertDatabaseRefuses(addVersion(owner, expenseId, {}, owner), /row-level security/);
    });

    it("refuses a version that uses another user's bank account", async () => {
      const expenseId = await createExpense(owner);

      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { bankAccountId: other.bankAccountId }),
        /row-level security/,
      );
    });

    it("refuses an expense that uses another user's category", async () => {
      await assertDatabaseRefuses(
        asUser(owner, (tx) =>
          tx.insert(expenses).values(expenseFor(owner, { categoryId: other.categoryId })),
        ),
        /row-level security/,
      );
    });

    it("refuses a version made in another user's name", async () => {
      const expenseId = await createExpense(owner);

      await assertDatabaseRefuses(
        addVersion(owner, expenseId, { createdBy: other.userId }),
        /row-level security/,
      );
    });
  });
});
