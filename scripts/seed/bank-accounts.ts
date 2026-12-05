import type { components } from "../../src/api/openapi.ts";
import type { ApiClient } from "./session.ts";

type BankAccount = components["schemas"]["BankAccount"];

type WantedBankAccount = {
  name: string;
  archived?: boolean;
};

const WANTED_BANK_ACCOUNTS: WantedBankAccount[] = [
  { name: "Current account" },
  { name: "Joint account" },
  { name: "Savings" },
  { name: "Old credit card", archived: true },
];

async function seedOne(api: ApiClient, existing: BankAccount[], wanted: WantedBankAccount) {
  const found = existing.find((account) => account.name === wanted.name);
  const id = found?.id ?? (await api.create("/api/bank-accounts", { name: wanted.name }));
  const changes = found ? [] : ["created"];

  if (wanted.archived && !found?.archivedAt) {
    await api.send("POST", `/api/bank-accounts/${id}/archive`);
    changes.push("archived");
  }

  return `${wanted.name}: ${changes.length > 0 ? changes.join(", ") : "already there"}`;
}

export async function seedBankAccounts(api: ApiClient) {
  const existing = await api.get<BankAccount[]>("/api/bank-accounts");
  const results: string[] = [];

  for (const wanted of WANTED_BANK_ACCOUNTS) {
    results.push(await seedOne(api, existing, wanted));
  }

  return results;
}
