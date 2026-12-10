/**
 * The API contract (T-0498): zod schemas for every player-facing route,
 * shared by the server's contract tests and the clients (T-0538).
 * Per-area modules are also importable as `@made-of/contract/<area>`.
 */
export * from "./account";
export * from "./combine";
export * from "./combine-runs";
export * from "./common";
export * from "./craft";
export * from "./items";
export * from "./link";
export * from "./misc";
export * from "./route";
export * from "./routes";
