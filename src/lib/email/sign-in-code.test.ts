import { describe, expect, it } from "vitest";
import { renderMagicLink } from "./magic-link";
import { renderSignInCode, SIGN_IN_CODE_TTL_SEC } from "./sign-in-code";

describe("sign-in code email (T-0577)", () => {
  it("leads the subject with the code and states the real expiry", () => {
    const mail = renderSignInCode("482913");
    expect(mail.subject).toBe("482913 is your Made Of sign-in code");
    expect(mail.text).toContain("482913");
    expect(mail.html).toContain("482913");
    expect(mail.text).toContain(`${SIGN_IN_CODE_TTL_SEC / 60} minutes`);
    expect(mail.html).not.toContain("${");
  });

  it("leaves the magic link email intact after the shared shell", () => {
    const mail = renderMagicLink("https://example.test/verify?token=abc");
    expect(mail.html).toContain('href="https://example.test/verify?token=abc"');
    expect(mail.html).toContain("Here&rsquo;s your sign-in link.");
    expect(mail.html).toContain("<title>Sign in to Made Of</title>");
    expect(mail.html).toContain("the link won&rsquo;t do anything until it&rsquo;s clicked.");
    expect(mail.html).not.toContain("${");
  });
});
