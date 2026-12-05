--liquibase formatted sql

--changeset james:index-sessions-auth-session-id runInTransaction:false

CREATE INDEX CONCURRENTLY IF NOT EXISTS sessions_auth_session_id_idx ON sessions (auth_session_id);

--rollback DROP INDEX CONCURRENTLY IF EXISTS sessions_auth_session_id_idx;
