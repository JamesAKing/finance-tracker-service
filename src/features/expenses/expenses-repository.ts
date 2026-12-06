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
  name: string;
  bankAccount: NamedReference;
  category: NamedReference;
  createdAt: Date;
};

export type ExpenseRecord = Omit<ExpenseSchedule, "versions"> & {
  id: string;
  type: ExpenseType;
  archivedAt: Date | null;
  createdAt: Date;
  versions: ExpenseVersionRecord[];
};

export type NewExpense = {
  type: ExpenseType;
  name: string;
  amountMinor: number;
  frequency: Frequency | null;
  anchorDate: Temporal.PlainDate;
  endDate: Temporal.PlainDate | null;
  effectiveFrom: Temporal.PlainDate;
  bankAccountId: string;
  categoryId: string;
};

export type CreateExpenseRefusal =
  | "bank-account-not-found"
  | "bank-account-archived"
  | "category-not-found"
  | "category-archived";

export type CreateExpenseResult = { id: string } | { refused: CreateExpenseRefusal };

const toDate = (value: string) => Temporal.PlainDate.from(value);
const toDateOrNull = (value: string | null) => (value === null ? null : toDate(value));

function hasStatus(status: ExpenseStatusFilter) {
  return status === "archived" ? isNotNull(expenses.archivedAt) : isNull(expenses.archivedAt);
}

async function checkChoice(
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

async function refusalFor(tx: Transaction, expense: NewExpense) {
  const bankAccount = await checkChoice(tx, bankAccounts, expense.bankAccountId);
  if (bankAccount !== "active") return `bank-account-${bankAccount}` as const;

  const category = await checkChoice(tx, categories, expense.categoryId);
  if (category !== "active") return `category-${category}` as const;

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
      category: { id: categories.id, name: categories.name, archivedAt: categories.archivedAt },
    })
    .from(expenseVersions)
    .innerJoin(bankAccounts, eq(bankAccounts.id, expenseVersions.bankAccountId))
    .innerJoin(categories, eq(categories.id, expenseVersions.categoryId))
    .where(inArray(expenseVersions.expenseId, expenseIds))
    .orderBy(asc(expenseVersions.version));
}

type LoadedVersion = Awaited<ReturnType<typeof loadVersions>>[number];

function toReference({ id, name, archivedAt }: LoadedVersion["bankAccount"]): NamedReference {
  return { id, name, archived: archivedAt !== null };
}

function toVersionRecord({ version, bankAccount, category }: LoadedVersion): ExpenseVersionRecord {
  return {
    version: version.version,
    name: version.name,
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
    category: toReference(category),
    createdAt: version.createdAt,
  };
}

export function createExpenseRepository(db: Database) {
  return {
    forUser(userId: string) {
      const ownedByUser = eq(expenses.userId, userId);
      const asUser = <T>(work: (tx: Transaction) => Promise<T>) => withUser(db, userId, work);

      async function load(tx: Transaction, ...conditions: Parameters<typeof and>) {
        const rows = await tx
          .select()
          .from(expenses)
          .where(and(ownedByUser, ...conditions))
          .orderBy(asc(expenses.createdAt), asc(expenses.id));
        const versions = await loadVersions(
          tx,
          rows.map((row) => row.id),
        );

        return rows.map((row): ExpenseRecord => ({
          id: row.id,
          type: row.type as ExpenseType,
          archived: row.archivedAt !== null,
          archivedAt: row.archivedAt,
          createdAt: row.createdAt,
          versions: versions
            .filter((loaded) => loaded.version.expenseId === row.id)
            .map(toVersionRecord),
        }));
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
            const refused = await refusalFor(tx, expense);
            if (refused) return { refused };

            const [row] = await tx
              .insert(expenses)
              .values({ userId, type: expense.type })
              .returning({ id: expenses.id });
            if (!row) throw new Error("Insert returned no expense");

            await tx.insert(expenseVersions).values({
              expenseId: row.id,
              expenseType: expense.type,
              version: 1,
              name: expense.name,
              amountMinor: expense.amountMinor,
              intervalCount: expense.frequency?.count ?? null,
              intervalUnit: expense.frequency?.unit ?? null,
              anchorDate: String(expense.anchorDate),
              endDate: expense.endDate && String(expense.endDate),
              effectiveFrom: String(expense.effectiveFrom),
              bankAccountId: expense.bankAccountId,
              categoryId: expense.categoryId,
              createdBy: userId,
            });
            return { id: row.id };
          });
        },
      };
    },
  };
}

export type ExpenseRepository = ReturnType<typeof createExpenseRepository>;
