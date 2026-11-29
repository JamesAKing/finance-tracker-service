import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { createDb } from "../../db/db.ts";
import { users } from "../../db/schema.ts";
import { createUserRepository } from "../auth/user-repository.ts";
import { createBankAccountRepository } from "./bank-accounts-repository.ts";

const databaseUrl = process.env.DATABASE_URL;
assert.ok(databaseUrl, "DATABASE_URL must be set to run integration tests");

const db = createDb(databaseUrl);
const repository = createBankAccountRepository(db);
const issuer = `https://idp.example.test/${randomUUID()}`;

let owner: ReturnType<typeof repository.forUser>;
let otherUser: ReturnType<typeof repository.forUser>;

before(async () => {
  const userRepository = createUserRepository(db);
  const ownerId = await userRepository.upsert({
    issuer,
    subject: "owner",
    email: "o@example.test",
  });
  const otherId = await userRepository.upsert({
    issuer,
    subject: "other",
    email: "x@example.test",
  });
  owner = repository.forUser(ownerId);
  otherUser = repository.forUser(otherId);
});

after(async () => {
  await db.delete(users).where(eq(users.authIssuer, issuer));
  await db.$client.end();
});

async function fieldsOf(bankAccountId: string) {
  const changes = await owner.changes(bankAccountId);
  assert.ok(changes);
  return changes.map(({ field, oldValue, newValue }) => ({ field, oldValue, newValue }));
}

describe("bank account repository (real database)", () => {
  it("creates a bank account and logs it", async () => {
    const id = await owner.create("Current");

    const active = await owner.list("active");
    assert.ok(active.some((row) => row.id === id && row.name === "Current"));
    assert.deepEqual(await fieldsOf(id), [
      { field: "created", oldValue: null, newValue: "Current" },
    ]);
  });

  it("logs a rename with the old and new name, and skips a rename to the same name", async () => {
    const id = await owner.create("Savings");

    assert.equal(await owner.rename(id, "Rainy day"), true);
    assert.equal(await owner.rename(id, "Rainy day"), true);

    const [latest, ...rest] = await fieldsOf(id);
    assert.deepEqual(latest, { field: "name", oldValue: "Savings", newValue: "Rainy day" });
    assert.equal(rest.length, 1);
  });

  it("archives and restores once each, however many times it is called", async () => {
    const id = await owner.create("Bills");

    assert.equal(await owner.archive(id), true);
    assert.equal(await owner.archive(id), true);
    assert.ok((await owner.list("archived")).some((row) => row.id === id));
    assert.ok(!(await owner.list("active")).some((row) => row.id === id));

    assert.equal(await owner.restore(id), true);
    assert.equal(await owner.restore(id), true);
    assert.ok((await owner.list("active")).some((row) => row.id === id));

    const fields = (await fieldsOf(id)).map(({ field }) => field);
    assert.deepEqual(fields.toSorted(), ["archived", "created", "restored"]);
  });

  it("hides one user's bank accounts from another user", async () => {
    const id = await owner.create("Private");

    assert.ok(!(await otherUser.list("active")).some((row) => row.id === id));
    assert.equal(await otherUser.rename(id, "Taken"), false);
    assert.equal(await otherUser.archive(id), false);
    assert.equal(await otherUser.restore(id), false);
    assert.equal(await otherUser.changes(id), undefined);

    const [row] = (await owner.list("active")).filter((account) => account.id === id);
    assert.equal(row?.name, "Private");
    assert.equal((await fieldsOf(id)).length, 1);
  });

  it("lists active bank accounts first, then archived ones, each oldest first", async () => {
    const first = await owner.create("First");
    const second = await owner.create("Second");
    const third = await owner.create("Third");
    await owner.archive(first);
    const created = new Set([first, second, third]);

    const ids = (await owner.list()).map((row) => row.id).filter((id) => created.has(id));

    assert.deepEqual(ids, [second, third, first]);
  });

  it("returns not found for an ID that does not exist", async () => {
    assert.equal(await owner.rename(randomUUID(), "Nothing"), false);
    assert.equal(await owner.changes(randomUUID()), undefined);
  });
});
