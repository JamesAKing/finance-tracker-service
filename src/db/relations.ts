import { defineRelations } from "drizzle-orm";
import * as schema from "./schema.ts";

export const relations = defineRelations(schema, (r) => ({
	bankAccountChanges: {
		bankAccount: r.one.bankAccounts({
			from: r.bankAccountChanges.bankAccountId,
			to: r.bankAccounts.id
		}),
	},
	bankAccounts: {
		bankAccountChanges: r.many.bankAccountChanges(),
		user: r.one.users({
			from: r.bankAccounts.userId,
			to: r.users.id
		}),
	},
	users: {
		bankAccounts: r.many.bankAccounts(),
		categories: r.many.categories(),
		idempotencyKeys: r.many.idempotencyKeys(),
		sessions: r.many.sessions(),
	},
	categories: {
		user: r.one.users({
			from: r.categories.userId,
			to: r.users.id
		}),
		categoryChanges: r.many.categoryChanges(),
	},
	categoryChanges: {
		category: r.one.categories({
			from: r.categoryChanges.categoryId,
			to: r.categories.id
		}),
	},
	idempotencyKeys: {
		user: r.one.users({
			from: r.idempotencyKeys.userId,
			to: r.users.id
		}),
	},
	sessions: {
		user: r.one.users({
			from: r.sessions.userId,
			to: r.users.id
		}),
	},
}))