--liquibase formatted sql

--changeset james:enable-btree-gist
CREATE EXTENSION IF NOT EXISTS btree_gist;
--rollback DROP EXTENSION IF EXISTS btree_gist;

--changeset james:create-expenses
CREATE TABLE expenses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type text NOT NULL CHECK (type IN ('recurring', 'ad_hoc')),
    archived_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, type)
);

CREATE INDEX expenses_user_id_idx ON expenses (user_id);

CREATE TABLE expense_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    expense_id uuid NOT NULL,
    expense_type text NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 100),
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    interval_count smallint NULL CHECK (interval_count > 0),
    interval_unit text NULL CHECK (interval_unit IN ('week', 'month', 'year')),
    anchor_date date NOT NULL,
    end_date date NULL,
    bank_account_id uuid NOT NULL REFERENCES bank_accounts(id) DEFERRABLE INITIALLY DEFERRED,
    category_id uuid NOT NULL REFERENCES categories(id) DEFERRABLE INITIALLY DEFERRED,
    effective_from date NOT NULL,
    effective_to date NULL,
    created_by uuid NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (expense_id, expense_type) REFERENCES expenses(id, type) ON DELETE CASCADE,
    UNIQUE (expense_id, version),
    CONSTRAINT expense_versions_frequency_matches_type CHECK (
        (expense_type = 'recurring' AND interval_count IS NOT NULL AND interval_unit IS NOT NULL)
        OR (expense_type = 'ad_hoc' AND interval_count IS NULL AND interval_unit IS NULL AND end_date IS NULL)
    ),
    CONSTRAINT expense_versions_end_after_anchor CHECK (end_date >= anchor_date),
    CONSTRAINT expense_versions_effective_range CHECK (effective_to >= effective_from),
    CONSTRAINT expense_versions_no_overlap EXCLUDE USING gist (
        expense_id WITH =,
        daterange(effective_from, effective_to, '[]') WITH &&
    )
);

CREATE INDEX expense_versions_bank_account_id_idx ON expense_versions (bank_account_id);
CREATE INDEX expense_versions_category_id_idx ON expense_versions (category_id);

GRANT SELECT, INSERT, UPDATE ON expenses TO finance_tracker_app;
GRANT SELECT, INSERT, UPDATE ON expense_versions TO finance_tracker_app;

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY expenses_owner ON expenses
    USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY expense_versions_owner ON expense_versions
    USING (EXISTS (
        SELECT 1 FROM expenses
        WHERE expenses.id = expense_versions.expense_id
          AND expenses.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    ))
    WITH CHECK (
        created_by = NULLIF(current_setting('app.user_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM expenses
            WHERE expenses.id = expense_versions.expense_id
              AND expenses.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        )
        AND EXISTS (
            SELECT 1 FROM bank_accounts
            WHERE bank_accounts.id = expense_versions.bank_account_id
              AND bank_accounts.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        )
        AND EXISTS (
            SELECT 1 FROM categories
            WHERE categories.id = expense_versions.category_id
              AND categories.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        )
    );
--rollback DROP TABLE expense_versions;
--rollback DROP TABLE expenses;
