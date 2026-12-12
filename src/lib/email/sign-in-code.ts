/**
 * The sign-in code email (T-0577): Better Auth's emailOTP plugin, the app's
 * way in and everyone's recovery path. Shared by the sender in
 * src/lib/auth.ts and the admin test-email page. Same shell as the magic
 * link (./magic-link.ts).
 *
 * The code leads the subject line: iOS offers it above the keyboard from
 * Mail ("From Mail"), and a lock-screen glance is enough to type it.
 */

import { SIGN_IN_CODE_TTL_SEC } from "@made-of/contract/sign-in";
import type { RenderedEmail } from "@/lib/notifications/daily-email";
import { EMAIL_STYLE, signInEmailShell } from "./magic-link";

export { SIGN_IN_CODE_ATTEMPTS, SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_TTL_SEC } from "@made-of/contract/sign-in";

const minutes = SIGN_IN_CODE_TTL_SEC / 60;

export function signInCodeSubject(code: string): string {
  return `${code} is your Made Of sign-in code`;
}

export function renderSignInCode(code: string): RenderedEmail {
  const { ink, display, mono, muted, line, bg } = EMAIL_STYLE;
  return {
    subject: signInCodeSubject(code),
    text: [
      "Made Of — Discover what the universe is made of.",
      "",
      `Your sign-in code is ${code}`,
      "",
      `Type it into Made Of to sign in. It works once, for ${minutes} minutes.`,
      "",
      "Didn't ask for this? You can ignore the email — nobody can sign in without the code.",
      "",
      "madeof.app",
    ].join("\n"),
    html: signInEmailShell({
      title: "Your Made Of sign-in code",
      preheader: `Your sign-in code is ${code}. It works for ${minutes} minutes.`,
      eyebrow: "Sign in",
      heading: "Here&rsquo;s your sign-in code.",
      bodyHtml: `<p style="margin:0 0 24px 0;font-family:${display};font-size:15px;line-height:1.5;color:${ink};">Type it into Made Of to sign in. It works once, for ${minutes} minutes.</p>
                <div style="display:inline-block;margin:0 0 8px 0;padding:14px 22px;background:${bg};border:1.5px solid ${ink};border-radius:4px;font-family:${mono};font-weight:500;font-size:32px;letter-spacing:0.3em;color:${ink};">${code}</div>
                <div style="font-family:${mono};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:${muted};margin:12px 0 0 0;border-top:1px solid ${line};padding-top:12px;">Your sign-in code</div>`,
      footnote:
        "Didn&rsquo;t ask for this? You can safely ignore the email &mdash; nobody can sign in without the code.",
    }),
  };
}
