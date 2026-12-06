--liquibase formatted sql

--changeset james:move-expense-name-and-category
ALTER TABLE expenses
    ADD COLUMN name text NULL CHECK (btrim(name) <> '' AND length(name) <= 100),
    ADD COLUMN category_id uuid NULL;

UPDATE expenses
SET name = latest.name, category_id = latest.category_id
FROM (
    SELECT DISTINCT ON (expense_id) expense_id, name, category_id
    FROM expense_versions
    ORDER BY expense_id, version DESC
) AS latest
WHERE latest.expense_id = expenses.id;

ALTER TABLE expenses
    ALTER COLUMN name SET NOT NULL,
    ALTER COLUMN category_id SET NOT NULL,
    ADD CONSTRAINT expenses_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories(id)
        DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX expenses_category_id_idx ON expenses (category_id);

DROP POLICY expenses_owner ON expenses;
CREATE POLICY expenses_owner ON expenses
    USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    WITH CHECK (
        user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        AND EXISTS (
            SELECT 1 FROM categories
            WHERE categories.id = expenses.category_id
              AND categories.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
        )
    );

DROP POLICY expense_versions_owner ON expense_versions;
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
    );

ALTER TABLE expense_versions
    DROP COLUMN name,
    DROP COLUMN category_id,
    DROP CONSTRAINT expense_versions_end_after_anchor,
    ADD CONSTRAINT expense_versions_end_after_start CHECK (end_date >= effective_from);
--rollback ALTER TABLE expense_versions DROP CONSTRAINT expense_versions_end_after_start;
--rollback ALTER TABLE expense_versions ADD COLUMN name text NULL CHECK (btrim(name) <> '' AND length(name) <= 100);
--rollback ALTER TABLE expense_versions ADD COLUMN category_id uuid NULL REFERENCES categories(id) DEFERRABLE INITIALLY DEFERRED;
--rollback UPDATE expense_versions SET name = expenses.name, category_id = expenses.category_id FROM expenses WHERE expenses.id = expense_versions.expense_id;
--rollback ALTER TABLE expense_versions ALTER COLUMN name SET NOT NULL, ALTER COLUMN category_id SET NOT NULL;
--rollback CREATE INDEX expense_versions_category_id_idx ON expense_versions (category_id);
--rollback DROP POLICY expenses_owner ON expenses;
--rollback CREATE POLICY expenses_owner ON expenses USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
--rollback ALTER TABLE expenses DROP COLUMN name, DROP COLUMN category_id;
