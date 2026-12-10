import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { limiters } from "@/api/rate-limit";
import { EXEMPT_PREFIXES, routes, type RouteMap } from "@made-of/contract/routes";

/** Every `METHOD /api/...` the app serves, from the route files themselves. */
function servedRoutes(): string[] {
  const root = join(__dirname, "..", "app", "api");
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "route.ts") {
        const path = "/api/" + relative(root, dir).split(sep).join("/");
        const src = readFileSync(p, "utf8");
        const methods = [
          ...src.matchAll(/export\s+(?:(?:async\s+)?function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g),
        ].map((m) => m[1]);
        // Re-exported handlers (`export const { GET, POST } = ...`).
        for (const m of src.matchAll(/export\s+const\s+\{([^}]+)\}/g)) {
          for (const n of m[1].split(",").map((s) => s.trim())) {
            if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(n)) methods.push(n);
          }
        }
        for (const m of new Set(methods)) out.push(`${m} ${path.replace(/\/$/, "")}`);
      }
    }
  };
  walk(root);
  return out.sort();
}

const exempt = (key: string) =>
  Object.keys(EXEMPT_PREFIXES).some((p) => key.split(" ")[1].startsWith(p));

describe("API contract registry", () => {
  const served = servedRoutes();

  it("finds the app's routes", () => {
    expect(served.length).toBeGreaterThan(50);
  });

  it("covers every player-facing route", () => {
    const missing = served.filter((k) => !exempt(k) && !(k in routes));
    expect(missing, "add these to src/contract (or an exempt prefix)").toEqual([]);
  });

  it("has no entries for routes or methods that no longer exist", () => {
    const stale = Object.keys(routes).filter((k) => !served.includes(k));
    expect(stale).toEqual([]);
  });

  it("names only limiters that exist", () => {
    const names = new Set(Object.keys(limiters));
    const bad = Object.entries(routes as RouteMap)
      .filter(([, c]) => c.limiter && !names.has(c.limiter))
      .map(([k, c]) => `${k}: ${c.limiter}`);
    expect(bad).toEqual([]);
  });

  // The app's id scheme (packages/contract/src/common.ts, T-0578): items by
  // code, runs by id, pictograms by name. A new path param needs a decision.
  it("names path params by the id scheme", () => {
    const allowed: Record<string, RegExp> = {
      code: /^\/api\/(items|view|links|pictograms\/kind)\//,
      id: /^\/api\/combine\/runs\//,
      name: /^\/api\/pictograms\/item\//,
    };
    const bad = Object.keys(routes).flatMap((key) => {
      const path = key.split(" ")[1];
      return [...path.matchAll(/\[(\w+)\]/g)]
        .map((m) => m[1])
        .filter((param) => !allowed[param]?.test(path))
        .map((param) => `${key}: [${param}]`);
    });
    expect(bad).toEqual([]);
  });
});
