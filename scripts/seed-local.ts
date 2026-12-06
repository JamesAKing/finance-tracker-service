import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";
import type { components } from "../src/api/openapi.ts";
import { type ApiClient, signIn } from "./seed/session.ts";

type Schemas = components["schemas"];
type Named = { id: string; name: string; archivedAt: string | null };

type LocalExpense = Omit<Schemas["ExpenseInput"], "bankAccountId" | "categoryId"> & {
  bankAccount: string;
  category: string;
};

type LocalSeed = {
  user: { email: string; password: string; firstName: string; lastName: string };
  bankAccounts: string[];
  categories: string[];
  expenses: LocalExpense[];
};

const LOCAL_FOLDER = join(import.meta.dirname, "seed", "local");
const apiUrl = process.env.SEED_API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const keycloakUrl = process.env.SEED_KEYCLOAK_URL ?? "http://localhost:8080";
const realm = process.env.SEED_KEYCLOAK_REALM ?? "finance-tracker";
const reset = process.argv.includes("--reset");

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

async function keycloakAdminToken() {
  const res = await fetch(`${keycloakUrl}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: process.env.KEYCLOAK_ADMIN_USERNAME ?? "admin",
      password: required("KEYCLOAK_ADMIN_PASSWORD"),
    }),
  });
  if (!res.ok) throw new Error(`Keycloak admin sign-in failed: ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function ensureKeycloakUser(user: LocalSeed["user"]) {
  const res = await fetch(`${keycloakUrl}/admin/realms/${realm}/users`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await keycloakAdminToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      username: user.email,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      emailVerified: true,
      enabled: true,
      credentials: [{ type: "password", value: user.password, temporary: false }],
    }),
  });
  if (res.status === 409) return "already in Keycloak";
  if (!res.ok) throw new Error(`Creating ${user.email} in Keycloak failed: ${await res.text()}`);
  return "created in Keycloak";
}

async function deleteAppData(email: string) {
  const client = new Client({ connectionString: required("DATABASE_OWNER_URL") });
  await client.connect();
  try {
    const result = await client.query("DELETE FROM users WHERE email = $1", [email]);
    return result.rowCount ?? 0;
  } finally {
    await client.end();
  }
}

function idNamed(rows: Named[], name: string) {
  const found = rows.find((row) => row.name === name && row.archivedAt === null);
  if (!found) throw new Error(`No active "${name}"`);
  return found.id;
}

async function ensureNamed(api: ApiClient, path: string, names: string[]) {
  const existing = await api.get<Named[]>(path);
  for (const name of names) {
    if (!existing.some((row) => row.name === name)) await api.create(path, { name });
  }
  return await api.get<Named[]>(path);
}

async function seedExpenses(api: ApiClient, seed: LocalSeed) {
  const bankAccounts = await ensureNamed(api, "/api/bank-accounts", seed.bankAccounts);
  const categories = await ensureNamed(api, "/api/categories", seed.categories);
  const existing = await api.get<Schemas["ExpenseSummary"][]>("/api/expenses");
  let created = 0;

  for (const { bankAccount, category, ...expense } of seed.expenses) {
    if (existing.some((row) => row.name === expense.name)) continue;
    await api.create("/api/expenses", {
      ...expense,
      bankAccountId: idNamed(bankAccounts, bankAccount),
      categoryId: idNamed(categories, category),
    });
    created += 1;
  }

  return `${created} expenses created, ${seed.expenses.length - created} already there`;
}

async function seedFile(file: string) {
  const seed = JSON.parse(await readFile(join(LOCAL_FOLDER, file), "utf8")) as LocalSeed;
  console.log(`\n${file} (${seed.user.email})`);
  console.log(`  ${await ensureKeycloakUser(seed.user)}`);

  if (reset) console.log(`  removed app data for ${await deleteAppData(seed.user.email)} user`);

  const api = await signIn(apiUrl, seed.user);
  try {
    console.log(`  ${await seedExpenses(api, seed)}`);
  } finally {
    await api.signOut();
  }
}

try {
  const files = (await readdir(LOCAL_FOLDER).catch(() => [])).filter((file) =>
    file.endsWith(".json"),
  );
  if (files.length === 0) console.log(`No local seed files in ${LOCAL_FOLDER}`);
  for (const file of files) await seedFile(file);
} catch (error) {
  console.error(`Local seed failed: ${(error as Error).message}`);
  process.exit(1);
}
