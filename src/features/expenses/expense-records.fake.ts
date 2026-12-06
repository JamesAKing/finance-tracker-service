import type { ExpenseRecord, ExpenseVersionRecord } from "./expenses-repository.ts";

export const date = (value: string) => Temporal.PlainDate.from(value);

export const CURRENT_ACCOUNT = {
  id: "1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8",
  name: "Current",
  archived: false,
};

export const HOUSING = {
  id: "2c3d4e5f-6071-4b82-9ca3-b4c5d6e7f809",
  name: "Housing",
  archived: false,
};

export function versionRecord(values: Partial<ExpenseVersionRecord> = {}): ExpenseVersionRecord {
  return {
    version: 1,
    amountMinor: 95_000,
    frequency: { count: 1, unit: "month" },
    anchorDate: date("2026-01-01"),
    endDate: null,
    effectiveFrom: date("2026-01-01"),
    effectiveTo: null,
    bankAccount: CURRENT_ACCOUNT,
    createdAt: new Date("2026-01-01T09:00:00.000Z"),
    ...values,
  };
}

export function expenseRecord(
  id: string,
  versions: ExpenseVersionRecord[] = [versionRecord()],
  values: Partial<ExpenseRecord> = {},
): ExpenseRecord {
  return {
    id,
    type: versions[0]?.frequency === null ? "ad_hoc" : "recurring",
    name: "Rent",
    category: HOUSING,
    archived: false,
    archivedAt: null,
    createdAt: new Date("2026-01-01T09:00:00.000Z"),
    versions,
    ...values,
  };
}
