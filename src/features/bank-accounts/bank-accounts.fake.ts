import { mock } from "node:test";
import type {
  BankAccountChangeRow,
  BankAccountRepository,
  BankAccountRow,
} from "./bank-accounts-repository.ts";

type UserBankAccounts = ReturnType<BankAccountRepository["forUser"]>;

export const FAKE_BANK_ACCOUNT_ID = "6f1c2d3e-4a5b-4c6d-8e7f-901234567890";
export const MISSING_BANK_ACCOUNT_ID = "00000000-0000-4000-8000-000000000000";

const isKnown = (bankAccountId: string) => bankAccountId === FAKE_BANK_ACCOUNT_ID;

export function createFakeBankAccounts(
  rows: BankAccountRow[] = [],
  changeRows: BankAccountChangeRow[] = [],
) {
  const list = mock.fn<UserBankAccounts["list"]>(async () => rows);
  const create = mock.fn<UserBankAccounts["create"]>(async () => FAKE_BANK_ACCOUNT_ID);
  const rename = mock.fn<UserBankAccounts["rename"]>(async (id) => isKnown(id));
  const archive = mock.fn<UserBankAccounts["archive"]>(async (id) => isKnown(id));
  const restore = mock.fn<UserBankAccounts["restore"]>(async (id) => isKnown(id));
  const changes = mock.fn<UserBankAccounts["changes"]>(async (id) =>
    isKnown(id) ? changeRows : undefined,
  );
  const methods = { list, create, rename, archive, restore, changes };
  const forUser = mock.fn<BankAccountRepository["forUser"]>(() => methods);

  return { repository: { forUser }, forUser, ...methods };
}
