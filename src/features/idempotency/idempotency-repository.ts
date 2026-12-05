import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "../../db/db.ts";
import { idempotencyKeys } from "../../db/schema.ts";
import { type Transaction, withUser } from "../../db/with-user.ts";

export const DEFAULT_IDEMPOTENCY_KEY_TTL_SECONDS = 24 * 60 * 60;

export type StoredResponse = { statusCode: number; location: string | null };

export type IdempotencyClaim =
  | { outcome: "claimed" }
  | { outcome: "replay"; response: StoredResponse }
  | { outcome: "in-progress" }
  | { outcome: "different-request" };

export type IdempotencyKeys = {
  claim(key: string, requestHash: string): Promise<IdempotencyClaim>;
  complete(key: string, response: StoredResponse): Promise<void>;
  release(key: string): Promise<void>;
};

export type IdempotencyRepository = {
  forUser(userId: string): IdempotencyKeys;
};

export function createIdempotencyRepository(
  db: Database,
  { ttlSeconds = DEFAULT_IDEMPOTENCY_KEY_TTL_SECONDS } = {},
): IdempotencyRepository {
  return {
    forUser(userId) {
      const ownedByUser = eq(idempotencyKeys.userId, userId);
      const withKey = (key: string) => and(ownedByUser, eq(idempotencyKeys.key, key));
      const asUser = <T>(work: (tx: Transaction) => Promise<T>) => withUser(db, userId, work);

      return {
        async claim(key, requestHash) {
          return await asUser(async (tx) => {
            await tx
              .delete(idempotencyKeys)
              .where(
                and(
                  ownedByUser,
                  lt(idempotencyKeys.createdAt, sql`now() - make_interval(secs => ${ttlSeconds})`),
                ),
              );

            const inserted = await tx
              .insert(idempotencyKeys)
              .values({ userId, key, requestHash })
              .onConflictDoNothing()
              .returning({ key: idempotencyKeys.key });
            if (inserted.length > 0) return { outcome: "claimed" };

            const [row] = await tx.select().from(idempotencyKeys).where(withKey(key));
            if (!row) throw new Error("Idempotency key vanished while it was being claimed");

            if (row.requestHash !== requestHash) return { outcome: "different-request" };
            if (row.statusCode === null) return { outcome: "in-progress" };
            return {
              outcome: "replay",
              response: { statusCode: row.statusCode, location: row.location },
            };
          });
        },

        async complete(key, { statusCode, location }) {
          await asUser(async (tx) => {
            await tx
              .update(idempotencyKeys)
              .set({ statusCode, location })
              .where(and(withKey(key), isNull(idempotencyKeys.statusCode)));
          });
        },

        async release(key) {
          await asUser(async (tx) => {
            await tx
              .delete(idempotencyKeys)
              .where(and(withKey(key), isNull(idempotencyKeys.statusCode)));
          });
        },
      };
    },
  };
}
