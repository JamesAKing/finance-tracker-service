--liquibase formatted sql

--changeset james:create-bank-accounts

CREATE TABLE bank_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz null,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bank_accounts_user_id_idx ON bank_accounts (user_id);

--rollback DROP TABLE bank_accounts;