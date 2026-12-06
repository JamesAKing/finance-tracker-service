import type { components } from "../../src/api/openapi.ts";
import type { ApiClient } from "./session.ts";

type Schemas = components["schemas"];
type Named = { id: string; name: string; archivedAt: string | null };

type WantedExpense = Omit<Schemas["ExpenseInput"], "bankAccountId" | "categoryId"> & {
  bankAccount: string;
  category: string;
  priceChange?: { from: string; amountMinor: number };
  archived?: boolean;
};

const WANTED_EXPENSES: WantedExpense[] = [
  {
    type: "recurring",
    name: "Rent",
    amountMinor: 95_000,
    frequency: { count: 1, unit: "month" },
    nextDueDate: "2027-01-01",
    startDate: "2026-01-01",
    bankAccount: "Current account",
    category: "Housing",
  },
  {
    type: "recurring",
    name: "Streaming",
    amountMinor: 1_099,
    frequency: { count: 1, unit: "month" },
    nextDueDate: "2026-12-14",
    startDate: "2026-06-14",
    bankAccount: "Current account",
    category: "Subscriptions",
    priceChange: { from: "2027-02-01", amountMinor: 1_299 },
  },
  {
    type: "recurring",
    name: "Car insurance",
    amountMinor: 48_000,
    frequency: { count: 1, unit: "year" },
    nextDueDate: "2027-03-01",
    startDate: "2026-03-01",
    bankAccount: "Joint account",
    category: "Insurance",
  },
  {
    type: "recurring",
    name: "Window cleaner",
    amountMinor: 1_500,
    frequency: { count: 6, unit: "week" },
    nextDueDate: "2026-12-18",
    startDate: "2026-11-01",
    bankAccount: "Joint account",
    category: "Housing",
  },
  {
    type: "recurring",
    name: "Gym",
    amountMinor: 3_500,
    frequency: { count: 1, unit: "month" },
    nextDueDate: "2026-12-20",
    startDate: "2026-06-20",
    endDate: "2027-05-20",
    bankAccount: "Current account",
    category: "Entertainment",
  },
  {
    type: "ad_hoc",
    name: "Boiler repair",
    amountMinor: 20_000,
    nextDueDate: "2026-12-22",
    bankAccount: "Joint account",
    category: "Other",
  },
  {
    type: "recurring",
    name: "Old phone contract",
    amountMinor: 2_500,
    frequency: { count: 1, unit: "month" },
    nextDueDate: "2026-12-05",
    bankAccount: "Current account",
    category: "Utilities",
    archived: true,
  },
];

function activeIdNamed(rows: Named[], name: string) {
  const found = rows.find((row) => row.name === name && row.archivedAt === null);
  if (!found) throw new Error(`No active "${name}" to seed expenses with`);
  return found.id;
}

export async function seedExpenses(api: ApiClient) {
  const [existing, bankAccounts, categories] = await Promise.all([
    api.get<Schemas["ExpenseSummary"][]>("/api/expenses"),
    api.get<Named[]>("/api/bank-accounts"),
    api.get<Named[]>("/api/categories"),
  ]);
  const results: string[] = [];

  for (const { bankAccount, category, priceChange, archived, ...wanted } of WANTED_EXPENSES) {
    if (existing.some((expense) => expense.name === wanted.name)) {
      results.push(`${wanted.name}: already there`);
      continue;
    }

    const input = {
      ...wanted,
      bankAccountId: activeIdNamed(bankAccounts, bankAccount),
      categoryId: activeIdNamed(categories, category),
    };
    const id = await api.create("/api/expenses", input);
    const changes = ["created"];

    if (priceChange) {
      const { type: _, startDate: _start, ...values } = input;
      await api.send("POST", `/api/expenses/${id}/update`, { ...values, ...priceChange });
      changes.push(`price from ${priceChange.from}`);
    }
    if (archived) {
      await api.send("POST", `/api/expenses/${id}/archive`);
      changes.push("archived");
    }
    results.push(`${wanted.name}: ${changes.join(", ")}`);
  }

  return results;
}
