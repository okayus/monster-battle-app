/**
 * Who a browser is used by: what it has in it that somebody was picked in, as
 * the server puts it there. A test that begins with it has not to go through
 * the screen people are picked on.
 */

/** The person who is there from the start. */
export const FIRST = "local";

/** Where the tests find the app: in the compose run, or on this machine. */
export const ADDRESS = process.env.BASE_URL ?? "http://localhost:3000";

export function usedBy(id: string) {
  return {
    cookies: [
      {
        name: "mba-user",
        value: id,
        domain: new URL(ADDRESS).hostname,
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: false,
        sameSite: "Lax" as const,
      },
    ],
    origins: [],
  };
}

/** A browser nobody was picked in. */
export const NOBODY = { cookies: [], origins: [] };
