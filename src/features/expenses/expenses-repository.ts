import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../../db/db.ts";
import { bankAccounts, categories, expenses, expenseVersions } from "../../db/schema.ts";
import { type Transaction, withUser } from "../../db/with-user.ts";
import type { ExpenseSchedule, Frequency, IntervalUnit, VersionSchedule } from "./due-dates.ts";

export type ExpenseType = "recurring" | "ad_hoc";
export type ExpenseStatusFilter = "active" | "archived";

export type NamedReference = { id: string; name: string; archived: boolean };

export type ExpenseVersionRecord = VersionSchedule & {
  version: number;
  bankAccount: NamedReference;
  createdAt: Date;
};

export type ExpenseRecord = Omit<ExpenseSchedule, "versions"> & {
  id: string;
  type: ExpenseType;
  name: string;
  category: NamedReference;
  archivedAt: Date | null;
  createdAt: Date;
  versions: ExpenseVersionRecord[];
};

export type ExpenseValues = {
  name: string;
  categoryId: string;
  amountMinor: number;
  frequency: Frequency | null;
  anchorDate: Temporal.PlainDate;
  endDate: Temporal.PlainDate | null;
  bankAccountId: string;
};

export type NewExpense = ExpenseValues & {
  type: ExpenseType;
  effectiveFrom: Temporal.PlainDate;
};

export type ExpenseUpdate = ExpenseValues & { from: Temporal.PlainDate };

export type ChoiceRefusal =
  | "bank-account-not-found"
  | "bank-account-archived"
  | "category-not-found"
  | "category-archived";

export type UpdateRefusal = ChoiceRefusal | "not-found" | "archived";

export type CreateExpenseResult = { id: string } | { refused: ChoiceRefusal };
export type UpdateExpenseResult = { updated: true } | { refused: UpdateRefusal };

type VersionRow = typeof expenseVersions.$inferSelect;

const toDate = (value: string) => Temporal.PlainDate.from(value);
const toDateOrNull = (value: string | null) => (value === null ? null : toDate(value));
const compare = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);

function hasStatus(status: ExpenseStatusFilter) {
  return status === "archived" ? isNotNull(expenses.archivedAt) : isNull(expenses.archivedAt);
}

function toReference(row: { id: string; name: string; archivedAt: Date | null }): NamedReference {
  return { id: row.id, name: row.name, archived: row.archivedAt !== null };
}

function scheduleColumns(values: ExpenseValues) {
  return {
    amountMinor: values.amountMinor,
    intervalCount: values.frequency?.count ?? null,
    intervalUnit: values.frequency?.unit ?? null,
    anchorDate: String(values.anchorDate),
    endDate: values.endDate && String(values.endDate),
    bankAccountId: values.bankAccountId,
  };
}

async function choiceStatus(
  tx: Transaction,
  table: typeof bankAccounts | typeof categories,
  id: string,
) {
  const [row] = await tx
    .select({ archivedAt: table.archivedAt })
    .from(table)
    .where(eq(table.id, id));
  if (!row) return "not-found";
  return row.archivedAt === null ? "active" : "archived";
}

type AlreadyUsed = { bankAccountIds: string[]; categoryId: string | undefined };

async function choiceRefusal(
  tx: Transaction,
  values: ExpenseValues,
  alreadyUsed: AlreadyUsed = { bankAccountIds: [], categoryId: undefined },
): Promise<ChoiceRefusal | undefined> {
  if (!alreadyUsed.bankAccountIds.includes(values.bankAccountId)) {
    const bankAccount = await choiceStatus(tx, bankAccounts, values.bankAccountId);
    if (bankAccount !== "active") return `bank-account-${bankAccount}`;
  }

  if (alreadyUsed.categoryId !== values.categoryId) {
    const category = await choiceStatus(tx, categories, values.categoryId);
    if (category !== "active") return `category-${category}`;
  }

  return undefined;
}

async function loadVersions(tx: Transaction, expenseIds: string[]) {
  if (expenseIds.length === 0) return [];

  return await tx
    .select({
      version: expenseVersions,
      bankAccount: {
        id: bankAccounts.id,
        name: bankAccounts.name,
        archivedAt: bankAccounts.archivedAt,
      },
    })
    .from(expenseVersions)
    .innerJoin(bankAccounts, eq(bankAccounts.id, expenseVersions.bankAccountId))
    .where(inArray(expenseVersions.expenseId, expenseIds))
    .orderBy(asc(expenseVersions.version));
}

type LoadedVersion = Awaited<ReturnType<typeof loadVersions>>[number];

function toVersionRecord({ version, bankAccount }: LoadedVersion): ExpenseVersionRecord {
  return {
    version: version.version,
    amountMinor: version.amountMinor,
    frequency:
      version.intervalCount === null
        ? null
        : { count: version.intervalCount, unit: version.intervalUnit as IntervalUnit },
    anchorDate: toDate(version.anchorDate),
    endDate: toDateOrNull(version.endDate),
    effectiveFrom: toDate(version.effectiveFrom),
    effectiveTo: toDateOrNull(version.effectiveTo),
    bankAccount: toReference(bankAccount),
    createdAt: version.createdAt,
  };
}

function neighbours(versions: VersionRow[], from: Temporal.PlainDate) {
  const starts = (row: VersionRow) => compare(toDate(row.effectiveFrom), from);

  return {
    sameDay: versions.find((row) => starts(row) === 0),
    before: versions.filter((row) => starts(row) < 0).at(-1),
    after: versions.find((row) => starts(row) > 0),
  };
}

