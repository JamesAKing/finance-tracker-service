import { sql } from "drizzle-orm";
import type { Database } from "./db.ts";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function withUser<T>(
  db: Database,
  userId: string,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.user_id', ${userId}, true)`);
    return await work(tx);
  });
}
