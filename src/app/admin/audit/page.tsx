import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { listAdminAudit } from "@/lib/admin-audit";
import { Breadcrumb } from "../Breadcrumb";
import { AuditLog } from "./AuditLog";

export const dynamic = "force-dynamic";

/** The admin audit log (T-0603, runbook Phase 4b step 3): every admin
 *  write, newest first, from the web admin and the app. */
export default async function AdminAuditPage() {
  const first = await listAdminAudit({ before: null, limit: 100 });
  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb trail={[{ label: "Admin", href: "/admin" }, { label: "Audit log" }]} />
        <h2>Audit log</h2>
        <p>
          Every admin change, from the website and the app: who, what and when,
          and the status it ended with. Request bodies are never kept. A{" "}
          <code>403</code> on an app change means it was refused for a stale
          Face ID or passcode check.
        </p>
      </section>

      <section className="feat" style={{ padding: 0 }}>
        <AuditLog initial={first.entries} initialNext={first.nextBefore} />
      </section>

      <Footer />
    </main>
  );
}
