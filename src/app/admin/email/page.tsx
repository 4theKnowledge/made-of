import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getSession } from "@/lib/session";
import { TEST_EMAIL_KINDS, TEST_EMAIL_LABELS } from "@/lib/email/test-emails";
import { Breadcrumb } from "../Breadcrumb";
import { EmailTester } from "./EmailTester";

export const dynamic = "force-dynamic";

export default async function AdminEmailPage() {
  const session = await getSession();
  const ownEmail = (session?.user as { email?: string } | undefined)?.email ?? "";
  const kinds = TEST_EMAIL_KINDS.map((k) => ({ kind: k, label: TEST_EMAIL_LABELS[k] }));
  const configured = {
    apiKey: !!process.env.RESEND_API_KEY,
    fromDaily: !!process.env.RESEND_FROM_DAILY,
  };

  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb trail={[{ label: "Admin", href: "/admin" }, { label: "Test emails" }]} />
        <h2>Test emails</h2>
        <p>
          Preview any email the app sends, or send a test copy to an address. Test copies use the real
          template with &ldquo;[Test]&rdquo; in the subject. Their links can&apos;t unsubscribe or sign
          anyone in.
        </p>
      </section>

      <section className="feat">
        <EmailTester kinds={kinds} ownEmail={ownEmail} configured={configured} />
      </section>

      <Footer />
    </main>
  );
}
