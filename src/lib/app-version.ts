/**
 * The oldest native app build the server still serves (T-0578, runbook
 * Phase 3 version gate). `/api/version` sends it as `minAppVersion`; an app
 * whose app.json `version` is lower shows a blocking "Update Made Of"
 * screen. Raise it only when a change can't reach old builds over the air
 * (a native module, a breaking API shape); engine changes ship as an EAS
 * Update instead, and the app pulls one when `engineVersion` differs.
 */
export const MIN_APP_VERSION = "1.0.0";
