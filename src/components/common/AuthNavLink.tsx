"use client";

import Link from "next/link";
import { useSession } from "@/lib/auth-client";

/**
 * Client-side auth link in the header. Rendered as a Link stub during SSR so
 * static pages can prerender, then hydrated with the real session on the
 * client. Avoids forcing every page that imports Header to be dynamic.
 */
export function AuthNavLink({ className }: { className?: string } = {}) {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return (
      <Link
        href="/sign-in"
        className={className}
        aria-hidden="true"
        style={{ visibility: "hidden" }}
      >
        Sign in
      </Link>
    );
  }

  if (session) {
    const role = (session.user as { role?: string }).role;
    return (
      <>
        {role === "admin" && (
          <Link href="/admin" className={className}>
            Admin
          </Link>
        )}
        <Link
          href="/account"
          className={className}
          title={session.user.email}
        >
          Account
        </Link>
      </>
    );
  }
  return (
    <Link href="/sign-in" className={className}>
      Sign in
    </Link>
  );
}
