import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { invitesRequired } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { safeNext } from "@/lib/safe-next";
import { SignInForm } from "./SignInForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in · Made Of",
  description: "Sign in to Made Of to save your progress.",
  alternates: { canonical: "/sign-in" },
  robots: { index: false },
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  // Where to land after signing in, e.g. the game a shared result
  // pointed at (T-0448). Same-site paths only.
  const next = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const session = await getSession();
  if (session) redirect(next);

  const stealth = process.env.STEALTH_MODE === "1";

  return (
    <main className="wrap">
      <Header />
      <div className="pricing">
        <section className="phero">
          <span className="eyebrow">{stealth ? "Private beta" : "Sign in"}</span>
          <h2>
            {stealth
              ? "Made Of is in private beta."
              : "No password. Just an email."}
          </h2>
          <p>
            {stealth
              ? "Sign in with your invited email to continue. We'll send a one-time code — no password."
              : "Enter your email and we'll send you a code to sign in. Signing in lets you save your Combine collection, personal bests and pinned items across devices."}
          </p>
        </section>
        <section className="feat">
          <SignInForm inviteRequired={invitesRequired()} next={next} />
          <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 16 }}>
            By continuing you confirm you are 13 or older and agree to our{" "}
            <Link href="/terms">Terms</Link> and{" "}
            <Link href="/privacy">Privacy</Link>.
          </p>
        </section>
      </div>
      <Footer />
    </main>
  );
}
