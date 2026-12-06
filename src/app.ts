import cookieParser from "cookie-parser";
import { sql } from "drizzle-orm";
import express, { type RequestHandler } from "express";
import { enforceApiContract, problemHandlers } from "./api-contract.ts";
import type { Database } from "./db/db.ts";
import {
  BACKCHANNEL_LOGOUT_PATH,
  createBackchannelLogoutHandler,
  createBackchannelLogoutRateLimiter,
} from "./features/auth/backchannel-logout.ts";
import { type AuthRouterOptions, createAuthRouter } from "./features/auth/routes.ts";
import type { BankAccountRepository } from "./features/bank-accounts/bank-accounts-repository.ts";
import { createBankAccountsRouter } from "./features/bank-accounts/routes.ts";
import type { CategoryRepository } from "./features/categories/categories-repository.ts";
import { createCategoriesRouter } from "./features/categories/routes.ts";
import type { ExpenseRepository } from "./features/expenses/expenses-repository.ts";
import { createExpensesRouter } from "./features/expenses/routes.ts";
import type { IdempotencyRepository } from "./features/idempotency/idempotency-repository.ts";
import { requireCsrf } from "./middleware/require-csrf.ts";
import { setSecureHeaders } from "./security-headers.ts";
import { type Clock, utcClock } from "./time/today.ts";

type CreateAppOptions = {
  db: Database;
  auth: AuthRouterOptions;
  bankAccounts: BankAccountRepository;
  categories: CategoryRepository;
  expenses: ExpenseRepository;
  idempotencyKeys: IdempotencyRepository;
  requireAuth: RequestHandler;
  trustProxyHops?: number;
  clock?: Clock;
};

export default function createApp({
  db,
  auth,
  bankAccounts,
  categories,
  expenses,
  idempotencyKeys,
  requireAuth,
  trustProxyHops = 0,
  clock = utcClock,
}: CreateAppOptions) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", trustProxyHops);

  app.use(setSecureHeaders);
  app.use(cookieParser());
  app.use(express.json());
  app.use("/api/auth/logout", express.urlencoded({ extended: false }));
  app.use(BACKCHANNEL_LOGOUT_PATH, express.urlencoded({ extended: false }));
  app.use(enforceApiContract());
  app.post(
    BACKCHANNEL_LOGOUT_PATH,
    createBackchannelLogoutRateLimiter(auth),
    createBackchannelLogoutHandler(auth),
  );
  app.use(requireCsrf);

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/health/ready", async (_req, res) => {
    try {
      await db.execute(sql`SELECT 1`);
      res.status(200).json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  app.use("/api/auth", createAuthRouter(auth));

  app.use(
    "/api/bank-accounts",
    createBankAccountsRouter({ requireAuth, bankAccounts, idempotencyKeys }),
  );

  app.use("/api/categories", createCategoriesRouter({ requireAuth, categories, idempotencyKeys }));

  app.use("/api/expenses", createExpensesRouter({ requireAuth, expenses, idempotencyKeys, clock }));

  app.use(problemHandlers);

  return app;
}
