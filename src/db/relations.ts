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
		idempotencyKeys: r.many.idempotencyKeys(),
		sessions: r.many.sessions(),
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