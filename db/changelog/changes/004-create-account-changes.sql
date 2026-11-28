--liquibase formatted sql

--changeset james:create-account-changes

CREATE TABLE account_changes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bank_account_id uuid NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    field text NOT NULL,
    old_value text NULL,
    new_value text NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX account_changes_bank_account_id_idx ON account_changes(bank_account_id);


--rollback DROP TABLE account_changes;