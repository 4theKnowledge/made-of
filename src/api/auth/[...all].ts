/**
 * /api/auth/* : Better Auth's own handler (magic-link verify, session,
 * sign-out). Framework free: `auth.handler` takes a web Request, which is
 * all `toNextJsHandler` did, so Next and apps/server serve the same thing
 * (T-0567). Cookie names and attributes, BETTER_AUTH_URL, trusted origins
 * and the client IP header (CF-Connecting-IP) all come from the one config
 * in src/lib/auth.ts.
 *
 * Whichever process serves this must also serve /api/sign-in/request and
 * /api/dev/*: they stash invite codes and magic links in memory for the
 * user-create hook that runs here.
 */

import { getAuth } from "@/lib/auth";

// Built lazily (getAuth) so `next build` never constructs Better Auth.
export function GET(req: Request): Promise<Response> {
  return getAuth().handler(req);
}

export function POST(req: Request): Promise<Response> {
  return getAuth().handler(req);
}
