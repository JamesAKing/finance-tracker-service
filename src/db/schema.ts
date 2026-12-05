import { bytea, pgTable, uuid, text, customType, smallint, timestamp, integer, bigint, date, index, foreignKey, primaryKey, unique, check, pgPolicy } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const bankAccountChanges = pgTable.withRLS("bank_account_changes", {
	id: uuid().defaultRandom().primaryKey(),
	bankAccountId: uuid("bank_account_id").notNull(),
	field: text().notNull(),
	oldValue: text("old_value"),
	newValue: text("new_value"),
	changedAt: timestamp("changed_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.bankAccountId],
		foreignColumns: [bankAccounts.id],
		name: "bank_account_changes_bank_account_id_fkey"
	}).onDelete("cascade"),
	index("bank_account_changes_bank_account_id_idx").using("btree", table.bankAccountId.asc().nullsLast()),

	pgPolicy("bank_account_changes_owner", { using: sql`(EXISTS ( SELECT 1
   FROM bank_accounts
  WHERE ((bank_accounts.id = bank_account_changes.bank_account_id) AND (bank_accounts.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))))`, withCheck: sql`(EXISTS ( SELECT 1
   FROM bank_accounts
  WHERE ((bank_accounts.id = bank_account_changes.bank_account_id) AND (bank_accounts.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))))` }),
]);

export const bankAccounts = pgTable.withRLS("bank_accounts", {
	id: uuid().defaultRandom().primaryKey(),
	userId: uuid("user_id").notNull(),
	name: text().notNull(),
	archivedAt: timestamp("archived_at", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.userId],
		foreignColumns: [users.id],
		name: "bank_accounts_user_id_fkey"
	}).onDelete("cascade"),
	index("bank_accounts_user_id_idx").using("btree", table.userId.asc().nullsLast()),

	pgPolicy("bank_accounts_owner", { using: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)`, withCheck: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)` }),
check("bank_accounts_name_check", sql`(btrim(name) <> ''::text)`),]);

export const categories = pgTable.withRLS("categories", {
	id: uuid().defaultRandom().primaryKey(),
	userId: uuid("user_id").notNull(),
	name: text().notNull(),
	archivedAt: timestamp("archived_at", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.userId],
		foreignColumns: [users.id],
		name: "categories_user_id_fkey"
	}).onDelete("cascade"),
	index("categories_user_id_idx").using("btree", table.userId.asc().nullsLast()),

	pgPolicy("categories_owner", { using: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)`, withCheck: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)` }),
check("categories_name_check", sql`(btrim(name) <> ''::text)`),]);

export const categoryChanges = pgTable.withRLS("category_changes", {
	id: uuid().defaultRandom().primaryKey(),
	categoryId: uuid("category_id").notNull(),
	field: text().notNull(),
	oldValue: text("old_value"),
	newValue: text("new_value"),
	changedAt: timestamp("changed_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.categoryId],
		foreignColumns: [categories.id],
		name: "category_changes_category_id_fkey"
	}).onDelete("cascade"),
	index("category_changes_category_id_idx").using("btree", table.categoryId.asc().nullsLast()),

	pgPolicy("category_changes_owner", { using: sql`(EXISTS ( SELECT 1
   FROM categories
  WHERE ((categories.id = category_changes.category_id) AND (categories.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))))`, withCheck: sql`(EXISTS ( SELECT 1
   FROM categories
  WHERE ((categories.id = category_changes.category_id) AND (categories.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))))` }),
]);

export const defaultCategories = pgTable("default_categories", {
	name: text().primaryKey(),
	sortOrder: smallint("sort_order").notNull(),
}, (table) => [
	unique("default_categories_sort_order_key").on(table.sortOrder),check("default_categories_name_check", sql`(btrim(name) <> ''::text)`),]);

