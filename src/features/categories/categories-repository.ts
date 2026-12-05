import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../../db/db.ts";
import { categories, categoryChanges, defaultCategories } from "../../db/schema.ts";
import { type Transaction, withUser } from "../../db/with-user.ts";

export type CategoryStatus = "active" | "archived";
export type CategoryChangeField = "created" | "name" | "archived" | "restored";

type ChangeEntry = {
  field: CategoryChangeField;
  oldValue?: string | null;
  newValue?: string | null;
};

function hasStatus(status: CategoryStatus) {
  return status === "archived" ? isNotNull(categories.archivedAt) : isNull(categories.archivedAt);
}

async function recordChange(tx: Transaction, categoryId: string, change: ChangeEntry) {
  await tx.insert(categoryChanges).values({ categoryId, ...change });
}

export async function copyDefaultCategories(tx: Transaction, userId: string) {
  const defaults = await tx
    .select({ name: defaultCategories.name })
    .from(defaultCategories)
    .orderBy(asc(defaultCategories.sortOrder));
  if (defaults.length === 0) return;

  const firstCreatedAt = Date.now();
  const created = await tx
    .insert(categories)
    .values(
      defaults.map(({ name }, position) => {
        const createdAt = new Date(firstCreatedAt + position);
        return { userId, name, createdAt, updatedAt: createdAt };
      }),
    )
    .returning({ id: categories.id, name: categories.name });

  await tx
    .insert(categoryChanges)
    .values(created.map(({ id, name }) => ({ categoryId: id, field: "created", newValue: name })));
}

export function createCategoryRepository(db: Database) {
  return {
    forUser(userId: string) {
      const ownedByUser = eq(categories.userId, userId);
      const withId = (categoryId: string) => and(ownedByUser, eq(categories.id, categoryId));
      const asUser = <T>(work: (tx: Transaction) => Promise<T>) => withUser(db, userId, work);

      async function findForUpdate(tx: Transaction, categoryId: string) {
        const [row] = await tx.select().from(categories).where(withId(categoryId)).for("update");
        return row;
      }

      async function setStatus(categoryId: string, status: CategoryStatus) {
        return await asUser(async (tx) => {
          const row = await findForUpdate(tx, categoryId);
          if (!row) return false;

          const isArchived = row.archivedAt !== null;
          if (isArchived === (status === "archived")) return true;

          const now = new Date();
          await tx
            .update(categories)
            .set({ archivedAt: status === "archived" ? now : null, updatedAt: now })
            .where(withId(categoryId));
          await recordChange(tx, categoryId, {
            field: status === "archived" ? "archived" : "restored",
          });
          return true;
        });
      }

      return {
        async list(status?: CategoryStatus) {
          return await asUser((tx) =>
            tx
              .select()
              .from(categories)
              .where(and(ownedByUser, status && hasStatus(status)))
              .orderBy(
                asc(isNotNull(categories.archivedAt)),
                asc(categories.createdAt),
                asc(categories.id),
              ),
          );
        },

        async create(name: string) {
          return await asUser(async (tx) => {
            const [row] = await tx
              .insert(categories)
              .values({ userId, name })
              .returning({ id: categories.id });
            if (!row) throw new Error("Insert returned no category");

            await recordChange(tx, row.id, { field: "created", newValue: name });
            return row.id;
          });
        },

        async rename(categoryId: string, name: string) {
          return await asUser(async (tx) => {
            const row = await findForUpdate(tx, categoryId);
            if (!row) return false;
            if (row.name === name) return true;

            await tx
              .update(categories)
              .set({ name, updatedAt: new Date() })
              .where(withId(categoryId));
            await recordChange(tx, categoryId, {
              field: "name",
              oldValue: row.name,
              newValue: name,
            });
            return true;
          });
        },

        async archive(categoryId: string) {
          return await setStatus(categoryId, "archived");
        },

        async restore(categoryId: string) {
          return await setStatus(categoryId, "active");
        },

        async changes(categoryId: string) {
          return await asUser(async (tx) => {
            const [owned] = await tx
              .select({ id: categories.id })
              .from(categories)
              .where(withId(categoryId));
            if (!owned) return undefined;

            return await tx
              .select()
              .from(categoryChanges)
              .where(eq(categoryChanges.categoryId, categoryId))
              .orderBy(desc(categoryChanges.changedAt), desc(categoryChanges.id));
          });
        },
      };
    },
  };
}

export type CategoryRow = typeof categories.$inferSelect;
export type CategoryChangeRow = typeof categoryChanges.$inferSelect;

export type CategoryRepository = ReturnType<typeof createCategoryRepository>;
