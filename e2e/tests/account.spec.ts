import { expect, test } from "@playwright/test";
import { deleteAccount, signIn, testEmail } from "../helpers/session";

test.describe("Account", () => {
  test("handle, reminder setting, and deleting the account", async ({ page, context, baseURL }) => {
    await signIn(context, baseURL!, testEmail("account"));
    let deleted = false;
    try {
      await page.goto("/account");

      // A new account is offered a generated handle and can keep it.
      const keep = page.getByRole("button", { name: "Keep this name" });
      await expect(keep).toBeVisible();
      await keep.click();
      await expect(page.getByText("Names are permanent — this one is yours.")).toBeVisible();

      // The daily reminder switch flips and stays flipped after a reload.
      const reminder = page.getByRole("button", { name: /^Daily reminder email: (on|off)\./ });
      const before = (await reminder.getAttribute("aria-label"))!.includes(": on.");
      await reminder.click();
      const flipped = before ? /: off\./ : /: on\./;
      await expect(reminder).toHaveAttribute("aria-label", flipped);
      await page.reload();
      await expect(page.getByRole("button", { name: /^Daily reminder email/ })).toHaveAttribute("aria-label", flipped);

      // Delete account, as a player would.
      await page.getByRole("button", { name: "Delete account", exact: true }).click();
      const confirm = page.getByRole("dialog");
      await expect(confirm).toContainText("Delete your account?");
      await confirm.getByRole("button", { name: "Delete account", exact: true }).click();
      await expect(page).toHaveURL(/\/$/);
      deleted = true;
      // Signed out: the account API now refuses.
      expect((await context.request.get("/api/account/stats")).status()).toBe(401);
    } finally {
      if (!deleted) await deleteAccount(context.request, baseURL!).catch(() => {});
    }
  });

  // Email codes (T-0577): magic links retired. A returning player asks for a
  // code on /sign-in and types it in. The dev key on the request makes the
  // server hand the code back (never outside development), so no mailbox.
  test("signing in with an email code", async ({ page, context, baseURL }) => {
    const email = testEmail("code");
    await signIn(context, baseURL!, email);
    await context.clearCookies();
    let code = "";
    await page.route("**/api/sign-in/request", async (route) => {
      const res = await route.fetch({ headers: { ...route.request().headers(), "x-dev-key": process.env.DEV_LOGIN_KEY ?? "" } });
      code = ((await res.json()) as { devCode?: string }).devCode ?? "";
      await route.fulfill({ response: res, json: { ok: true } });
    });
    try {
      await page.goto("/sign-in?next=/account");
      await page.getByLabel(/email/i).first().fill(email);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Send code" }).click();
      await expect(page.getByText("Check your email")).toBeVisible();
      await expect(page.getByText(/send a new code in 0:\d\d/)).toBeVisible();
      expect(code).toMatch(/^\d{6}$/);
      await page.getByLabel("Code").fill(code);
      await expect(page).toHaveURL(/\/account$/);
      await expect(page.getByText("Verified", { exact: true })).toBeVisible();
      expect((await context.request.get("/api/account/stats")).status()).toBe(200);
    } finally {
      await deleteAccount(context.request, baseURL!).catch(() => {});
    }
  });
});
