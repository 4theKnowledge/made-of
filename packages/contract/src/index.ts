/**
 * The API contract (T-0498): zod schemas for every player-facing route,
 * shared by the server's contract tests and the clients (T-0538).
 * Per-area modules are also importable as `@made-of/contract/<area>`; the
 * typed client is `@made-of/contract/client` (T-0568).
 */
export * from "./account";
export * from "./client";
export * from "./combine";
export * from "./combine-runs";
export * from "./common";
export * from "./craft";
export * from "./home";
export * from "./items";
export * from "./leaderboard";
export * from "./link";
export * from "./misc";
export * from "./route";
export * from "./routes";
export * from "./admin-queues";
export * from "./admin-tools";
export * from "./admin-audit";
