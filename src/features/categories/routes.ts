import express, { type RequestHandler, type Response } from "express";
import { HttpError } from "../../api-contract.ts";
import type { ApiRequest, ApiResponse, Schemas } from "../../api/handlers.ts";
import { currentUser } from "../auth/require-auth.ts";
import type { IdempotencyRepository } from "../idempotency/idempotency-repository.ts";
import { createIdempotent } from "../idempotency/idempotent.ts";
import type {
  CategoryChangeField,
  CategoryChangeRow,
  CategoryRepository,
  CategoryRow,
} from "./categories-repository.ts";

export type CategoriesRouterOptions = {
  categories: CategoryRepository;
  idempotencyKeys: IdempotencyRepository;
  requireAuth: RequestHandler;
};

function toCategory(row: CategoryRow): Schemas["Category"] {
  return {
    id: row.id,
    name: row.name,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toCategoryChange(row: CategoryChangeRow): Schemas["CategoryChange"] {
  return {
    id: row.id,
    field: row.field as CategoryChangeField,
    oldValue: row.oldValue,
    newValue: row.newValue,
    changedAt: row.changedAt.toISOString(),
  };
}

function categoryNotFound() {
  return new HttpError(404, "Category not found");
}

export function createCategoriesRouter({
  requireAuth,
  categories,
  idempotencyKeys,
}: CategoriesRouterOptions) {
  const router = express.Router();
  const forCurrentUser = (res: Response) => categories.forUser(currentUser(res).userId);

  const idempotent = createIdempotent(idempotencyKeys);

  router.use(requireAuth);

  router.get("/", async (req: ApiRequest<"listCategories">, res: ApiResponse<"listCategories">) => {
    const rows = await forCurrentUser(res).list(req.query.status);

    res.json(rows.map(toCategory));
  });

  router.post(
    "/",
    idempotent,
    async (req: ApiRequest<"createCategory">, res: ApiResponse<"createCategory">) => {
      const id = await forCurrentUser(res).create(req.body.name);

      res.status(201).location(`${req.baseUrl}/${id}`).end();
    },
  );

  router.patch(
    "/:categoryId",
    async (req: ApiRequest<"updateCategory">, res: ApiResponse<"updateCategory">) => {
      const found = await forCurrentUser(res).rename(req.params.categoryId, req.body.name);
      if (!found) throw categoryNotFound();

      res.status(204).end();
    },
  );

  router.post(
    "/:categoryId/archive",
    async (req: ApiRequest<"archiveCategory">, res: ApiResponse<"archiveCategory">) => {
      const found = await forCurrentUser(res).archive(req.params.categoryId);
      if (!found) throw categoryNotFound();

      res.status(204).end();
    },
  );

  router.post(
    "/:categoryId/restore",
    async (req: ApiRequest<"restoreCategory">, res: ApiResponse<"restoreCategory">) => {
      const found = await forCurrentUser(res).restore(req.params.categoryId);
      if (!found) throw categoryNotFound();

      res.status(204).end();
    },
  );

  router.get(
    "/:categoryId/changes",
    async (req: ApiRequest<"listCategoryChanges">, res: ApiResponse<"listCategoryChanges">) => {
      const rows = await forCurrentUser(res).changes(req.params.categoryId);
      if (!rows) throw categoryNotFound();

      res.json(rows.map(toCategoryChange));
    },
  );

  return router;
}
