/**
 * A typed client for the Made Of API (runbook Phase 2, step 3; T-0568).
 *
 *   const api = apiClient(baseUrl, auth);
 *   const { results } = await api.call("GET /api/search", { query: { q: "rock" } });
 *   const item = await api.call("GET /api/items/[code]", { params: { code } });
 *
 * Route keys are the contract's (`routes.ts`): `"<METHOD> /api/<path>"` with
 * `[param]` segments. Params, query and body are typed from the route's
 * schemas, and so is the result: the 2xx JSON body, or the raw `Response`
 * for routes without a JSON response schema (pictogram SVGs). Anything else
 * throws `ApiError` with the status and the server's `{ error }` message.
 *
 * Platform-neutral: it only uses `fetch`, `Response` and `URLSearchParams`,
 * which Node, browsers and React Native all have. How a request is signed
 * is the caller's: `auth` adds headers (a session cookie, a bearer token) or
 * swaps the fetch (the native app's cookie jar). Responses are checked
 * against the schemas when `validate` is given; it takes the route map
 * rather than importing it, so a client that doesn't validate (a release
 * app build) never bundles zod or the schemas.
 */

import type { z } from "zod";
import type { RouteContract } from "./route";
import type { routes } from "./routes";

type Routes = typeof routes;
export type RouteKey = keyof Routes;

/** `fetch` as the client calls it. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * How requests are signed. Both parts are optional: no auth at all is a
 * guest. Platform cookie handling goes in `fetch` (read Set-Cookie, send
 * `cookie`), anything per request in `headers`.
 */
export interface ApiAuth {
  /** Extra headers for every request, e.g. `{ cookie }` or `{ authorization }`. */
  headers?: () => Record<string, string> | undefined | Promise<Record<string, string> | undefined>;
  /** The fetch to use; defaults to the global one. */
  fetch?: FetchLike;
}

export interface ApiClientOptions {
  /**
   * Check each JSON response against its route's schema. Pass the route map
   * (`routes` from `@made-of/contract/routes`) to turn it on: in tests and
   * development. `onInvalid` decides what a mismatch does: `"throw"`
   * (default) raises `ContractError`; `"warn"` reports it and returns the
   * body as sent.
   */
  validate?: {
    routes: Partial<Record<RouteKey, RouteContract>>;
    onInvalid?: "throw" | "warn";
    /** Where `"warn"` goes; defaults to `console.warn`. */
    warn?: (message: string, issues: readonly z.core.$ZodIssue[]) => void;
  };
}

// ---------------------------------------------------------------- types --

type PathOf<K> = K extends `${string} ${infer P}` ? P : never;
type ParamNames<P> = P extends `${string}[${infer N}]${infer Rest}` ? N | ParamNames<Rest> : never;
type Schema<K extends RouteKey, F extends string> = Routes[K] extends { [k in F]: infer S extends z.ZodType }
  ? S
  : never;

/** The route's JSON body (parsed output), or the raw Response when it has no JSON schema. */
export type ResponseOf<K extends RouteKey> = [Schema<K, "response">] extends [never]
  ? Response
  : z.output<Schema<K, "response">>;
export type QueryOf<K extends RouteKey> = z.input<Schema<K, "query">>;
export type BodyOf<K extends RouteKey> = z.input<Schema<K, "body">>;

type ParamsPart<K extends RouteKey> = [ParamNames<PathOf<K>>] extends [never]
  ? { params?: never }
  : { params: Record<ParamNames<PathOf<K>>, string> };
type QueryPart<K extends RouteKey> = [Schema<K, "query">] extends [never]
  ? { query?: never }
  : Record<string, never> extends QueryOf<K>
    ? { query?: QueryOf<K> }
    : { query: QueryOf<K> };
type BodyPart<K extends RouteKey> = [Schema<K, "body">] extends [never]
  ? { body?: unknown }
  : Record<string, never> extends BodyOf<K>
    ? { body?: BodyOf<K> }
    : { body: BodyOf<K> };

export type CallArgs<K extends RouteKey> = ParamsPart<K> &
  QueryPart<K> &
  BodyPart<K> & {
    /** Per-call headers, on top of `auth.headers()`. */
    headers?: Record<string, string>;
    signal?: AbortSignal;
  };

