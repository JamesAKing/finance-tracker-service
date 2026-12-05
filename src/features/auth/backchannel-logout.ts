import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { HttpError } from "../../api-contract.ts";
import { InvalidLogoutTokenError, type LogoutTokenVerifier } from "./logout-token.ts";
import type { RateLimit } from "./routes.ts";
import type { SessionRepository } from "./session-repository.ts";

export const BACKCHANNEL_LOGOUT_PATH = "/api/auth/backchannel-logout";

export const DEFAULT_BACKCHANNEL_LOGOUT_RATE_LIMIT: RateLimit = {
  windowMs: 60 * 1000,
  limit: 120,
};

export type BackchannelLogoutOptions = {
  verifyLogoutToken: LogoutTokenVerifier;
  sessions: Pick<SessionRepository, "endByAuthSessionId">;
  backchannelLogoutRateLimit?: RateLimit;
};

export function createBackchannelLogoutRateLimiter({
  backchannelLogoutRateLimit: { windowMs, limit } = DEFAULT_BACKCHANNEL_LOGOUT_RATE_LIMIT,
}: Pick<BackchannelLogoutOptions, "backchannelLogoutRateLimit">) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next(new HttpError(429, "Too many back-channel logout requests. Try again later."));
    },
  });
}

function readLogoutToken(body: unknown) {
  const token: unknown = (body as { logout_token?: unknown } | undefined)?.logout_token;
  return typeof token === "string" ? token : "";
}

export function createBackchannelLogoutHandler({
  verifyLogoutToken,
  sessions,
}: BackchannelLogoutOptions): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");

    let authSessionId: string;
    try {
      ({ authSessionId } = await verifyLogoutToken(readLogoutToken(req.body)));
    } catch (error) {
      if (!(error instanceof InvalidLogoutTokenError)) throw error;
      console.warn("Back-channel logout rejected:", error.message);
      throw new HttpError(400, "Invalid logout token");
    }

    const ended = await sessions.endByAuthSessionId(authSessionId);
    console.log(`Back-channel logout ended ${ended} session(s)`);
    res.status(200).end();
  };
}
