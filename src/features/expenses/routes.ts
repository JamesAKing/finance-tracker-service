import express, { type RequestHandler, type Response } from "express";
import { HttpError } from "../../api-contract.ts";
import type { ApiRequest, ApiResponse, Schemas } from "../../api/handlers.ts";
import type { Clock } from "../../time/today.ts";
import { currentUser } from "../auth/require-auth.ts";
import type { IdempotencyRepository } from "../idempotency/idempotency-repository.ts";
import { createIdempotent } from "../idempotency/idempotent.ts";
import { nextDueDates } from "./due-dates.ts";
import { currentVersion, monthlyView, statusOf } from "./expense-views.ts";
import type {
  CreateExpenseRefusal,
  ExpenseRecord,
  ExpenseRepository,
  ExpenseVersionRecord,
  NewExpense,
} from "./expenses-repository.ts";

export type ExpensesRouterOptions = {
  expenses: ExpenseRepository;
  idempotencyKeys: IdempotencyRepository;
  requireAuth: RequestHandler;
  clock: Clock;
};

const NEXT_DUE_DATE_COUNT = 3;

const refusalMessages: Record<CreateExpenseRefusal, string> = {
  "bank-account-not-found": "Bank account not found",
  "bank-account-archived": "Bank account is archived. Choose an active bank account",
  "category-not-found": "Category not found",
  "category-archived": "Category is archived. Choose an active category",
};

const compare = (a: Temporal.PlainDate, b: Temporal.PlainDate) => Temporal.PlainDate.compare(a, b);

function badRequest(message: string) {
  return new HttpError(400, message);
}

function expenseNotFound() {
  return new HttpError(404, "Expense not found");
}

function toNewExpense(input: Schemas["ExpenseInput"]): NewExpense {
  const anchorDate = Temporal.PlainDate.from(input.nextDueDate);
  const effectiveFrom = input.startDate ? Temporal.PlainDate.from(input.startDate) : anchorDate;
  const endDate = input.endDate ? Temporal.PlainDate.from(input.endDate) : null;
  const recurring = input.type === "recurring";

  if (recurring && !input.frequency) throw badRequest("A recurring expense needs a frequency");
  if (!recurring && input.frequency) throw badRequest("A one-off expense has no frequency");
  if (!recurring && endDate) throw badRequest("A one-off expense has no end date");
  if (compare(effectiveFrom, anchorDate) > 0) {
    throw badRequest("Start date must be on or before the next due date");
  }
  if (endDate && compare(endDate, anchorDate) < 0) {
    throw badRequest("End date must be on or after the next due date");
  }

  return {
    type: input.type,
    name: input.name,
    amountMinor: input.amountMinor,
    frequency: input.frequency ?? null,
    anchorDate,
    endDate,
    effectiveFrom,
    bankAccountId: input.bankAccountId,
    categoryId: input.categoryId,
  };
}

const dateOrNull = (date: Temporal.PlainDate | null) => (date === null ? null : String(date));

function toVersion(version: ExpenseVersionRecord): Schemas["ExpenseVersion"] {
  return {
    version: version.version,
    name: version.name,
    amountMinor: version.amountMinor,
    frequency: version.frequency,
    anchorDate: String(version.anchorDate),
    endDate: dateOrNull(version.endDate),
    effectiveFrom: String(version.effectiveFrom),
    effectiveTo: dateOrNull(version.effectiveTo),
    bankAccount: version.bankAccount,
    category: version.category,
    createdAt: version.createdAt.toISOString(),
  };
}

function toSummary(expense: ExpenseRecord, today: Temporal.PlainDate): Schemas["ExpenseSummary"] {
  const version = currentVersion(expense, today);
  const [nextDueDate] = nextDueDates(expense, today, 1);

  return {
    id: expense.id,
    type: expense.type,
    name: version.name,
    amountMinor: version.amountMinor,
    frequency: version.frequency,
    endDate: dateOrNull(version.endDate),
    bankAccount: version.bankAccount,
    category: version.category,
    status: statusOf(expense, today),
    nextDueDate: dateOrNull(nextDueDate ?? null),
    archivedAt: expense.archivedAt?.toISOString() ?? null,
    createdAt: expense.createdAt.toISOString(),
  };
}

function toMonthlyExpense(
  expense: ExpenseRecord,
  month: Temporal.PlainYearMonth,
): Schemas["MonthlyExpense"] | undefined {
  const view = monthlyView(expense, month);
  if (!view) return undefined;

  const { version, totalMinor, paymentCount } = view;
  return {
    id: expense.id,
    type: expense.type,
    name: version.name,
    amountMinor: version.amountMinor,
    frequency: version.frequency,
    bankAccount: version.bankAccount,
    category: version.category,
    monthTotalMinor: totalMinor,
    paymentCount,
  };
}

function toDetail(expense: ExpenseRecord, today: Temporal.PlainDate): Schemas["ExpenseDetail"] {
  return {
    id: expense.id,
    type: expense.type,
    status: statusOf(expense, today),
    archivedAt: expense.archivedAt?.toISOString() ?? null,
    createdAt: expense.createdAt.toISOString(),
    current: toVersion(currentVersion(expense, today)),
    versions: expense.versions.map(toVersion),
    nextDueDates: nextDueDates(expense, today, NEXT_DUE_DATE_COUNT).map(String),
  };
}

export function createExpensesRouter({
  requireAuth,
  expenses,
  idempotencyKeys,
  clock,
}: ExpensesRouterOptions) {
  const router = express.Router();
  const userIdOf = (res: Response) => currentUser(res).userId;
  const forCurrentUser = (res: Response) => expenses.forUser(userIdOf(res));
  const todayFor = (res: Response) => clock.today(userIdOf(res));

  const idempotent = createIdempotent(idempotencyKeys);

  router.use(requireAuth);

  router.get("/", async (req: ApiRequest<"listExpenses">, res: ApiResponse<"listExpenses">) => {
    const today = todayFor(res);
    const rows = await forCurrentUser(res).list(req.query.status);

    res.json(rows.map((expense) => toSummary(expense, today)));
  });

  router.post(
    "/",
    idempotent,
    async (req: ApiRequest<"createExpense">, res: ApiResponse<"createExpense">) => {
      const result = await forCurrentUser(res).create(toNewExpense(req.body));
      if ("refused" in result) throw badRequest(refusalMessages[result.refused]);

      res.status(201).location(`${req.baseUrl}/${result.id}`).end();
    },
  );

  router.get(
    "/monthly",
    async (req: ApiRequest<"listMonthlyExpenses">, res: ApiResponse<"listMonthlyExpenses">) => {
      const month = req.query.month
        ? Temporal.PlainYearMonth.from(req.query.month)
        : todayFor(res).toPlainYearMonth();
      const rows = await forCurrentUser(res).list("active");

      res.json({
        month: String(month),
        expenses: rows.flatMap((expense) => toMonthlyExpense(expense, month) ?? []),
      });
    },
  );

  router.get(
    "/:expenseId",
    async (req: ApiRequest<"getExpense">, res: ApiResponse<"getExpense">) => {
      const expense = await forCurrentUser(res).find(req.params.expenseId);
      if (!expense) throw expenseNotFound();

      res.json(toDetail(expense, todayFor(res)));
    },
  );

  return router;
}
