import { mock } from "node:test";
import type {
  CategoryChangeRow,
  CategoryRepository,
  CategoryRow,
} from "./categories-repository.ts";

type UserCategories = ReturnType<CategoryRepository["forUser"]>;

export const FAKE_CATEGORY_ID = "6f1c2d3e-4a5b-4c6d-8e7f-901234567890";
export const MISSING_CATEGORY_ID = "00000000-0000-4000-8000-000000000000";

const isKnown = (categoryId: string) => categoryId === FAKE_CATEGORY_ID;

export function createFakeCategories(
  rows: CategoryRow[] = [],
  changeRows: CategoryChangeRow[] = [],
) {
  const list = mock.fn<UserCategories["list"]>(async () => rows);
  const create = mock.fn<UserCategories["create"]>(async () => FAKE_CATEGORY_ID);
  const rename = mock.fn<UserCategories["rename"]>(async (id) => isKnown(id));
  const archive = mock.fn<UserCategories["archive"]>(async (id) => isKnown(id));
  const restore = mock.fn<UserCategories["restore"]>(async (id) => isKnown(id));
  const changes = mock.fn<UserCategories["changes"]>(async (id) =>
    isKnown(id) ? changeRows : undefined,
  );
  const methods = { list, create, rename, archive, restore, changes };
  const forUser = mock.fn<CategoryRepository["forUser"]>(() => methods);

  return { repository: { forUser }, forUser, ...methods };
}
