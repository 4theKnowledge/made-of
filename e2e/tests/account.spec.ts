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
});
