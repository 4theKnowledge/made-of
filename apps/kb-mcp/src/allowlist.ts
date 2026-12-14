/**
 * The admin routes the KB MCP may call (playbook 5.10). Anything else is a
 * programming error and the client refuses it before any request is sent.
 *
 * Agents never write to the knowledge base (T-0689): beyond reads and
 * audits, the MCP may only file, revise and withdraw proposals. The one
 * exception is approving, which is allowed against the local stack only so
 * tests can run the whole loop; the production target never may. No
 * knowledge-base write route, no DELETE, no Combine runs or dailies, no
 * accounts, codes, banners, feedback or email routes, ever.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export type Method = "GET" | "POST" | "PATCH";
export type TargetName = "local" | "prod";

interface Route {
  method: Method;
  path: RegExp;
  /** The body keys a write may carry; an empty list means no body. */
  keys?: readonly string[];
  localOnly?: boolean;
  /** A body with none of `keys` is allowed too (a revise that only refreshes). */
  emptyOk?: boolean;
}

const r = (method: Method, path: RegExp, keys?: readonly string[], localOnly = false, emptyOk = false): Route => ({ method, path, keys, localOnly, emptyOk });

const ROUTES: Route[] = [
  // The token describing itself (prod: the tools to register come from its scopes)
  r("GET", /^\/api\/admin\/kb\/tokens\/me$/),

  // Reads and audits
  r("GET", /^\/api\/admin\/kb\/items$/),
  r("GET", /^\/api\/admin\/kb\/items\/lookup$/),
  r("GET", /^\/api\/admin\/kb\/item$/),
  r("GET", /^\/api\/admin\/kb\/audit\/[a-z-]+$/),
  r("GET", /^\/api\/admin\/kb\/theme-summary$/),
  r("GET", new RegExp(`^/api/admin/links/${UUID}/evidence$`)),
  r("GET", /^\/api\/admin\/sources$/),
  r("GET", /^\/api\/admin\/kinds$/),
  r("GET", /^\/api\/admin\/combine-themes$/),
  r("GET", /^\/api\/admin\/bulk\/pictogram-style$/),

  // Proposals (Phase 3): filing writes nothing to the knowledge base
  r("GET", /^\/api\/admin\/kb\/batches$/),
  r("GET", new RegExp(`^/api/admin/kb/batches/${UUID}$`)),
  r("GET", /^\/api\/admin\/kb\/proposals$/),
  r("GET", new RegExp(`^/api/admin/kb/proposals/${UUID}$`)),
  // The impact report is a dry run: applied in a transaction that always rolls back.
  r("GET", new RegExp(`^/api/admin/kb/batches/${UUID}/impact$`)),
  r("GET", /^\/api\/admin\/kb\/impact$/),
  r("POST", /^\/api\/admin\/kb\/batches$/, ["title", "taskId", "summary", "dependsOn"]),
  r("PATCH", new RegExp(`^/api/admin/kb/batches/${UUID}$`), ["title", "summary", "dependsOn"]),
  r("POST", new RegExp(`^/api/admin/kb/batches/${UUID}/close$`), []),
  r("POST", new RegExp(`^/api/admin/kb/batches/${UUID}/proposals$`), ["op", "target", "payload", "rationale", "sources"]),
  r("PATCH", new RegExp(`^/api/admin/kb/proposals/${UUID}$`), ["target", "payload", "rationale", "sources"], false, true),
  r("POST", new RegExp(`^/api/admin/kb/proposals/${UUID}/withdraw$`), []),

  // Approval: local tests only. In production only a signed-in admin approves, at /admin/kb.
  r("POST", new RegExp(`^/api/admin/kb/batches/${UUID}/approve$`), ["proposals", "impactKey"], true),
];

export function isAllowed(method: string, path: string, body?: unknown, target: TargetName = "local"): boolean {
  return ROUTES.some(({ method: m, path: re, keys, localOnly, emptyOk }) => {
    if (m !== method || !re.test(path)) return false;
    if (localOnly && target !== "local") return false;
    if (method === "GET") return body === undefined;
    if (!keys) return false;
    if (keys.length === 0) return body === undefined || (isObject(body) && Object.keys(body).length === 0);
    if (!isObject(body)) return false;
    const sent = Object.keys(body);
    return (sent.length > 0 || !!emptyOk) && sent.every((k) => keys.includes(k));
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export function allowedRoutes(): string[] {
  return ROUTES.map((x) => `${x.method} ${x.path.source}${x.localOnly ? " (local only)" : ""}`);
}
