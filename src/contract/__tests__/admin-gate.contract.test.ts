/**
 * The server is the admin gate (T-0583, runbook Phase 4b step 1, D16): every
 * /api/admin/* route and method, over HTTP, answers 401 to a signed-out
 * caller and 403 to a signed-in player without the admin role. The cases
 * come from the route files (../admin-gate.ts), never a hand-written list;
 * ../admin-gate.test.ts fails `npm test` if they stop matching apps/server's
 * route table or this file stops using them.
 *
 * Writes send an empty JSON body, so a route that touched anything before
 * checking the role would show up here as a 400 or a 2xx, not a 401/403.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminGateCases } from "../admin-gate";
import { cleanup, guest, user, type Client, type Res } from "./harness";

const cases = adminGateCases();

let player: Client;
beforeAll(async () => {
  player = await user("admin-gate");
});
afterAll(cleanup);

const send = (c: Client, method: string, url: string): Promise<Res> =>
  c.req(method, url, method === "GET" ? {} : { body: {} });

it("finds the admin routes", () => {
  expect(cases.length).toBeGreaterThan(40);
});

describe.each(cases)("$key", ({ method, url }) => {
  it("401 signed out", async () => {
    const res = await send(guest(), method, url);
    expect(res.status, res.text.slice(0, 200)).toBe(401);
    expect(res.json).toEqual({ error: "unauthorized" });
  });

  it("403 for a signed-in non-admin", async () => {
    const res = await send(player, method, url);
    expect(res.status, res.text.slice(0, 200)).toBe(403);
    expect(res.json).toEqual({ error: "forbidden" });
  });
});
