/**
 * The typed apiClient (`@made-of/contract/client`, T-0568) against the
 * running server: the same calls the app makes, each response parsed with
 * its route's schema (`validate: { routes }`, throwing on a mismatch). The
 * rest of the suite asserts statuses through the raw harness; this file
 * proves the client's URLs, params, query, bodies, auth hook and errors.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError, apiClient } from "@made-of/contract/client";
import { routes } from "@made-of/contract/routes";
import { BASE_URL, cleanup, guest, user, type Client } from "./harness";

const clientFor = (c: Client) => apiClient(BASE_URL, c.apiAuth(), { validate: { routes } });

let water: string;
let rock: string;

beforeAll(async () => {
  const api = clientFor(guest());
  const find = async (name: string) => {
    const { results } = await api.call("GET /api/search", { query: { q: name } });
    const hit = results.find((r) => r.name === name);
    if (!hit) throw new Error(`no item named ${name}`);
    return hit.code;
  };
  [water, rock] = await Promise.all([find("water"), find("rock")]);
});

afterAll(cleanup);

describe("apiClient against the server", () => {
  it("guest reads: item, Explore view, path, evidence, directory, Link daily", async () => {
    const api = clientFor(guest());
    const item = await api.call("GET /api/items/[code]", { params: { code: water } });
    expect(item.code).toBe(water);

    const view = await api.call("GET /api/view/[code]", { params: { code: water } });
    expect(view.item.code).toBe(water);

    const path = await api.call("GET /api/path", { query: { from: water, to: rock } });
    expect(path.steps[0].item).toBe(water);

    const link = [...item.up, ...item.down][0];
    const evidence = await api.call("GET /api/links/[code]/evidence", { params: { code: link.code } });
    expect(Array.isArray(evidence.evidence)).toBe(true);

    const dir = await api.call("GET /api/items/directory");
    expect(dir.items.some((i) => i.code === water)).toBe(true);

    const daily = await api.call("GET /api/link");
    expect(daily.par).toBeGreaterThan(0);
  });

  it("a POST with a typed body", async () => {
    const api = clientFor(guest());
    const { start, goal } = await api.call("GET /api/link");
    const res = await api.call("POST /api/link/freeplay/start", { body: { start: start.code, goal: goal.code } });
    expect(res.ok).toBe(true);
    expect(res.start.code).toBe(start.code);
  });

  it("errors come back as ApiError with the status", async () => {
    const api = clientFor(guest());
    const notFound = await api.call("GET /api/items/[code]", { params: { code: "zzzzzzzz" } }).catch((e) => e);
    expect(notFound).toBeInstanceOf(ApiError);
    expect(notFound.status).toBe(404);
    const same = await api
      .call("POST /api/link/freeplay/start", { body: { start: water, goal: water } })
      .catch((e) => e);
    expect(same.status).toBe(422);
    const signedOut = await api.call("GET /api/account/stats").catch((e) => e);
    expect(signedOut).toBeInstanceOf(ApiError);
    expect(signedOut.status).toBe(401);
  });

  it("the auth hook carries a session", async () => {
    const c = await user("apiclient");
    const stats = await clientFor(c).call("GET /api/account/stats");
    expect(stats).toBeTruthy();
  });
});
