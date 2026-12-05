import type { components } from "../../src/api/openapi.ts";
import type { ApiClient } from "./session.ts";

type Category = components["schemas"]["Category"];

type WantedCategory = {
  name: string;
  archived?: boolean;
};

const WANTED_CATEGORIES: WantedCategory[] = [{ name: "Pets" }, { name: "Old gym", archived: true }];

async function seedOne(api: ApiClient, existing: Category[], wanted: WantedCategory) {
  const found = existing.find((category) => category.name === wanted.name);
  const id = found?.id ?? (await api.create("/api/categories", { name: wanted.name }));
  const changes = found ? [] : ["created"];

  if (wanted.archived && !found?.archivedAt) {
    await api.send("POST", `/api/categories/${id}/archive`);
    changes.push("archived");
  }

  return `${wanted.name}: ${changes.length > 0 ? changes.join(", ") : "already there"}`;
}

export async function seedCategories(api: ApiClient) {
  const existing = await api.get<Category[]>("/api/categories");
  const results: string[] = [];

  for (const wanted of WANTED_CATEGORIES) {
    results.push(await seedOne(api, existing, wanted));
  }

  return results;
}
