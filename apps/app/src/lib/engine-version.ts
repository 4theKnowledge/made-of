/**
 * The Combine `ENGINE_VERSION` this build of the app was made for
 * (src/combine/engine.ts on the server). The version gate compares it with
 * the server's on launch and on resume, and pulls an EAS Update when they
 * differ (T-0578).
 *
 * Bump it in the same commit as the server's constant: an engine bump
 * ships an EAS Update in the same release (ways of working).
 * src/combine/__tests__/app-engine-version.test.ts keeps the two equal.
 */
export const APP_ENGINE_VERSION = 16;
