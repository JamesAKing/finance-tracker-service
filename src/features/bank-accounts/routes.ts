import express, { type RequestHandler, type Response } from "express";
import { HttpError } from "../../api-contract.ts";
import type { ApiRequest, ApiResponse, Schemas } from "../../api/handlers.ts";
import { currentUser } from "../auth/require-auth.ts";
import type { IdempotencyRepository } from "../idempotency/idempotency-repository.ts";
import { createIdempotent } from "../idempotency/idempotent.ts";
import type {
  BankAccountChangeField,
  BankAccountChangeRow,
  BankAccountRepository,
  BankAccountRow,
} from "./bank-accounts-repository.ts";

export type BankAccountsRouterOptions = {
  bankAccounts: BankAccountRepository;
  idempotencyKeys: IdempotencyRepository;
  requireAuth: RequestHandler;
};

function toBankAccount(row: BankAccountRow): Schemas["BankAccount"] {
  return {
    id: row.id,
    name: row.name,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toBankAccountChange(row: BankAccountChangeRow): Schemas["BankAccountChange"] {
  return {
    id: row.id,
    field: row.field as BankAccountChangeField,
    oldValue: row.oldValue,
    newValue: row.newValue,
    changedAt: row.changedAt.toISOString(),
  };
}

function bankAccountNotFound() {
  return new HttpError(404, "Bank account not found");
}

export function createBankAccountsRouter({
  requireAuth,
  bankAccounts,
  idempotencyKeys,
}: BankAccountsRouterOptions) {
  const router = express.Router();
  const forCurrentUser = (res: Response) => bankAccounts.forUser(currentUser(res).userId);

  const idempotent = createIdempotent(idempotencyKeys);

  router.use(requireAuth);

  router.get(
    "/",
    async (req: ApiRequest<"listBankAccounts">, res: ApiResponse<"listBankAccounts">) => {
      const rows = await forCurrentUser(res).list(req.query.status);

      res.json(rows.map(toBankAccount));
    },
  );

  router.post(
    "/",
    idempotent,
    async (req: ApiRequest<"createBankAccount">, res: ApiResponse<"createBankAccount">) => {
      const id = await forCurrentUser(res).create(req.body.name);

      res.status(201).location(`${req.baseUrl}/${id}`).end();
    },
  );

  router.patch(
    "/:bankAccountId",
    async (req: ApiRequest<"updateBankAccount">, res: ApiResponse<"updateBankAccount">) => {
      const found = await forCurrentUser(res).rename(req.params.bankAccountId, req.body.name);
      if (!found) throw bankAccountNotFound();

      res.status(204).end();
    },
  );

  router.post(
    "/:bankAccountId/archive",
    async (req: ApiRequest<"archiveBankAccount">, res: ApiResponse<"archiveBankAccount">) => {
      const found = await forCurrentUser(res).archive(req.params.bankAccountId);
      if (!found) throw bankAccountNotFound();

      res.status(204).end();
    },
  );

  router.post(
    "/:bankAccountId/restore",
    async (req: ApiRequest<"restoreBankAccount">, res: ApiResponse<"restoreBankAccount">) => {
      const found = await forCurrentUser(res).restore(req.params.bankAccountId);
      if (!found) throw bankAccountNotFound();

      res.status(204).end();
    },
  );

  router.get(
    "/:bankAccountId/changes",
    async (
      req: ApiRequest<"listBankAccountChanges">,
      res: ApiResponse<"listBankAccountChanges">,
    ) => {
      const rows = await forCurrentUser(res).changes(req.params.bankAccountId);
      if (!rows) throw bankAccountNotFound();

      res.json(rows.map(toBankAccountChange));
    },
  );

  return router;
}
