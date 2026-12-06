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
  ChoiceRefusal,
  ExpenseRecord,
  ExpenseRepository,
  ExpenseType,
  ExpenseUpdate,
  ExpenseVersionRecord,
  NewExpense,
} from "./expenses-repository.ts";
import { type MonthSummary, monthSummary } from "./month-summary.ts";

export type ExpensesRouterOptions = {
  expenses: ExpenseRepository;
  idempotencyKeys: IdempotencyRepository;
  requireAuth: RequestHandler;
  clock: Clock;
};

const NEXT_DUE_DATE_COUNT = 3;

const refusalMessages: Record<ChoiceRefusal, string> = {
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

function expenseArchived() {
  return new HttpError(409, "This expense is archived. Archived expenses can't be updated");
}

type ValuesInput = Pick<
  Schemas["ExpenseUpdateInput"],
  "name" | "amountMinor" | "frequency" | "nextDueDate" | "endDate" | "bankAccountId" | "categoryId"
>;

function toValues(type: ExpenseType, input: ValuesInput, start: Temporal.PlainDate) {
  const endDate = input.endDate ? Temporal.PlainDate.from(input.endDate) : null;
  const recurring = type === "recurring";

  if (recurring && !input.frequency) throw badRequest("A recurring expense needs a frequency");
  if (!recurring && input.frequency) throw badRequest("A one-off expense has no frequency");
  if (!recurring && endDate) throw badRequest("A one-off expense has no end date");
  if (endDate && compare(endDate, start) < 0) {
    throw badRequest("End date must be on or after the start date");
  }

  return {
    name: input.name,
    amountMinor: input.amountMinor,
    frequency: input.frequency ?? null,
    anchorDate: Temporal.PlainDate.from(input.nextDueDate),
    endDate,
    bankAccountId: input.bankAccountId,
    categoryId: input.categoryId,
  };
}

function toNewExpense(input: Schemas["ExpenseInput"]): NewExpense {
  const anchorDate = Temporal.PlainDate.from(input.nextDueDate);
  const effectiveFrom = input.startDate ? Temporal.PlainDate.from(input.startDate) : anchorDate;

  if (compare(effectiveFrom, anchorDate) > 0) {
    throw badRequest("Start date must be on or before the next due date");
  }

  return { type: input.type, effectiveFrom, ...toValues(input.type, input, effectiveFrom) };
}

function toUpdate(type: ExpenseType, input: Schemas["ExpenseUpdateInput"]): ExpenseUpdate {
  const from = Temporal.PlainDate.from(input.from);
  return { from, ...toValues(type, input, from) };
}

const dateOrNull = (date: Temporal.PlainDate | null) => (date === null ? null : String(date));

function toVersion(version: ExpenseVersionRecord): Schemas["ExpenseVersion"] {
  return {
    version: version.version,
    amountMinor: version.amountMinor,
    frequency: version.frequency,
    anchorDate: String(version.anchorDate),
    endDate: dateOrNull(version.endDate),
    effectiveFrom: String(version.effectiveFrom),
    effectiveTo: dateOrNull(version.effectiveTo),
    bankAccount: version.bankAccount,
    createdAt: version.createdAt.toISOString(),
  };
}

function toSummary(expense: ExpenseRecord, today: Temporal.PlainDate): Schemas["ExpenseSummary"] {
  const version = currentVersion(expense, today);
  const [nextDueDate] = nextDueDates(expense, today, 1);

  return {
    id: expense.id,
    type: expense.type,
    name: expense.name,
    amountMinor: version.amountMinor,
    frequency: version.frequency,
    endDate: dateOrNull(version.endDate),
    bankAccount: version.bankAccount,
    category: expense.category,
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

  const { version, totalMinor, paymentCount, dueDates, spread } = view;
  return {
    id: expense.id,
    type: expense.type,
    name: expense.name,
    amountMinor: version.amountMinor,
    frequency: version.frequency,
    bankAccount: version.bankAccount,
    category: expense.category,
    monthTotalMinor: totalMinor,
    paymentCount,
    dueDates: dueDates.map(String),
    spread,
  };
}

function toSummaryCards({ nextDue, ...figures }: MonthSummary): Schemas["MonthSummary"] {
  return {
    ...figures,
    nextDue: nextDue && { ...nextDue, date: String(nextDue.date) },
  };
}

function toDetail(expense: ExpenseRecord, today: Temporal.PlainDate): Schemas["ExpenseDetail"] {
  return {
    id: expense.id,
    type: expense.type,
    name: expense.name,
    category: expense.category,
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
      const today = todayFor(res);
      const month = req.query.month
        ? Temporal.PlainYearMonth.from(req.query.month)
        : today.toPlainYearMonth();
      const rows = await forCurrentUser(res).list("active");

      res.json({
        month: String(month),
        summary: toSummaryCards(monthSummary(rows, month, today)),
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

  router.post(
    "/:expenseId/update",
    async (req: ApiRequest<"updateExpense">, res: ApiResponse<"updateExpense">) => {
      const userExpenses = forCurrentUser(res);
      const expense = await userExpenses.find(req.params.expenseId);
      if (!expense) throw expenseNotFound();
      if (expense.archived) throw expenseArchived();

      const result = await userExpenses.update(expense.id, toUpdate(expense.type, req.body));
      if ("refused" in result) {
        if (result.refused === "not-found") throw expenseNotFound();
        if (result.refused === "archived") throw expenseArchived();
        throw badRequest(refusalMessages[result.refused]);
      }

      res.status(204).end();
    },
  );

  router.post(
    "/:expenseId/archive",
    async (req: ApiRequest<"archiveExpense">, res: ApiResponse<"archiveExpense">) => {
      const found = await forCurrentUser(res).archive(req.params.expenseId);
      if (!found) throw expenseNotFound();

      res.status(204).end();
    },
  );

  return router;
}
