import createApp from "./app.ts";
import { type Config, loadConfig } from "./config.ts";
import { createDb, verifyConnection, verifyRowLevelSecurityApplies } from "./db/db.ts";
import { createLogoutTokenVerifier } from "./features/auth/logout-token.ts";
import { createCodeExchange, discoverOidc, type OidcClient } from "./features/auth/oidc.ts";
import { createRequireAuth } from "./features/auth/require-auth.ts";
import { createSessionRepository } from "./features/auth/session-repository.ts";
import { createUserRepository } from "./features/auth/user-repository.ts";
import { createBankAccountRepository } from "./features/bank-accounts/bank-accounts-repository.ts";
import { createCategoryRepository } from "./features/categories/categories-repository.ts";
import { createExpenseRepository } from "./features/expenses/expenses-repository.ts";
import { createIdempotencyRepository } from "./features/idempotency/idempotency-repository.ts";

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const db = createDb(config.databaseUrl);

try {
  await verifyConnection(db, config.databaseUrl);
  await verifyRowLevelSecurityApplies(db);
} catch (error) {
  console.error(error);
  process.exit(1);
}

let oidc: OidcClient;
try {
  oidc = await discoverOidc(config.oidc);
} catch (error) {
  console.error(error);
  process.exit(1);
}
console.log(`OIDC issuer discovered at ${config.oidc.issuerUrl}`);

const sessions = createSessionRepository(db, {
  maxLifespanSeconds: config.session.maxLifespanSeconds,
  idleTimeoutSeconds: config.session.idleTimeoutSeconds,
});

const app = createApp({
  db,
  auth: {
    oidc,
    exchangeCode: createCodeExchange(oidc),
    users: createUserRepository(db),
    sessions,
    callbackUrl: new URL("/api/auth/callback", config.webOrigin).href,
    webOrigin: config.webOrigin,
    verifyLogoutToken: createLogoutTokenVerifier(oidc, config.oidc.internalUrl),
  },
  bankAccounts: createBankAccountRepository(db),
  categories: createCategoryRepository(db),
  expenses: createExpenseRepository(db),
  idempotencyKeys: createIdempotencyRepository(db),
  requireAuth: createRequireAuth(sessions),
  trustProxyHops: config.trustProxyHops,
});

const server = app.listen(config.port, () => {
  console.log(`Listening on ${config.port}`);
});

let shuttingDown = false;

function shutdown(signal: "SIGINT" | "SIGTERM") {
  if (shuttingDown) return;

  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  setTimeout(() => {
    console.error("Forced exit after timeout");
    process.exit(1);
  }, 8000).unref();

  async function closeResources() {
    try {
      await db.$client.end();
      process.exit(0);
    } catch (error) {
      console.error("Error closing pool", error);
      process.exit(1);
    }
  }

  server.close(() => void closeResources());
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
