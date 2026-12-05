import { sql } from "drizzle-orm";
import type { Database } from "./db.ts";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function setCurrentUser(tx: Transaction, userId: string) {
  await tx.execute(sql`SELECT set_config('app.user_id', ${userId}, true)`);
}

export async function withUser<T>(
  db: Database,
  userId: string,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return await db.transaction(async (tx) => {
    await setCurrentUser(tx, userId);
    return await work(tx);
  });
}
