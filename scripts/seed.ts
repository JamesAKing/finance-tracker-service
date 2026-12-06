import { seedBankAccounts } from "./seed/bank-accounts.ts";
import { seedCategories } from "./seed/categories.ts";
import { seedExpenses } from "./seed/expenses.ts";
import { signIn } from "./seed/session.ts";

const apiUrl = process.env.SEED_API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const user = {
  email: process.env.SEED_EMAIL ?? "test@example.com",
  password: process.env.SEED_PASSWORD ?? "password",
};

const sections = [
  { name: "Bank accounts", seed: seedBankAccounts },
  { name: "Categories", seed: seedCategories },
  { name: "Expenses", seed: seedExpenses },
];

try {
  const api = await signIn(apiUrl, user);
  console.log(`Signed in to ${apiUrl} as ${user.email}`);

  try {
    for (const section of sections) {
      console.log(`\n${section.name}`);
      for (const line of await section.seed(api)) console.log(`  ${line}`);
    }
  } finally {
    await api.signOut();
  }
} catch (error) {
  console.error(`Seed failed: ${(error as Error).message}`);
  process.exit(1);
}
