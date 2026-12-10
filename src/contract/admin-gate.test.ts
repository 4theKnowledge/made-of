/**
 * Registry check for the admin gate audit (T-0583, runbook Phase 4b step 1).
 * Runs in `npm test`, no database. Fails when an admin route exists with no
 * 401/403 case in the contract suite:
 *   - a route on apps/server's ADMIN_ROUTES that has no Next route file (the
 *     contract cases come from the route files), or the other way round;
 *   - a route whose path param has no sample URL;
 *   - the contract suite no longer building one 401 and one 403 case per
 *     route from adminGateCases() (skipped, filtered or hand-listed).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_ROUTES } from "../../apps/server/src/routes/admin";
import { methodsOf } from "../../apps/server/src/routes/mount";
import { adminGateCases, adminRoutesFromFiles } from "./admin-gate";

/** apps/server's table as `METHOD /api/admin/...` in Next's `[param]` syntax. */
const serverRoutes = () =>
  ADMIN_ROUTES.flatMap(([pattern, mod]) =>
    methodsOf(mod).map((m) => `${m} ${pattern.replace(/:(\w+)/g, "[$1]")}`),
  ).sort();

describe("admin gate registry", () => {
  const files = adminRoutesFromFiles();

  it("finds the admin routes", () => {
    expect(files.length).toBeGreaterThan(40);
    for (const key of files) expect(key).toMatch(/^(GET|POST|PUT|PATCH|DELETE) \/api\/admin\//);
  });

  it("covers every route apps/server serves, and only those", () => {
    const server = serverRoutes();
    expect(server.filter((k) => !files.includes(k)), "served by apps/server, no contract case").toEqual([]);
    expect(files.filter((k) => !server.includes(k)), "route file not on apps/server's ADMIN_ROUTES").toEqual([]);
  });

  it("has a callable URL for every route and method", () => {
    const cases = adminGateCases();
    expect(cases.map((c) => c.key)).toEqual(files);
    for (const c of cases) expect(c.url, c.key).not.toMatch(/[[\]:]/);
  });

  it("the contract suite checks 401 and 403 for every case", () => {
    const src = readFileSync(join(__dirname, "__tests__", "admin-gate.contract.test.ts"), "utf8");
    expect(src).toMatch(/const cases = adminGateCases\(\);/);
    expect(src).toMatch(/describe\.each\(cases\)/);
    expect(src).toMatch(/toBe\(401\)/);
    expect(src).toMatch(/toBe\(403\)/);
    expect(src, "no skipped, focused or filtered cases").not.toMatch(/\.(skip|only|todo)\b|\.skipIf|\.runIf|cases\.filter|cases\.slice/);
  });
});
