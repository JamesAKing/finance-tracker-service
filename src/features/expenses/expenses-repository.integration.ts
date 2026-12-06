import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { connectIntegrationDatabases } from "../../db/integration-databases.ts";
import { expenses, users } from "../../db/schema.ts";
import { createUserRepository } from "../auth/user-repository.ts";
import { createBankAccountRepository } from "../bank-accounts/bank-accounts-repository.ts";
import { createCategoryRepository } from "../categories/categories-repository.ts";
import { createExpenseRepository, type NewExpense } from "./expenses-repository.ts";

const databases = connectIntegrationDatabases();
const db = databases.appDb;
const issuer = `https://idp.example.test/${randomUUID()}`;
const repository = createExpenseRepository(db);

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
  const [category] = await createCategoryRepository(db).forUser(userId).list("active");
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

const date = (value: string) => Temporal.PlainDate.from(value);

function rent(user: Owner, values: Partial<NewExpense> = {}): NewExpense {
  return {
    type: "recurring",
    name: "Rent",
    amountMinor: 95_000,
    frequency: { count: 1, unit: "month" },
    anchorDate: date("2027-01-01"),
    endDate: null,
    effectiveFrom: date("2026-12-01"),
    bankAccountId: user.bankAccountId,
    categoryId: user.categoryId,
    ...values,
  };
}

async function createFor(user: Owner, values: Partial<NewExpense> = {}) {
  const result = await repository.forUser(user.userId).create(rent(user, values));
  assert.ok("id" in result, `expected an id, got ${JSON.stringify(result)}`);
  return result.id;
}

describe("expenses repository (real database, as finance_tracker_app)", () => {
  it("creates an expense with version 1 and finds it with its account and category", async () => {
    const id = await createFor(owner, { endDate: date("2027-12-01") });

    const found = await repository.forUser(owner.userId).find(id);

    assert.ok(found);
    assert.equal(found.type, "recurring");
    assert.equal(found.archived, false);
    assert.equal(found.versions.length, 1);
    const [version] = found.versions;
    assert.equal(version?.version, 1);
    assert.equal(version?.amountMinor, 95_000);
    assert.deepEqual(version?.frequency, { count: 1, unit: "month" });
    assert.equal(String(version?.anchorDate), "2027-01-01");
    assert.equal(String(version?.endDate), "2027-12-01");
    assert.equal(String(version?.effectiveFrom), "2026-12-01");
    assert.equal(version?.effectiveTo, null);
    assert.deepEqual(version?.bankAccount, {
      id: owner.bankAccountId,
      name: "Current",
      archived: false,
    });
    assert.equal(version?.category.id, owner.categoryId);
  });

  it("creates a one-off with no frequency", async () => {
    const id = await createFor(owner, { type: "ad_hoc", frequency: null });

    const found = await repository.forUser(owner.userId).find(id);

    assert.equal(found?.type, "ad_hoc");
    assert.equal(found?.versions[0]?.frequency, null);
  });

  it("lists active and archived expenses, oldest first", async () => {
    const first = await createFor(owner);
    const second = await createFor(owner);
    const archived = await createFor(owner);
    await databases.ownerDb
      .update(expenses)
      .set({ archivedAt: new Date() })
      .where(eq(expenses.id, archived));

    const user = repository.forUser(owner.userId);
    const active = (await user.list("active")).map((expense) => expense.id);
    const archivedIds = (await user.list("archived")).map((expense) => expense.id);
    const all = (await user.list()).map((expense) => expense.id);

    assert.ok(active.indexOf(first) < active.indexOf(second));
    assert.ok(!active.includes(archived));
    assert.deepEqual(archivedIds, [archived]);
    assert.ok(all.includes(archived) && all.includes(first));
  });

  it("refuses an archived bank account or category", async () => {
    const user = await createOwner(`archiving-${randomUUID()}`);
    await createBankAccountRepository(db).forUser(user.userId).archive(user.bankAccountId);
    await createCategoryRepository(db).forUser(user.userId).archive(user.categoryId);
    const otherAccount = await createBankAccountRepository(db).forUser(user.userId).create("New");

    const userExpenses = repository.forUser(user.userId);

    assert.deepEqual(await userExpenses.create(rent(user)), { refused: "bank-account-archived" });
    assert.deepEqual(await userExpenses.create(rent(user, { bankAccountId: otherAccount })), {
      refused: "category-archived",
    });
  });

  it("refuses another user's bank account or category as not found", async () => {
    const owned = repository.forUser(owner.userId);

    assert.deepEqual(await owned.create(rent(owner, { bankAccountId: other.bankAccountId })), {
      refused: "bank-account-not-found",
    });
    assert.deepEqual(await owned.create(rent(owner, { categoryId: other.categoryId })), {
      refused: "category-not-found",
    });
  });

  it("hides one user's expenses from another", async () => {
    const id = await createFor(owner);

    assert.equal(await repository.forUser(other.userId).find(id), undefined);
    const seen = await repository.forUser(other.userId).list();
    assert.ok(!seen.some((expense) => expense.id === id));
  });
});
