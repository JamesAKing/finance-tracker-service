import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../../db/db.ts";
import { bankAccountChanges, bankAccounts } from "../../db/schema.ts";
import { type Transaction, withUser } from "../../db/with-user.ts";

export type BankAccountStatus = "active" | "archived";
export type BankAccountChangeField = "created" | "name" | "archived" | "restored";

type ChangeEntry = {
  field: BankAccountChangeField;
  oldValue?: string | null;
  newValue?: string | null;
};

function hasStatus(status: BankAccountStatus) {
  return status === "archived"
    ? isNotNull(bankAccounts.archivedAt)
    : isNull(bankAccounts.archivedAt);
}

async function recordChange(tx: Transaction, bankAccountId: string, change: ChangeEntry) {
  await tx.insert(bankAccountChanges).values({ bankAccountId, ...change });
}

export function createBankAccountRepository(db: Database) {
  return {
    forUser(userId: string) {
      const ownedByUser = eq(bankAccounts.userId, userId);
      const withId = (bankAccountId: string) =>
        and(ownedByUser, eq(bankAccounts.id, bankAccountId));
      const asUser = <T>(work: (tx: Transaction) => Promise<T>) => withUser(db, userId, work);

      async function findForUpdate(tx: Transaction, bankAccountId: string) {
        const [row] = await tx
          .select()
          .from(bankAccounts)
          .where(withId(bankAccountId))
          .for("update");
        return row;
      }

      async function setStatus(bankAccountId: string, status: BankAccountStatus) {
        return await asUser(async (tx) => {
          const row = await findForUpdate(tx, bankAccountId);
          if (!row) return false;

          const isArchived = row.archivedAt !== null;
          if (isArchived === (status === "archived")) return true;

          const now = new Date();
          await tx
            .update(bankAccounts)
            .set({ archivedAt: status === "archived" ? now : null, updatedAt: now })
            .where(withId(bankAccountId));
          await recordChange(tx, bankAccountId, {
            field: status === "archived" ? "archived" : "restored",
          });
          return true;
        });
      }

      return {
        async list(status?: BankAccountStatus) {
          return await asUser((tx) =>
            tx
              .select()
              .from(bankAccounts)
              .where(and(ownedByUser, status && hasStatus(status)))
              .orderBy(
                asc(isNotNull(bankAccounts.archivedAt)),
                asc(bankAccounts.createdAt),
                asc(bankAccounts.id),
              ),
          );
        },

        async create(name: string) {
          return await asUser(async (tx) => {
            const [row] = await tx
              .insert(bankAccounts)
              .values({ userId, name })
              .returning({ id: bankAccounts.id });
            if (!row) throw new Error("Insert returned no bank account");

            await recordChange(tx, row.id, { field: "created", newValue: name });
            return row.id;
          });
        },

        async rename(bankAccountId: string, name: string) {
          return await asUser(async (tx) => {
            const row = await findForUpdate(tx, bankAccountId);
            if (!row) return false;
            if (row.name === name) return true;

            await tx
              .update(bankAccounts)
              .set({ name, updatedAt: new Date() })
              .where(withId(bankAccountId));
            await recordChange(tx, bankAccountId, {
              field: "name",
              oldValue: row.name,
              newValue: name,
            });
            return true;
          });
        },

        async archive(bankAccountId: string) {
          return await setStatus(bankAccountId, "archived");
        },

        async restore(bankAccountId: string) {
          return await setStatus(bankAccountId, "active");
        },

        async changes(bankAccountId: string) {
          return await asUser(async (tx) => {
            const [owned] = await tx
              .select({ id: bankAccounts.id })
              .from(bankAccounts)
              .where(withId(bankAccountId));
            if (!owned) return undefined;

            return await tx
              .select()
              .from(bankAccountChanges)
              .where(eq(bankAccountChanges.bankAccountId, bankAccountId))
              .orderBy(desc(bankAccountChanges.changedAt), desc(bankAccountChanges.id));
          });
        },
      };
    },
  };
}

export type BankAccountRow = typeof bankAccounts.$inferSelect;
export type BankAccountChangeRow = typeof bankAccountChanges.$inferSelect;

export type BankAccountRepository = ReturnType<typeof createBankAccountRepository>;
