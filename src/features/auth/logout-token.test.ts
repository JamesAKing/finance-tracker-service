import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import {
  type CryptoKey,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload,
  SignJWT,
  UnsecuredJWT,
} from "jose";
import {
  BACKCHANNEL_LOGOUT_EVENT,
  InvalidLogoutTokenError,
  type LogoutTokenVerifier,
  verifyLogoutTokenWith,
} from "./logout-token.ts";

const ISSUER = "https://idp.example.test/realms/test";
const AUDIENCE = "test-client";
const KID = "test-key";

let signingKey: CryptoKey;
let otherKey: CryptoKey;
let verify: LogoutTokenVerifier;

before(async () => {
  const pair = await generateKeyPair("RS256");
  signingKey = pair.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;

  const jwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256" };
  verify = verifyLogoutTokenWith(createLocalJWKSet({ keys: [jwk] }), {
    issuer: ISSUER,
    audience: AUDIENCE,
  });
});

function validClaims(): JWTPayload {
  return {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: "user-1",
    sid: "keycloak-session-1",
    jti: "token-1",
    events: { [BACKCHANNEL_LOGOUT_EVENT]: {} },
  };
}

function sign(
  claims: JWTPayload,
  { key = signingKey, issuedAt = undefined as number | undefined } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: KID, typ: "logout+jwt" })
    .setIssuedAt(issuedAt)
    .sign(key);
}

async function assertRejected(token: string, reason: RegExp) {
  await assert.rejects(verify(token), (error: Error) => {
    assert.ok(error instanceof InvalidLogoutTokenError);
    assert.match(error.message, reason);
    return true;
  });
}

describe("logout token verifier", () => {
  it("accepts a valid token and returns its sid", async () => {
    const result = await verify(await sign(validClaims()));

    assert.deepEqual(result, { authSessionId: "keycloak-session-1" });
  });

  it("rejects a token signed by another key", async () => {
    await assertRejected(await sign(validClaims(), { key: otherKey }), /signature/);
  });

  it("rejects an unsigned token", async () => {
    const unsigned = new UnsecuredJWT(validClaims()).setIssuedAt().encode();

    await assertRejected(unsigned, /verification/);
  });

  it("rejects a token from another issuer", async () => {
    await assertRejected(
      await sign({ ...validClaims(), iss: "https://evil.example.test" }),
      /"iss"/,
    );
  });

  it("rejects a token for another client", async () => {
    await assertRejected(await sign({ ...validClaims(), aud: "other-client" }), /"aud"/);
  });

  it("rejects a token with no issued-at time", async () => {
    const token = await new SignJWT(validClaims())
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .sign(signingKey);

    await assertRejected(token, /"iat"/);
  });

  it("rejects a token issued too long ago", async () => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;

    await assertRejected(await sign(validClaims(), { issuedAt: tenMinutesAgo }), /"iat"/);
  });

  it("rejects a token without the back-channel logout event", async () => {
    const { events: _events, ...claims } = validClaims();

    await assertRejected(await sign(claims), /no logout event/);
  });

  it("rejects a token whose events claim has another event", async () => {
    const claims = { ...validClaims(), events: { "https://example.test/other": {} } };

    await assertRejected(await sign(claims), /no logout event/);
  });

  it("rejects an ID token, which has a nonce", async () => {
    await assertRejected(await sign({ ...validClaims(), nonce: "n-1" }), /nonce/);
  });

  it("rejects a token without a sid", async () => {
    const { sid: _sid, ...claims } = validClaims();

    await assertRejected(await sign(claims), /no sid/);
  });

  it("rejects something that is not a JWT", async () => {
    await assertRejected("not-a-jwt", /verification/);
  });
});
