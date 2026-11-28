import { defineRelations } from "drizzle-orm";
import * as schema from "./schema.ts";

export const relations = defineRelations(schema, (r) => ({
	accountChanges: {
		bankAccount: r.one.bankAccounts({
			from: r.accountChanges.bankAccountId,
			to: r.bankAccounts.id
		}),
	},
	bankAccounts: {
		accountChanges: r.many.accountChanges(),
		user: r.one.users({
			from: r.bankAccounts.userId,
			to: r.users.id
		}),
	},
	users: {
		bankAccounts: r.many.bankAccounts(),
		sessions: r.many.sessions(),
	},
	sessions: {
		user: r.one.users({
			from: r.sessions.userId,
			to: r.users.id
		}),
	},
}))