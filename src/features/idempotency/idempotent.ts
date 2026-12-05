import { createHash } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { HttpError } from "../../api-contract.ts";
import { currentUser } from "../auth/require-auth.ts";
import type { IdempotencyKeys, IdempotencyRepository } from "./idempotency-repository.ts";

export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

export function hashRequest(req: Request) {
  return createHash("sha256")
    .update(JSON.stringify([req.method, req.originalUrl, req.body ?? null]))
    .digest("hex");
}

function isSuccess(statusCode: number) {
  return statusCode >= 200 && statusCode < 300;
}

async function recordOutcome(keys: IdempotencyKeys, key: string, res: Response) {
  try {
    if (isSuccess(res.statusCode)) {
      await keys.complete(key, {
        statusCode: res.statusCode,
        location: res.get("Location") ?? null,
      });
    } else {
      await keys.release(key);
    }
  } catch (error) {
    console.error("Could not record the outcome of idempotency key %s", key, error);
  }
}

function recordBeforeSending(keys: IdempotencyKeys, key: string, res: Response) {
  const send = res.end.bind(res) as (...args: unknown[]) => Response;

  res.end = function (this: Response, ...args: unknown[]) {
    void recordOutcome(keys, key, res).then(() => send(...args));
    return this;
  } as Response["end"];
}

export function createIdempotent(repository: IdempotencyRepository): RequestHandler {
  return async (req, res, next) => {
    const key = req.get(IDEMPOTENCY_KEY_HEADER);
    if (!key) throw new HttpError(400, `The ${IDEMPOTENCY_KEY_HEADER} header is required`);

    const keys = repository.forUser(currentUser(res).userId);
    const claim = await keys.claim(key, hashRequest(req));

    switch (claim.outcome) {
      case "claimed":
        recordBeforeSending(keys, key, res);
        next();
        return;
      case "replay":
        if (claim.response.location) res.location(claim.response.location);
        res.status(claim.response.statusCode).end();
        return;
      case "in-progress":
        throw new HttpError(409, `A request with this ${IDEMPOTENCY_KEY_HEADER} is still running`);
      case "different-request":
        throw new HttpError(
          422,
          `This ${IDEMPOTENCY_KEY_HEADER} was already used for a different request`,
        );
    }
  };
}