function endsOnOrAfter(row: VersionRow, date: Temporal.PlainDate) {
  return row.effectiveTo === null || compare(toDate(row.effectiveTo), date) >= 0;
}

export function createExpenseRepository(db: Database) {
  return {
    forUser(userId: string) {
      const ownedByUser = eq(expenses.userId, userId);
      const withId = (expenseId: string) => and(ownedByUser, eq(expenses.id, expenseId));
      const asUser = <T>(work: (tx: Transaction) => Promise<T>) => withUser(db, userId, work);

      async function load(tx: Transaction, ...conditions: Parameters<typeof and>) {
        const rows = await tx
          .select({
            expense: expenses,
            category: {
              id: categories.id,
              name: categories.name,
              archivedAt: categories.archivedAt,
            },
          })
          .from(expenses)
          .innerJoin(categories, eq(categories.id, expenses.categoryId))
          .where(and(ownedByUser, ...conditions))
          .orderBy(asc(expenses.createdAt), asc(expenses.id));
        const versions = await loadVersions(
          tx,
          rows.map((row) => row.expense.id),
        );

        return rows.map(({ expense, category }): ExpenseRecord => ({
          id: expense.id,
          type: expense.type as ExpenseType,
          name: expense.name,
          category: toReference(category),
          archived: expense.archivedAt !== null,
          archivedAt: expense.archivedAt,
          createdAt: expense.createdAt,
          versions: versions
            .filter((loaded) => loaded.version.expenseId === expense.id)
            .map(toVersionRecord),
        }));
      }

      async function findForUpdate(tx: Transaction, expenseId: string) {
        const [row] = await tx.select().from(expenses).where(withId(expenseId)).for("update");
        return row;
      }

      async function setArchived(expenseId: string, archived: boolean) {
        return await asUser(async (tx) => {
          const row = await findForUpdate(tx, expenseId);
          if (!row) return false;
          if ((row.archivedAt !== null) === archived) return true;

          await tx
            .update(expenses)
            .set({ archivedAt: archived ? new Date() : null })
            .where(withId(expenseId));
          return true;
        });
      }

      async function saveSchedule(
        tx: Transaction,
        expense: typeof expenses.$inferSelect,
        versions: VersionRow[],
        update: ExpenseUpdate,
      ) {
        const { sameDay, before, after } = neighbours(versions, update.from);

        if (sameDay) {
          await tx
            .update(expenseVersions)
            .set(scheduleColumns(update))
            .where(eq(expenseVersions.id, sameDay.id));
          return;
        }

        if (before && endsOnOrAfter(before, update.from)) {
          await tx
            .update(expenseVersions)
            .set({ effectiveTo: String(update.from.subtract({ days: 1 })) })
            .where(eq(expenseVersions.id, before.id));
        }

        const lastVersion = Math.max(0, ...versions.map((row) => row.version));
        await tx.insert(expenseVersions).values({
          expenseId: expense.id,
          expenseType: expense.type,
          version: lastVersion + 1,
          ...scheduleColumns(update),
          effectiveFrom: String(update.from),
          effectiveTo: after ? String(toDate(after.effectiveFrom).subtract({ days: 1 })) : null,
          createdBy: userId,
        });
      }

      return {
        async list(status?: ExpenseStatusFilter) {
          return await asUser((tx) => load(tx, status && hasStatus(status)));
        },

        async find(expenseId: string) {
          const [expense] = await asUser((tx) => load(tx, eq(expenses.id, expenseId)));
          return expense;
        },

        async create(expense: NewExpense): Promise<CreateExpenseResult> {
          return await asUser(async (tx) => {
            const refused = await choiceRefusal(tx, expense);
            if (refused) return { refused };

            const [row] = await tx
              .insert(expenses)
              .values({
                userId,
                type: expense.type,
                name: expense.name,
                categoryId: expense.categoryId,
              })
              .returning({ id: expenses.id });
            if (!row) throw new Error("Insert returned no expense");

            await tx.insert(expenseVersions).values({
              expenseId: row.id,
              expenseType: expense.type,
              version: 1,
              ...scheduleColumns(expense),
              effectiveFrom: String(expense.effectiveFrom),
              createdBy: userId,
            });
            return { id: row.id };
          });
        },

        async update(expenseId: string, update: ExpenseUpdate): Promise<UpdateExpenseResult> {
          return await asUser(async (tx) => {
            const expense = await findForUpdate(tx, expenseId);
            if (!expense) return { refused: "not-found" };
            if (expense.archivedAt !== null) return { refused: "archived" };

            const versions = await tx
              .select()
              .from(expenseVersions)
              .where(eq(expenseVersions.expenseId, expenseId))
              .orderBy(asc(expenseVersions.effectiveFrom));

            const refused = await choiceRefusal(tx, update, {
              bankAccountIds: versions.map((row) => row.bankAccountId),
              categoryId: expense.categoryId,
            });
            if (refused) return { refused };

            await tx
              .update(expenses)
              .set({ name: update.name, categoryId: update.categoryId })
              .where(withId(expenseId));
            await saveSchedule(tx, expense, versions, update);
            return { updated: true };
          });
        },

        async archive(expenseId: string) {
          return await setArchived(expenseId, true);
        },

        async restore(expenseId: string) {
          return await setArchived(expenseId, false);
        },
      };
    },
  };
}

export type ExpenseRepository = ReturnType<typeof createExpenseRepository>;
