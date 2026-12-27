/**
 * Who is making this request — the one place that question is answered.
 *
 * There is no real authentication, by design (docs/05-roadmap.md, Step 19):
 * the app runs at home, and whoever plays says who they are by picking their
 * name. That keeps anybody from changing what is somebody else's by accident,
 * and from nothing else. What matters is the shape. Handlers ask
 * `getUserId(read, c)` and never read an id out of the request themselves, so
 * on the day real authentication arrives this file changes and no handler
 * does.
 *
 * The rule that makes that swap safe: an id that arrives in a request body
 * never decides whose data gets written. A handler that trusted `body.ownerId`
 * would stay exploitable after authentication was added — knowing who the
 * caller is does not help if the caller gets to say who they are acting as.
 */

import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";

import { FIRST_PERSON_ID, err, ok } from "@mba/core";
import type { Result } from "@mba/core";
import { users } from "@mba/db";
import type { Db, Read } from "@mba/db";

import { refuse } from "./refusals.js";

declare const vouchedFor: unique symbol;

/**
 * A user id that this file vouches for.
 *
 * To the running program it is a plain string. The mark exists only in the
 * type, and only a cast can put it there — and the casts are both below: one
 * for the user who is there from the start, and one for an id that there is a
 * row for. So a function that asks for a `UserId` cannot be handed
 * `body.userId`, or an id out of a path, or any other string a request
 * happened to carry: that is a type error. "Whose data is this" is answered by
 * this file or the code does not compile, which is the rule in the paragraph
 * above, held by the type checker instead of by whoever reviews the next
 * handler.
 */
export type UserId = string & { readonly [vouchedFor]: true };

/** The user who is there from the start: whoever runs this app. */
export const LOCAL_USER_ID = FIRST_PERSON_ID as UserId;

/** Where a browser keeps who was picked in it. */
const COOKIE = "mba-user";

/** As long as a browser will keep one: 400 days. */
const COOKIE_SECONDS = 400 * 24 * 60 * 60;

/** Whoever has this id, if anybody has. */
function findUser(read: Read, id: string): UserId | undefined {
  const row = read.select({ id: users.id }).from(users).where(eq(users.id, id)).get();
  return row === undefined ? undefined : (row.id as UserId);
}

/** Who is asking, and whether that was said. */
export interface Asker {
  userId: UserId;
  /** False where nobody was picked in this browser, and the first user is meant for want of another. */
  picked: boolean;
}

/**
 * Who a request comes from: whoever was picked in the browser it was sent
 * from. A cookie is what a browser sends, so it is worth no more than any
 * other text until there is a row for it. One that there is none for, from
 * before the database was begun anew, is as good as none.
 */
export function askerOf(read: Read, c: Context): Asker {
  const sent = getCookie(c, COOKIE);
  const userId = sent === undefined ? undefined : findUser(read, sent);
  if (userId === undefined) return { userId: LOCAL_USER_ID, picked: false };
  return { userId, picked: true };
}

export function getUserId(read: Read, c: Context): UserId {
  return askerOf(read, c).userId;
}

/**
 * Has a browser say from here on that it is used by the person with this id.
 *
 * The one place where a body says who somebody is, and all that comes of it is
 * the cookie. What is handed back is the id as it came, without the mark: a
 * handler cannot go on from here to write something for whoever was picked.
 */
export function pickUser(
  read: Read,
  c: Context,
  id: string,
): Result<{ id: string }, { kind: "unknown_person" }> {
  if (findUser(read, id) === undefined) return err({ kind: "unknown_person" });
  // Not `secure`: at home the app is opened over plain HTTP, and a browser
  // would not send it back.
  setCookie(c, COOKIE, id, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    maxAge: COOKIE_SECONDS,
  });
  return ok({ id });
}

/**
 * Makes sure the first user's row exists. Anything a user owns references
 * `users.id`, so the row has to be there before the first such write.
 * Idempotent: it runs on every boot.
 */
export function ensureLocalUser(db: Db): void {
  db.insert(users)
    .values({ id: LOCAL_USER_ID, displayName: "プレイヤー", isAdmin: true, createdAt: new Date() })
    // The first user is whoever is running this app on their own machine, so
    // they are its admin — including in a database that was created before
    // the flag existed, which is why this updates instead of doing nothing.
    // The name is theirs to change, and is left as it is.
    .onConflictDoUpdate({ target: users.id, set: { isAdmin: true } })
    .run();
}

/**
 * The guard on the admin API.
 *
 * Two separate questions meet here. Who is asking is `getUserId(read, c)`, the
 * same as everywhere else. Whether they may is a fact about that user, read
 * from the database. Real authentication will change how the first is answered
 * and leave the second alone.
 *
 * It is attached once, to the router every admin route lives in (see
 * routes/admin.ts), not to each route — so a route added later cannot be left
 * unguarded by forgetting a line.
 */
export function requireAdmin(read: Read): MiddlewareHandler {
  return async (c, next) => {
    const user = read
      .select({ isAdmin: users.isAdmin })
      .from(users)
      .where(eq(users.id, getUserId(read, c)))
      .get();
    if (user?.isAdmin !== true) return refuse(c, { kind: "forbidden" });
    await next();
  };
}
