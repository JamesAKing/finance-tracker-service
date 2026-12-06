# Finance Tracker Service

Express 5 + TypeScript API, backed by Postgres. Schema changes are managed with Liquibase.

## Prerequisites

- Node 26+
- Docker (with Docker Compose)

## Getting started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your local env file and fill in the values:

   ```bash
   cp .env.example .env
   ```

   The `POSTGRES_*` values are used to create the database the first time it starts, so
   `DATABASE_OWNER_URL` must use the same user, password and database name. `DATABASE_URL`
   uses the `finance_tracker_app` role with `APP_DB_PASSWORD` (see
   [Row level security](#row-level-security)).

   `OIDC_CLIENT_SECRET` and `WEB_ORIGIN` must match `API_CLIENT_SECRET` and `WEB_ORIGIN`
   in the identity repo's `.env`.

   All config is read and validated once at startup in `src/config.ts`. If anything is
   missing or invalid, the service exits and lists every problem. Nothing else reads
   `process.env`.

   Any variable can also be read from a file: set `<NAME>_FILE` to the file's path, for
   example `OIDC_CLIENT_SECRET_FILE=/run/secrets/oidc_client_secret`. This is how Docker
   secrets reach the service in production. Set the variable or the `_FILE` variable, not
   both.

3. Start Postgres:

   ```bash
   npm run db:up
   ```

4. Apply database migrations:

   ```bash
   npm run db:migrate
   ```

   The first run builds a small Liquibase image (Liquibase 5.x ships without database
   drivers), so it takes a little longer.

5. Start the service:

   ```bash
   npm run dev
   ```

## Run in Docker

The service can also run as a container next to its database. It is behind the `app`
profile, so `npm run db:up` still starts only Postgres.

1. Start identity first. Its compose file creates the shared `finance-tracker` network,
   which the service and client join to reach Keycloak and each other.
2. Complete steps 2 and 4 of Getting started (`.env` and migrations).
3. Build and start:

   ```bash
   docker compose --profile app up -d --build
   ```

4. Check `docker logs finance-tracker-service` shows "OIDC issuer discovered".

Stop `npm run dev` first: both use port 3000.

Inside the container, three values differ from `.env` (set in `docker-compose.yml`):

- `DATABASE_URL` points at `finance-tracker-service-db:5432`, the database's name and
  port on the Docker network, not `localhost:5434`. It still uses the `finance_tracker_app`
  role.
- `OIDC_INTERNAL_URL` is `http://keycloak:8080`. The issuer stays
  `http://localhost:8080/...` because that is what the browser uses and what ID tokens
  contain, but inside a container `localhost` is the container itself. The service sends
  its own requests to Keycloak (discovery, code exchange, keys) to the internal URL
  instead. Keycloak's `KC_HOSTNAME` keeps the issuer the same whichever address is used.
- `TRUST_PROXY_HOPS` is `1`, because the client's nginx forwards `/api` to the service.
  This matches production, where Caddy forwards to the service. Express then reads the
  client IP from the last entry in `X-Forwarded-For`, which the proxy wrote, so a client
  can't fake it. This is only safe when clients can reach the service through the proxy
  alone. In production, don't publish the service's port.

## Container images

CI builds two images, scans them, and on every merge to `master` pushes them to GitHub's
container registry (GHCR) for amd64 and arm64:

| Image                                                   | What it is                                               |
| ------------------------------------------------------- | -------------------------------------------------------- |
| `ghcr.io/jamesaking/finance-tracker-service`            | The service (`Dockerfile`)                               |
| `ghcr.io/jamesaking/finance-tracker-service-migrations` | Liquibase with the changelog (`db/Dockerfile.liquibase`) |

Each image is tagged with the full commit SHA, so you can always tell which commit is
running. There is no `latest` tag.

### Service image

- Runs as the `node` user (ID 1000), not root.
- Has no `npm`. It is only needed to build, and it adds known vulnerabilities.
- Health check: `GET /api/health/ready` every 10 seconds. The container is unhealthy when
  the database can't be reached.
- On `SIGTERM` (for example `docker stop`), it stops taking new requests, finishes open ones,
  closes the database pool and exits within 8 seconds.

### Migrations image

The changelog is inside the image, so a deploy can run migrations with only the
connection settings:

```bash
docker run --rm \
  -e LIQUIBASE_COMMAND_URL=jdbc:postgresql://<host>:5432/<db> \
  -e LIQUIBASE_COMMAND_USERNAME=<user> \
  -e LIQUIBASE_COMMAND_PASSWORD=<password> \
  ghcr.io/jamesaking/finance-tracker-service-migrations:<sha>
```

It upgrades its OS packages at build time, and removes `lpm` (the Liquibase package tool)
after installing the Postgres driver, to keep known vulnerabilities out.

### CI checks

`.github/workflows/ci.yml` runs on every PR and on `master`:

- `check`: lint, API lint, format, type check, build, unit and integration tests.
- `dockerfiles`: lints both Dockerfiles with hadolint.
- `audit`: `npm audit` on production dependencies. Fails on high or critical issues.

`.github/workflows/images.yml` builds both images on every PR and scans them with Trivy.
It fails on high or critical vulnerabilities that have a fix. On `master` it also pushes
them.

All GitHub Actions are pinned to a commit SHA, so a changed tag can't change what runs.
Dependabot (`.github/dependabot.yml`) opens weekly PRs to update npm packages, base images
and actions.

## Sessions and logout

Login uses Keycloak (OIDC code flow with PKCE). After the callback, the service keeps its own
session: a row in `sessions` and the `__Host-session` cookie. Every protected request checks
that row. The row also stores Keycloak's session ID (`sid`) as `auth_session_id`.

A session ends in three ways:

- **The user logs out in the app.** `POST /api/auth/logout` deletes the row, then sends the
  browser to Keycloak to end its session too.
- **Keycloak ends its session** (an admin signs the user out, the user is disabled, or the SSO
  session times out). Keycloak POSTs a signed logout token to `/api/auth/backchannel-logout`
  (OIDC Back-Channel Logout). The service checks the token, then deletes every row with that
  `sid`. The next request from that browser gets a 401.
- **It times out**: 30 minutes idle or 10 hours in total (see `.env.example`).

`/api/auth/backchannel-logout` is called by Keycloak, not by a browser. So it has no cookie and
no CSRF token, and it runs before `requireCsrf`. The token's signature is what proves the call
came from Keycloak. `src/features/auth/logout-token.ts` checks:

- the signature, against Keycloak's public keys (JWKS);
- the issuer and audience (this client);
- that it was issued in the last 5 minutes;
- that it has the back-channel logout event;
- that it has a `sid`;
- that it has no `nonce`, which would make it an ID token.

A bad token gets a 400, and no session ends. A repeat is safe: it just ends nothing. Keycloak
does not retry, so if the service is down, the session lasts until its own timeout. The
identity repo sets the URL Keycloak calls (`BACKCHANNEL_LOGOUT_URL`).

## API contract

`openapi.yaml` is the hand-written source of truth for the API. Every request and response
is validated against it at runtime (`src/api-contract.ts`), and CI lints it with Redocly.

### Types for the service

`src/api/openapi.ts` holds TypeScript types generated from `openapi.yaml` by
[openapi-typescript](https://openapi-ts.dev). Regenerate them after changing the spec:

```bash
npm run generate:types
```

Commit the result. CI regenerates the file and fails if it differs from the committed one.

Use the helpers in `src/api/handlers.ts` to type a route from its `operationId`:

```ts
router.get("/csrf", (req: ApiRequest<"getCsrfToken">, res: ApiResponse<"getCsrfToken">) => {
```

The path parameters, query, request body and response body then come from the spec, so `tsc`
fails when a route does not match it. The runtime check still runs as well.

The generator lives in its own package, `tools/openapi-types`, with its own TypeScript 5.
openapi-typescript needs the TypeScript 5 compiler API, which TypeScript 7 does not have. The
service itself still uses TypeScript 7.

The validator removes body fields that a schema with `additionalProperties: false` doesn't
list (`removeAdditional: true`). Every body schema sets it. Don't use `removeAdditional:
"all"`: it also removes every header that an operation doesn't declare, such as
`X-CSRF-Token`.

### Idempotency keys

Every create (a `POST` that returns `201`) needs an `Idempotency-Key` header. The client
makes a new random key for each thing the user creates, and sends the same key on every retry
of it. A retry after a lost response or a double click then creates nothing new.

`createIdempotent` in `src/features/idempotency/idempotent.ts` runs before the route:

| Key                                      | Response                                                                                                                               |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| New                                      | The route runs. A `2xx` response's status and `Location` are stored. Any other response frees the key, so the client can retry with it |
| Used for the same request, finished      | The stored status and `Location`. The route doesn't run                                                                                |
| Used for the same request, still running | `409`. Retry later with the same key                                                                                                   |
| Used for a different body or path        | `422`. Use a new key                                                                                                                   |

- Keys are stored per user in `idempotency_keys`, with row level security. Two users can use
  the same key.
- A key lasts 24 hours. Each claim deletes the user's expired keys first.
- The result is stored before the response is sent. A retry can never arrive before it.
- Only the status and `Location` are stored, not a body. Creates return no body, so this is
  enough. Don't use it on a route that returns a body.
- If the service stops while a create runs, its key stays "running" until it expires. A
  retry with that key gets `409`. The client makes a new key the next time the user adds
  something.

To make a new create idempotent, add the `IdempotencyKey` parameter and the `409` and `422`
responses to its operation in `openapi.yaml`, then put `idempotent` before the route handler.

### Web client

To regenerate the web client's API code after changing the spec:

```bash
npm run generate:client -- ../finance-tracker-web/src/api/generated
```

The output directory is required, because the service can't know where the web repo is
cloned. The example assumes both repos are cloned side by side.

The generator ([OpenAPI Generator](https://openapi-generator.tech), `typescript-fetch`) is a
Java program, so `scripts/generate-client.ts` runs its official Docker image instead of
needing Java installed. You only need Docker running. The image version is pinned in that
script. Never edit the generated files: change the spec and regenerate.

## Due dates

`src/features/expenses/due-dates.ts` works out when expenses are due. It uses
`Temporal.PlainDate`, which is built into Node 26. It has no database code, so it is easy to
test.

- `dueDatesIn(version, from, to)`: the due dates of one version between two dates, both
  included.
- `monthTotal(expense, month)`: the payments in a month and their total, in pence.
- `nextDueDates(expense, from, count)`: the next payments on or after a date.

The rules:

- **Counted from the anchor:** due date n is `anchor + n × interval`, never the previous due
  date plus one interval. A day that a month doesn't have becomes its last day: 31 Jan, 28 Feb,
  31 Mar. A yearly 29 Feb is 28 Feb in normal years.
- **Both ways:** n can be negative, so dates before the anchor count too. "Next due 1 Jan",
  counted from 1 Dec, gives a payment on 1 Dec.
- **Only inside the version's dates:** from `effective_from` to `effective_to` and the end
  date, all included.
- **Each payment uses the version in effect on its due date.** A price rise on the 15th doesn't
  change a payment due on the 1st.
- **Archived expenses count as 0** in every month.
- **Ad hoc:** due once, on its anchor date.

`due-dates.test.ts` covers each rule.

## Expenses API

| Endpoint                              | What it gives                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `POST /expenses`                      | Creates an expense and its version 1                                                                         |
| `GET /expenses/monthly?month=YYYY-MM` | Monthly costs: expenses with a payment due that month, with the month total and the due dates                |
| `GET /expenses?status=…`              | All costs: every expense with its current values, status and next due date. Status is `active` or `archived` |
| `GET /expenses/{id}`                  | One expense with all its versions and the next 3 due dates                                                   |
| `POST /expenses/{id}/update`          | Saves the whole form from a date                                                                             |
| `POST /expenses/{id}/archive`         | Archives an expense. Final: there is no restore                                                              |

Rules for creating:

- The browser only sends what the user chose. The service fills in the rest.
- `nextDueDate` becomes the anchor date. Without `startDate`, the expense starts on the
  anchor date. A start date after the anchor date is refused.
- `endDate` is optional and only for recurring expenses. It can't be before the start date.
- Recurring expenses need a `frequency`. One-offs (`ad_hoc`) can't have one.
- The bank account and category must be active. An archived or unknown one gets a 400 with a
  clear message.

Rules for updating:

- There is one action, update. The browser sends the whole form plus one `from` date.
- Name and category are saved on the expense and apply to every month.
- Amount, frequency, next due date, bank account and end date become a new version from `from`. The version before ends the day before. If a later version exists, the new one ends the day before it. Later versions never change.
- If a version already starts on `from`, the update replaces it. That is how a mistake is corrected: update from the version's start date.
- Stop is an update with today as the end date. A later end date on a new version extends a subscription.
- An archived expense can't be updated (409) or restored. Archiving is final. A bank account or category the expense already uses can stay when archived. A different archived one gets a 400.

**Today's date.** The service works it out, never the browser. `src/time/today.ts` has one
`Clock` with `today(userId)`, in UTC for now. A time zone per user would only change this
function. `createApp` takes the clock, so tests use `fixedClock("2026-12-06")`.

**Spread costs** (`spread.ts`). Monthly costs shows what to put aside each month, so a big
cost doesn't land in one month. A cost that comes less often than monthly (every 2 months or
more, every 5 weeks or more, or yearly) shows its monthly share in every month it applies:
the cost per year ÷ 12, rounded up to the penny. Its date that month is the anchor's day. Yearly
£480 anchored on 1 March shows £40.00 due on the 1st of every month. Monthly, weekly and one-off
costs stay as real payments. The row has `spread: true`.

**Month summary.** `GET /expenses/monthly` also returns `summary`, the figures for the
summary cards (`month-summary.ts`). Archived expenses are left out.

| Field                | Past month                                                            | Current month                              | Future month                 |
| -------------------- | --------------------------------------------------------------------- | ------------------------------------------ | ---------------------------- |
| `totalMinor`         | What to put aside: the rows' totals, with spread costs at their share | Same                                       | Same                         |
| `previousTotalMinor` | The month before's total                                              | Same                                       | Same                         |
| `stillToPayMinor`    | 0                                                                     | Amounts due today and later                | The total                    |
| `nextDue`            | null                                                                  | The next date with amounts due, from today | The first date with payments |

`nextDue` lists every expense due on that date. It is null when the month has none left.
Every card counts a spread cost at its share, on its date that month, as the rows do. The
real yearly payment is not shown yet.

**Current version** (all costs and detail): the latest version that started on or before today,
or the first version if none has started yet. **Monthly costs** show the latest version that
applies in that month.

**Status:** `active` with no end date, `ending` until the end date has passed, then `ended`.
A one-off is `active` until its date, then `ended`.

## Scripts

| Script                             | What it does                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| `npm run dev`                      | Run the service with file watching, loading `.env`                                 |
| `npm test`                         | Run the tests (no database needed)                                                 |
| `npm run lint:api`                 | Lint `openapi.yaml` with Redocly                                                   |
| `npm run generate:types`           | Generate the service's API types from `openapi.yaml` into `src/api/openapi.ts`     |
| `npm run generate:client -- <dir>` | Generate a TypeScript fetch client from `openapi.yaml` into `<dir>` (needs Docker) |
| `npm run lint`                     | Lint with oxlint                                                                   |
| `npm run fmt`                      | Format with oxfmt                                                                  |
| `npm run build`                    | Compile TypeScript to `dist/`                                                      |
| `npm run db:up`                    | Start Postgres in the background                                                   |
| `npm run db:down`                  | Stop and remove the containers (data is kept in the volume)                        |
| `npm run db:migrate`               | Apply Liquibase changesets, then regenerate the Drizzle schema                     |
| `npm run seed`                     | Add local test data through the API (see [Seed data](#seed-data))                  |

## Database

- Postgres 19 runs in Docker on host port **5434** (inside the container it is 5432).
  5432 is avoided because a local Postgres install often uses it.
- Connect with a GUI such as DBeaver using host `localhost`, port `5434`, and the
  database, user and password from your `.env`.
- Data lives in the named Docker volume `finance_tracker_service_postgres_data`, so it survives
  `npm run db:down`.

### Migrations

Liquibase changelogs live in `db/changelog/`. `db.changelog-master.xml` is the entry
point. Liquibase records what it has applied in the `databasechangelog` table, so
running `npm run db:migrate` again is safe.

If you change `db/Dockerfile.liquibase`, rebuild the image:

```bash
docker compose build liquibase
```

### Drizzle schema

Liquibase is the single source of truth for the database structure. The Drizzle
schema is **generated** from the live database, never edited by hand:

1. `npm run db:migrate` applies the Liquibase changesets.
2. `drizzle-kit pull` (configured in `drizzle.config.ts`) regenerates
   `src/db/schema.ts` and `src/db/relations.ts`. Liquibase's own
   `databasechangelog*` tables are filtered out.
3. `scripts/fix-generated-schema.ts` patches output drizzle-kit gets wrong: it adds the
   `.ts` extension to imports (`nodenext` requires it) and turns `bytea` columns into
   typed `bytea()` columns (drizzle-kit emits an untyped `customType`). Each fix is a
   workaround to delete once drizzle-kit handles the case itself.

Commit the regenerated `schema.ts` and `relations.ts` so builds and type checks don't
need a running database. Any hand edits to them are overwritten on the next
`db:migrate`, and they are excluded from linting and formatting.

`drizzle-kit pull` also writes a timestamped migration folder under `src/db/`. It is
git-ignored, because Liquibase owns migrations.

`drizzle.config.ts` loads `.env` when it exists, and otherwise uses `DATABASE_OWNER_URL`
from the environment, so the same command works locally and in CI.

### Row level security

Two Postgres roles, so the database itself keeps each user to their own rows:

| Role                                          | Used by                                               | Row level security          |
| --------------------------------------------- | ----------------------------------------------------- | --------------------------- |
| Owner (`POSTGRES_USER`, `DATABASE_OWNER_URL`) | Liquibase, `drizzle-kit pull`, integration test setup | Skipped: it owns the tables |
| `finance_tracker_app` (`DATABASE_URL`)        | The service                                           | Applies                     |

- Changeset 007 creates `finance_tracker_app` and grants it only what the service needs.
  It has no `DELETE` on `users`, `bank_accounts` or `bank_account_changes`. Liquibase sets
  the role's password from `APP_DB_PASSWORD` on every run, and fails if it is not set. The
  migration user needs `CREATEROLE` to create the role.
- `bank_accounts` and `bank_account_changes` have row level security on. Their policies
  allow a row only when it belongs to the user in the `app.user_id` setting:
  `user_id = NULLIF(current_setting('app.user_id', true), '')::uuid`. A change belongs to
  the user who owns its bank account.
- `withUser(db, userId, work)` in `src/db/with-user.ts` opens a transaction, sets
  `app.user_id` for that transaction only, then runs `work(tx)`. Every bank account query goes
  through it. Outside `withUser`, the setting is empty, so the policies match no rows.
- The repositories still filter by `user_id` too. The app check and the database check are
  two separate layers.
- At startup, the service checks its role. It refuses to start as a superuser, a role with
  `BYPASSRLS`, or the table owner, because all of those skip row level security silently.

Two details that matter:

- **Transaction-local setting.** `set_config(..., true)` ends with the transaction. On a
  pooled connection, a session-wide setting would carry one user's ID into the next request.
- **`NULLIF(..., '')`.** Once a connection has used `app.user_id`, Postgres returns `''`, not
  `NULL`, after the transaction ends. Without `NULLIF`, `''::uuid` would raise an error,
  instead of matching no rows.

`src/db/row-level-security.integration.ts` proves it, as the app role:

- A query with no owner filter, inside `withUser`, only sees that user's rows. Outside
  `withUser`, it sees none.
- Writes to another user's rows are refused.
- The setting does not carry over on a reused connection.

**New tables:** in the same changeset, grant `finance_tracker_app` only the access it needs.
If the table holds a user's data, also enable row level security, add a policy like the ones
above, and query it through `withUser`.

### Default categories

`default_categories` holds the system default categories, in `sort_order`. The list is in
changeset 009. When a user signs in for the first time, `createUserRepository().upsert`
creates the user and copies the defaults to them, in the same transaction. A user never exists
without their categories. After that, a default category is the same as one the user made.

Changing `default_categories` only affects new users. Changeset 009 also gave the defaults to
users who already existed.

### Expense tables

Changeset 010 adds `expenses` and `expense_versions`. Changeset 011 moves name and category from the versions to the expense. An expense holds what applies to every month: owner, type (`recurring` or `ad_hoc`), name, category and archived date. A version holds the values that change from a date (amount, frequency, anchor date, bank account, end date) and the dates it applies to (`effective_from` to `effective_to`, both included; `effective_to` null means open-ended).

The database refuses bad data, so a bug in the app can't save it:

| Rule                                                                                                                           | How                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Versions of one expense never overlap                                                                                          | Exclusion constraint on `daterange(effective_from, effective_to, '[]')`. Needs the `btree_gist` extension |
| A version's type matches its expense                                                                                           | `expense_type` is copied onto the version, with a foreign key to `expenses (id, type)`                    |
| Recurring has a frequency. Ad hoc has no frequency and no end date                                                             | Check constraint                                                                                          |
| Amount above 0, interval above 0, unit is week, month or year                                                                  | Check constraints                                                                                         |
| End date not before `effective_from`. `effective_to` not before `effective_from`                                               | Check constraints                                                                                         |
| An expense only uses the user's own category. A version only uses the user's own expense and bank account, and is made by them | Row level security `WITH CHECK` policies                                                                  |

- **Money:** `amount_minor` is whole pence, as `bigint`. Drizzle reads it as a JS `number`,
  which is exact up to about £90 trillion.
- **Dates:** `date` columns come back as `YYYY-MM-DD` strings. Turn them into
  `Temporal.PlainDate` at the edge.
- **Deferred foreign keys:** the links from a version to its bank account, category and
  `created_by` user are checked at commit. When a user is deleted, Postgres would otherwise
  check those links before the cascade from `expenses` has removed the versions, and refuse.
  Deleting a bank account or category that a version still uses is still refused.
- **`btree_gist` in production:** the owner role needs permission to create extensions in the
  database. It is a trusted extension, so the database owner can create it without being a
  superuser.

`src/features/expenses/expense-tables.integration.ts` tests each rule as the app role.

### Reset the database

This deletes all local data and starts from scratch:

```bash
docker compose down -v
npm run db:up
npm run db:migrate
```

### Seed data

`npm run seed` adds local test data through the API, not with database inserts. That way
seed data goes through the same contract, ownership, CSRF and change log as real use. It also
shows which data has no API yet.

It needs Keycloak and the service running (`npm run dev`). It then:

1. Signs in as the local test user, the same way a browser does: `/api/auth/login`, then
   Keycloak's sign-in form, then the callback. It keeps the session cookie.
2. Gets a CSRF token from `/api/auth/csrf`.
3. Calls the API for each section in `scripts/seed/`.

It is safe to run again. It only creates or changes what is missing.

| Data          | API used                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| Bank accounts | `POST /bank-accounts`, `POST /bank-accounts/{id}/archive` (one archived)                                        |
| Categories    | `POST /categories`, `POST /categories/{id}/archive` (one archived). The defaults come from sign-in              |
| Expenses      | `POST /expenses`, `POST /expenses/{id}/update` (one price change), `POST /expenses/{id}/archive` (one archived) |

When a feature adds data, add a section to `scripts/seed/` and a row here. Use `api.create`
for creates: it sends a new `Idempotency-Key` and returns the new ID from `Location`.

Optional env vars: `SEED_API_URL` (default `http://localhost:$PORT`), `SEED_EMAIL` and
`SEED_PASSWORD` (default the test user in the identity repo: `test@example.com` /
`password`).

## Troubleshooting

- **"database does not exist" in your GUI, but the container is healthy:** another
  Postgres is probably answering on the port you are connecting to. Check the port
  matches the one in `docker-compose.yml`.
- **Changed `POSTGRES_USER`, `POSTGRES_PASSWORD` or `POSTGRES_DB` and nothing changed:**
  those are only read when the volume is first created. Reset the database (above).
