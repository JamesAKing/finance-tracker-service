import type {
  IdempotencyKeys,
  IdempotencyRepository,
  StoredResponse,
} from "./idempotency-repository.ts";

type FakeEntry = { requestHash: string; response: StoredResponse | null };

export function createFakeIdempotencyKeys(): IdempotencyRepository & {
  entries: Map<string, FakeEntry>;
} {
  const entries = new Map<string, FakeEntry>();

  return {
    entries,
    forUser(userId): IdempotencyKeys {
      const id = (key: string) => `${userId}:${key}`;

      return {
        async claim(key, requestHash) {
          const entry = entries.get(id(key));
          if (!entry) {
            entries.set(id(key), { requestHash, response: null });
            return { outcome: "claimed" };
          }
          if (entry.requestHash !== requestHash) return { outcome: "different-request" };
          if (!entry.response) return { outcome: "in-progress" };
          return { outcome: "replay", response: entry.response };
        },
        async complete(key, response) {
          const entry = entries.get(id(key));
          if (entry && !entry.response) entry.response = response;
        },
        async release(key) {
          if (!entries.get(id(key))?.response) entries.delete(id(key));
        },
      };
    },
  };
}
