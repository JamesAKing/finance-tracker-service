--liquibase formatted sql

--changeset james:create-default-categories
CREATE TABLE default_categories (
    name text PRIMARY KEY CHECK (btrim(name) <> ''),
    sort_order smallint NOT NULL UNIQUE
);

INSERT INTO default_categories (name, sort_order) VALUES
    ('Housing', 1),
    ('Utilities', 2),
    ('Groceries', 3),
    ('Transport', 4),
    ('Insurance', 5),
    ('Subscriptions', 6),
    ('Health', 7),
    ('Entertainment', 8),
    ('Other', 9);

GRANT SELECT ON default_categories TO finance_tracker_app;
--rollback DROP TABLE default_categories;

--changeset james:create-categories
CREATE TABLE categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX categories_user_id_idx ON categories (user_id);

CREATE TABLE category_changes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    field text NOT NULL,
    old_value text NULL,
    new_value text NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX category_changes_category_id_idx ON category_changes (category_id);

GRANT SELECT, INSERT, UPDATE ON categories TO finance_tracker_app;
GRANT SELECT, INSERT ON category_changes TO finance_tracker_app;

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE category_changes ENABLE ROW LEVEL SECURITY;

CREATE POLICY categories_owner ON categories
    USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY category_changes_owner ON category_changes
    USING (EXISTS (
        SELECT 1 FROM categories
        WHERE categories.id = category_changes.category_id
          AND categories.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM categories
        WHERE categories.id = category_changes.category_id
          AND categories.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    ));
--rollback DROP TABLE category_changes;
--rollback DROP TABLE categories;

--changeset james:copy-default-categories-to-existing-users
WITH copied AS (
    INSERT INTO categories (user_id, name, created_at, updated_at)
    SELECT users.id, default_categories.name,
           now() + default_categories.sort_order * interval '1 microsecond',
           now() + default_categories.sort_order * interval '1 microsecond'
    FROM users CROSS JOIN default_categories
    WHERE NOT EXISTS (SELECT 1 FROM categories WHERE categories.user_id = users.id)
    RETURNING id, name, created_at
)
INSERT INTO category_changes (category_id, field, new_value, changed_at)
SELECT id, 'created', name, created_at FROM copied;
--rollback SELECT 1;
