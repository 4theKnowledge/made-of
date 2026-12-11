import { isProduction } from "@/lib/runtime";
export type AnalyticsEnv = "production" | "preview" | "development";

export function resolveEnv(): AnalyticsEnv {
  if (isProduction()) {
    const railway = process.env.RAILWAY_ENVIRONMENT_NAME;
    if (railway && railway !== "production") return "preview";
    return "production";
  }
  return "development";
}