export const expenseVersions = pgTable.withRLS("expense_versions", {
	id: uuid().defaultRandom().primaryKey(),
	expenseId: uuid("expense_id").notNull(),
	expenseType: text("expense_type").notNull(),
	version: integer().notNull(),
	name: text().notNull(),
	amountMinor: bigint("amount_minor", { mode: 'number' }).notNull(),
	intervalCount: smallint("interval_count"),
	intervalUnit: text("interval_unit"),
	anchorDate: date("anchor_date").notNull(),
	endDate: date("end_date"),
	bankAccountId: uuid("bank_account_id").notNull(),
	categoryId: uuid("category_id").notNull(),
	effectiveFrom: date("effective_from").notNull(),
	effectiveTo: date("effective_to"),
	createdBy: uuid("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.bankAccountId],
		foreignColumns: [bankAccounts.id],
		name: "expense_versions_bank_account_id_fkey"
	}),
	foreignKey({
		columns: [table.categoryId],
		foreignColumns: [categories.id],
		name: "expense_versions_category_id_fkey"
	}),
	foreignKey({
		columns: [table.createdBy],
		foreignColumns: [users.id],
		name: "expense_versions_created_by_fkey"
	}),
	foreignKey({
		columns: [table.expenseId, table.expenseType],
		foreignColumns: [expenses.id, expenses.type],
		name: "expense_versions_expense_id_expense_type_fkey"
	}).onDelete("cascade"),
	index("expense_versions_bank_account_id_idx").using("btree", table.bankAccountId.asc().nullsLast()),
	index("expense_versions_category_id_idx").using("btree", table.categoryId.asc().nullsLast()),
	index("expense_versions_no_overlap").using("gist", table.expenseId.asc().nullsLast(), sql`daterange(effective_from, effective_to, '[]'::text)`),
	unique("expense_versions_expense_id_version_key").on(table.expenseId, table.version),
	pgPolicy("expense_versions_owner", { using: sql`(EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_versions.expense_id) AND (expenses.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))))`, withCheck: sql`((created_by = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid) AND (EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_versions.expense_id) AND (expenses.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM bank_accounts
  WHERE ((bank_accounts.id = expense_versions.bank_account_id) AND (bank_accounts.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)))) AND (EXISTS ( SELECT 1
   FROM categories
  WHERE ((categories.id = expense_versions.category_id) AND (categories.user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)))))` }),
check("expense_versions_amount_minor_check", sql`(amount_minor > 0)`),check("expense_versions_effective_range", sql`(effective_to >= effective_from)`),check("expense_versions_end_after_anchor", sql`(end_date >= anchor_date)`),check("expense_versions_frequency_matches_type", sql`(((expense_type = 'recurring'::text) AND (interval_count IS NOT NULL) AND (interval_unit IS NOT NULL)) OR ((expense_type = 'ad_hoc'::text) AND (interval_count IS NULL) AND (interval_unit IS NULL) AND (end_date IS NULL)))`),check("expense_versions_interval_count_check", sql`(interval_count > 0)`),check("expense_versions_interval_unit_check", sql`(interval_unit = ANY (ARRAY['week'::text, 'month'::text, 'year'::text]))`),check("expense_versions_name_check", sql`((btrim(name) <> ''::text) AND (length(name) <= 100))`),check("expense_versions_version_check", sql`(version > 0)`),]);

export const expenses = pgTable.withRLS("expenses", {
	id: uuid().defaultRandom().primaryKey(),
	userId: uuid("user_id").notNull(),
	type: text().notNull(),
	archivedAt: timestamp("archived_at", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.userId],
		foreignColumns: [users.id],
		name: "expenses_user_id_fkey"
	}).onDelete("cascade"),
	index("expenses_user_id_idx").using("btree", table.userId.asc().nullsLast()),
	unique("expenses_id_type_key").on(table.id, table.type),
	pgPolicy("expenses_owner", { using: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)`, withCheck: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)` }),
check("expenses_type_check", sql`(type = ANY (ARRAY['recurring'::text, 'ad_hoc'::text]))`),]);

export const idempotencyKeys = pgTable.withRLS("idempotency_keys", {
	userId: uuid("user_id").notNull(),
	key: text().notNull(),
	requestHash: text("request_hash").notNull(),
	statusCode: smallint("status_code"),
	location: text(),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	primaryKey({ columns: [table.userId, table.key], name: "idempotency_keys_pkey"}),
	foreignKey({
		columns: [table.userId],
		foreignColumns: [users.id],
		name: "idempotency_keys_user_id_fkey"
	}).onDelete("cascade"),

	pgPolicy("idempotency_keys_owner", { using: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)`, withCheck: sql`(user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid)` }),
check("idempotency_keys_key_check", sql`((length(key) >= 1) AND (length(key) <= 255))`),]);

export const sessions = pgTable("sessions", {
	id: uuid().defaultRandom().primaryKey(),
	tokenHash: bytea("token_hash").notNull(),
	userId: uuid("user_id").notNull(),
	authSessionId: text("auth_session_id"),
	idToken: text("id_token").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).default(sql`now()`).notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
	foreignKey({
		columns: [table.userId],
		foreignColumns: [users.id],
		name: "sessions_user_id_fkey"
	}).onDelete("cascade"),
	index("sessions_auth_session_id_idx").using("btree", table.authSessionId.asc().nullsLast()),
	index("sessions_user_id_idx").using("btree", table.userId.asc().nullsLast()),
	unique("sessions_token_hash_key").on(table.tokenHash),]);

export const users = pgTable("users", {
	id: uuid().defaultRandom().primaryKey(),
	authIssuer: text("auth_issuer").notNull(),
	authSubject: text("auth_subject").notNull(),
	email: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true }).default(sql`now()`).notNull(),
}, (table) => [
	unique("users_auth_issuer_auth_subject_key").on(table.authIssuer, table.authSubject),]);
