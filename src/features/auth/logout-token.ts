import { createRemoteJWKSet, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from "jose";
import { type OidcClient, toInternalUrl } from "./oidc.ts";

export const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
const MAX_TOKEN_AGE = "5m";
const CLOCK_TOLERANCE = "30s";

export type LogoutTokenVerifier = (logoutToken: string) => Promise<{ authSessionId: string }>;

type ExpectedToken = {
  issuer: string;
  audience: string;
};

export class InvalidLogoutTokenError extends Error {}

function hasBackchannelLogoutEvent(payload: JWTPayload) {
  const events = payload.events;
  if (typeof events !== "object" || events === null) return false;
  const event: unknown = (events as Record<string, unknown>)[BACKCHANNEL_LOGOUT_EVENT];
  return typeof event === "object" && event !== null;
}

function readAuthSessionId(payload: JWTPayload) {
  if (!hasBackchannelLogoutEvent(payload)) {
    throw new InvalidLogoutTokenError("Not a back-channel logout token: no logout event");
  }
  if ("nonce" in payload) {
    throw new InvalidLogoutTokenError("Logout tokens must not have a nonce");
  }
  if (typeof payload.sid !== "string" || payload.sid.length === 0) {
    throw new InvalidLogoutTokenError("Logout token has no sid");
  }
  return payload.sid;
}

export function verifyLogoutTokenWith(
  keys: JWTVerifyGetKey,
  { issuer, audience }: ExpectedToken,
): LogoutTokenVerifier {
  return async (logoutToken) => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(logoutToken, keys, {
        issuer,
        audience,
        maxTokenAge: MAX_TOKEN_AGE,
        clockTolerance: CLOCK_TOLERANCE,
      }));
    } catch (error) {
      throw new InvalidLogoutTokenError(
        `Logout token failed verification: ${(error as Error).message}`,
        {
          cause: error,
        },
      );
    }

    return { authSessionId: readAuthSessionId(payload) };
  };
}

export function createLogoutTokenVerifier(
  oidc: OidcClient,
  internalUrl: string | undefined,
): LogoutTokenVerifier {
  const { issuer, jwks_uri: jwksUri } = oidc.serverMetadata();
  if (!jwksUri) throw new Error(`OIDC issuer ${issuer} has no jwks_uri`);

  const jwksUrl = internalUrl
    ? toInternalUrl(jwksUri, new URL(issuer), new URL(internalUrl))
    : new URL(jwksUri);

  return verifyLogoutTokenWith(createRemoteJWKSet(jwksUrl), {
    issuer,
    audience: oidc.clientMetadata().client_id,
  });
}
