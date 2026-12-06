import { mock } from "node:test";
import type { ExpenseRecord, ExpenseRepository } from "./expenses-repository.ts";

type UserExpenses = ReturnType<ExpenseRepository["forUser"]>;

export const FAKE_EXPENSE_ID = "7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
export const MISSING_EXPENSE_ID = "00000000-0000-4000-8000-000000000000";

export function createFakeExpenses(rows: ExpenseRecord[] = []) {
  const list = mock.fn<UserExpenses["list"]>(async () => rows);
  const find = mock.fn<UserExpenses["find"]>(async (id) => rows.find((row) => row.id === id));
  const create = mock.fn<UserExpenses["create"]>(async () => ({ id: FAKE_EXPENSE_ID }));
  const methods = { list, find, create };
  const forUser = mock.fn<ExpenseRepository["forUser"]>(() => methods);

  return { repository: { forUser }, forUser, ...methods };
}
