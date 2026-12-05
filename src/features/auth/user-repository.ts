import { sql } from "drizzle-orm";
import type { Database } from "../../db/db.ts";
import { users } from "../../db/schema.ts";
import { setCurrentUser } from "../../db/with-user.ts";
import { copyDefaultCategories } from "../categories/categories-repository.ts";

export type UserIdentity = {
  issuer: string;
  subject: string;
  email: string;
};

export function createUserRepository(db: Database) {
  return {
    async upsert({ issuer, subject, email }: UserIdentity) {
      return await db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ authIssuer: issuer, authSubject: subject, email })
          .onConflictDoUpdate({
            target: [users.authIssuer, users.authSubject],
            set: { email },
          })
          .returning({ id: users.id, isNew: sql<boolean>`xmax = 0` });

        if (!user) throw new Error("User upsert returned no row");

        if (user.isNew) {
          await setCurrentUser(tx, user.id);
          await copyDefaultCategories(tx, user.id);
        }
        return user.id;
      });
    },
  };
}

export type UserRepository = ReturnType<typeof createUserRepository>;
