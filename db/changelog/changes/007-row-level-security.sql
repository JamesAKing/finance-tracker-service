--liquibase formatted sql

--changeset james:create-app-role splitStatements:false
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'finance_tracker_app') THEN
        CREATE ROLE finance_tracker_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    END IF;
END
$$;
--rollback DROP ROLE IF EXISTS finance_tracker_app;

--changeset james:set-app-role-password runAlways:true runOnChange:true splitStatements:false
DO $$
DECLARE
    app_password text := $pw$${APP_DB_PASSWORD}$pw$;
BEGIN
    IF app_password = '' OR app_password LIKE '$' || '{%' THEN
        RAISE EXCEPTION 'Set APP_DB_PASSWORD for the finance_tracker_app role';
    END IF;
    EXECUTE format('ALTER ROLE finance_tracker_app WITH LOGIN PASSWORD %L', app_password);
END
$$;
--rollback SELECT 1;

--changeset james:grant-app-role
GRANT USAGE ON SCHEMA public TO finance_tracker_app;
GRANT SELECT, INSERT, UPDATE ON users TO finance_tracker_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO finance_tracker_app;
GRANT SELECT, INSERT, UPDATE ON bank_accounts TO finance_tracker_app;
GRANT SELECT, INSERT ON bank_account_changes TO finance_tracker_app;
--rollback REVOKE ALL ON users, sessions, bank_accounts, bank_account_changes FROM finance_tracker_app;
--rollback REVOKE USAGE ON SCHEMA public FROM finance_tracker_app;

--changeset james:enable-row-level-security
ALTER TABLE bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_account_changes ENABLE ROW LEVEL SECURITY;

CREATE POLICY bank_accounts_owner ON bank_accounts
    USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY bank_account_changes_owner ON bank_account_changes
    USING (EXISTS (
        SELECT 1 FROM bank_accounts
        WHERE bank_accounts.id = bank_account_changes.bank_account_id
          AND bank_accounts.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM bank_accounts
        WHERE bank_accounts.id = bank_account_changes.bank_account_id
          AND bank_accounts.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    ));
--rollback DROP POLICY IF EXISTS bank_account_changes_owner ON bank_account_changes;
--rollback DROP POLICY IF EXISTS bank_accounts_owner ON bank_accounts;
--rollback ALTER TABLE bank_account_changes DISABLE ROW LEVEL SECURITY;
--rollback ALTER TABLE bank_accounts DISABLE ROW LEVEL SECURITY;
