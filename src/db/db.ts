import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { relations } from "./relations.ts";

// Nothing connects on import; the pool is created when this is called
export function createDb(url: string) {
  return drizzle(url, {
    relations,
  });
}

export type Database = ReturnType<typeof createDb>;

export async function verifyConnection(db: Database, url: string) {
  const { hostname, port, pathname } = new URL(url);
  const target = `${hostname}:${port || 5432}/${pathname.slice(1)}`;

  try {
    await db.execute(sql`SELECT 1`);
  } catch (error) {
    throw new Error(`Could not connect to database at ${target}`, {
      cause: error,
    });
  }
  console.log(`Database connected at ${target}`);
}

type RoleCheck = {
  role: string;
  skipsRowLevelSecurity: boolean;
};

export async function verifyRowLevelSecurityApplies(db: Database) {
  const { rows } = await db.execute<RoleCheck>(sql`
    SELECT
      current_user AS role,
      rolsuper OR rolbypassrls OR EXISTS (
        SELECT 1 FROM pg_tables WHERE tablename = 'bank_accounts' AND tableowner = current_user
      ) AS "skipsRowLevelSecurity"
    FROM pg_roles
    WHERE rolname = current_user
  `);

  const [check] = rows;
  if (!check || check.skipsRowLevelSecurity) {
    throw new Error(
      `The service connects to Postgres as "${check?.role ?? "unknown"}", which skips row level ` +
        "security. Set DATABASE_URL to the finance_tracker_app role.",
    );
  }
}
