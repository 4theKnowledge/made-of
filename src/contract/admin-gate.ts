/**
 * The admin gate audit (T-0583, runbook Phase 4b step 1): every
 * /api/admin/* route and method, found from the Next route files, with a
 * concrete URL to call it at. The contract suite
 * (__tests__/admin-gate.contract.test.ts) sends each one signed out (401)
 * and as a signed-in non-admin (403) over HTTP; the registry check
 * (admin-gate.test.ts, in `npm test`) fails when this list and apps/server's
 * ADMIN_ROUTES table disagree, or when the contract suite stops building its
 * cases from it, so a new admin route can't ship unaudited.
 *
 * Plain node:fs only, no `@/` imports: the contract runner loads it too.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type AdminMethod = (typeof METHODS)[number];

const API_ROOT = fileURLToPath(new URL("../app/api", import.meta.url));

/**
 * A sample value for each path param. The role check runs before a handler
 * reads its params, so any well-formed value will do; these are well formed
 * so a route that validated first would still reach its guard.
 */
export const PARAM_SAMPLES: Record<string, string> = {
  id: "00000000-0000-4000-8000-000000000000",
  day: "2099-12-31",
  code: "ABCD1234",
  name: "evidence",
};

/** The methods a route file serves, from its exports. */
function methodsIn(src: string): AdminMethod[] {
  const found = new Set<string>();
  for (const m of src.matchAll(/export\s+(?:(?:async\s+)?function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) {
    found.add(m[1]);
  }
  // Re-exported handlers (`export const { GET, POST } = handlers`).
  for (const m of src.matchAll(/export\s+const\s+\{([^}]+)\}/g)) {
    for (const n of m[1].split(",").map((s) => s.trim())) found.add(n);
  }
  return METHODS.filter((m) => found.has(m));
}

/** `METHOD /api/admin/...` (Next's `[param]` syntax) for every route file. */
export function adminRoutesFromFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "route.ts") {
        const path = "/api/" + relative(API_ROOT, dir).split(sep).join("/");
        for (const method of methodsIn(readFileSync(p, "utf8"))) out.push(`${method} ${path}`);
      }
    }
  };
  walk(join(API_ROOT, "admin"));
  return out.sort();
}

export interface AdminGateCase {
  /** `METHOD /api/admin/...`, as adminRoutesFromFiles() names it. */
  key: string;
  method: AdminMethod;
  /** The path with each `[param]` filled from PARAM_SAMPLES. */
  url: string;
}

/** One case per admin route and method. Throws on an unknown param. */
export function adminGateCases(): AdminGateCase[] {
  return adminRoutesFromFiles().map((key) => {
    const [method, path] = key.split(" ") as [AdminMethod, string];
    const url = path.replace(/\[(\w+)\]/g, (_, param: string) => {
      const sample = PARAM_SAMPLES[param];
      if (!sample) throw new Error(`${key}: add a sample for [${param}] to PARAM_SAMPLES`);
      return sample;
    });
    return { key, method, url };
  });
}