type ArgsTuple<K extends RouteKey> = Record<string, never> extends CallArgs<K>
  ? [args?: CallArgs<K>]
  : [args: CallArgs<K>];

// --------------------------------------------------------------- errors --

/** A non-2xx response. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly route: string,
    readonly url: string,
    /** The parsed JSON body, or the text when it isn't JSON. */
    readonly body: unknown,
  ) {
    super(`${route}: HTTP ${status}`);
    this.name = "ApiError";
  }

  /** The body's `error` string, when the server sent one. */
  get serverMessage(): string | null {
    const b = this.body as { error?: unknown } | null;
    return b && typeof b === "object" && typeof b.error === "string" ? b.error : null;
  }
}

/** A 2xx body that doesn't match the route's response schema. */
export class ContractError extends Error {
  constructor(
    readonly route: string,
    readonly issues: readonly z.core.$ZodIssue[],
    readonly body: unknown,
  ) {
    super(
      `${route} broke its contract: ${issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`,
    );
    this.name = "ContractError";
  }
}

// --------------------------------------------------------------- client --

export interface ApiClient {
  /** Call a contract route; resolves to its typed body, throws ApiError on non-2xx. */
  call<K extends RouteKey>(key: K, ...args: ArgsTuple<K>): Promise<ResponseOf<K>>;
  /** The URL a call would request (for links, prefetch and logging). */
  url<K extends RouteKey>(key: K, ...args: ArgsTuple<K>): string;
}

export function apiClient(baseUrl: string, auth: ApiAuth = {}, options: ApiClientOptions = {}): ApiClient {
  const base = baseUrl.replace(/\/+$/, "");
  const doFetch: FetchLike = auth.fetch ?? ((url, init) => fetch(url, init));

  function urlFor(key: string, args: Partial<CallArgs<RouteKey>> = {}): string {
    const path = key.slice(key.indexOf(" ") + 1);
    const params = (args.params ?? {}) as Record<string, string>;
    const filled = path.replace(/\[([^\]]+)\]/g, (_, name: string) => {
      const value = params[name];
      if (value === undefined || value === "") throw new TypeError(`${key}: missing path param "${name}"`);
      return encodeURIComponent(value);
    });
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries((args.query ?? {}) as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      for (const one of Array.isArray(v) ? v : [v]) search.append(k, String(one));
    }
    const qs = search.toString();
    return `${base}${filled}${qs ? `?${qs}` : ""}`;
  }

  async function call(key: RouteKey, args: Partial<CallArgs<RouteKey>> = {}): Promise<unknown> {
    const method = key.slice(0, key.indexOf(" "));
    const url = urlFor(key, args);
    const headers: Record<string, string> = {
      accept: "application/json",
      ...((await auth.headers?.()) ?? {}),
      ...args.headers,
    };
    const hasBody = args.body !== undefined;
    if (hasBody) headers["content-type"] = "application/json";

    const res = await doFetch(url, {
      method,
      headers,
      body: hasBody ? JSON.stringify(args.body) : undefined,
      signal: args.signal,
    });

    // Non-JSON routes (images) hand back the Response untouched. The route
    // map says which they are when we have it; otherwise the content type.
    const contract = options.validate?.routes[key];
    if (res.ok) {
      const declared = contract ? contract.response !== undefined : undefined;
      const isJson = /json/i.test(res.headers.get("content-type") ?? "");
      if (declared === false || (declared === undefined && !isJson)) return res;
    }

    const text = await res.text();
    let body: unknown = text;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        // keep the text
      }
    } else {
      body = null;
    }
    if (!res.ok) throw new ApiError(res.status, key, url, body);

    const schema = contract?.response;
    if (!schema) return body;
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;
    if (options.validate?.onInvalid === "warn") {
      const warn = options.validate.warn ?? ((m: string, i: unknown) => console.warn(m, i));
      warn(`[contract] ${key} does not match @made-of/contract`, parsed.error.issues);
      return body;
    }
    throw new ContractError(key, parsed.error.issues, body);
  }

  return {
    call: call as ApiClient["call"],
    url: ((key: RouteKey, args?: Partial<CallArgs<RouteKey>>) => urlFor(key, args)) as ApiClient["url"],
  };
}
