import type { APIRequestContext, BrowserContext } from "@playwright/test";

/**
 * Test accounts. Every signed-in test makes its own throwaway user on the
 * reserved `example.test` domain and deletes it at the end through the
 * app's own delete-account API, so runs never pile up real-looking data.
 */
export function testEmail(tag: string): string {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `e2e-${tag}-${stamp}@example.test`;
}

function devLoginKey(): string {
  const key = process.env.DEV_LOGIN_KEY;
  if (!key) {
    throw new Error(
      "DEV_LOGIN_KEY is not set. Run the suite with `just e2e` (it reads .env.local), or export it.",
    );
  }
  return key;
}

/**
 * Sign a browser context in as `email` through POST /api/dev/login (dev
 * only; see CLAUDE.md "Dev login for agents"). Creates the user if new.
 */
export async function signIn(context: BrowserContext, baseURL: string, email: string): Promise<void> {
  const res = await context.request.post(`${baseURL}/api/dev/login`, {
    headers: { authorization: `Bearer ${devLoginKey()}`, "content-type": "application/json" },
    data: { email },
  });
  if (!res.ok()) throw new Error(`dev login failed: ${res.status()} ${await res.text()}`);
  // The route answers with set-cookie; the context's request client keeps
  // them, and the browser pages in this context share that cookie jar.
}

/** Delete the signed-in account the way a player would (DELETE /api/account). */
export async function deleteAccount(request: APIRequestContext, baseURL: string): Promise<void> {
  const res = await request.delete(`${baseURL}/api/account`);
  if (!res.ok()) throw new Error(`delete account failed: ${res.status()} ${await res.text()}`);
}
