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
		expenseVersions: r.many.expenseVersions(),
	},
	users: {
		bankAccounts: r.many.bankAccounts(),
		categories: r.many.categories(),
		expenseVersions: r.many.expenseVersions(),
		expenses: r.many.expenses(),
		idempotencyKeys: r.many.idempotencyKeys(),
		sessions: r.many.sessions(),
	},
	categories: {
		user: r.one.users({
			from: r.categories.userId,
			to: r.users.id
		}),
		categoryChanges: r.many.categoryChanges(),
		expenseVersions: r.many.expenseVersions(),
	},
	categoryChanges: {
		category: r.one.categories({
			from: r.categoryChanges.categoryId,
			to: r.categories.id
		}),
	},
	expenseVersions: {
		bankAccount: r.one.bankAccounts({
			from: r.expenseVersions.bankAccountId,
			to: r.bankAccounts.id
		}),
		category: r.one.categories({
			from: r.expenseVersions.categoryId,
			to: r.categories.id
		}),
		user: r.one.users({
			from: r.expenseVersions.createdBy,
			to: r.users.id
		}),
		expense: r.one.expenses({
			from: [r.expenseVersions.expenseId, r.expenseVersions.expenseType],
			to: [r.expenses.id, r.expenses.type]
		}),
	},
	expenses: {
		expenseVersions: r.many.expenseVersions(),
		user: r.one.users({
			from: r.expenses.userId,
			to: r.users.id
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