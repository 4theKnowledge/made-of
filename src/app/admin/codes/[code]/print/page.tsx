import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { getDb, schema } from "@/db/client";
import { normalizeCode } from "@/lib/invites";
import { siteBase } from "@/lib/notifications/urls";
import { PrintControls } from "./PrintControls";

export const dynamic = "force-dynamic";

const COPY_OPTIONS = new Set([1, 2, 4, 6, 8]);

/**
 * Printable QR card for an invite code (T-0449). The QR opens
 * `/sign-in?invite=<code>`, which prefills the invite field. Gated by the
 * admin layout. Colours are fixed (not theme vars) so the printout is
 * black-on-white even when the admin is in dark mode.
 */
export default async function PrintInviteQr({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ copies?: string }>;
}) {
  const { code: raw } = await params;
  const { copies: copiesRaw } = await searchParams;
  const code = normalizeCode(decodeURIComponent(raw));
  const copies = COPY_OPTIONS.has(Number(copiesRaw)) ? Number(copiesRaw) : 1;

  const [row] = await getDb()
    .select()
    .from(schema.codes)
    .where(and(eq(schema.codes.code, code), eq(schema.codes.kind, "invite")))
    .limit(1);
  if (!row) return notFound();

  const url = `${siteBase()}/sign-in?invite=${encodeURIComponent(row.code)}`;
  const svg = await QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    color: { dark: "#111417", light: "#ffffff" },
  });
  const displayUrl = url.replace(/^https?:\/\//, "");

  const spent = row.maxUses != null && row.uses >= row.maxUses;
  const expired = row.expiresAt != null && row.expiresAt.getTime() < Date.now();
  const singleUseSheet = row.maxUses != null && row.maxUses < copies;

  return (
    <main className="qr-sheet-page">
      <style>{`
        .qr-sheet-page{max-width:900px;margin:0 auto;padding:24px;color:#111417;background:#fff;min-height:100vh}
        .qr-head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:16px}
        .qr-warn{color:#9A6A08;font-size:14px;margin:0 0 12px}
        .qr-grid{display:grid;grid-template-columns:repeat(${copies === 1 ? 1 : 2},1fr);gap:16px}
        .qr-card{border:2px dashed #B9BCB4;border-radius:12px;padding:20px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;break-inside:avoid;page-break-inside:avoid}
        .qr-card h1{font-family:var(--display);font-size:${copies === 1 ? 40 : 24}px;margin:0}
        .qr-card p{margin:0;font-size:${copies === 1 ? 18 : 13}px}
        .qr-card .qr{width:${copies === 1 ? 320 : copies <= 4 ? 200 : 150}px}
        .qr-card .qr svg{width:100%;height:auto;display:block}
        .qr-card code{font-family:var(--mono);font-size:${copies === 1 ? 22 : 15}px;font-weight:700;letter-spacing:.04em}
        .qr-card .qr-url{font-family:var(--mono);font-size:${copies === 1 ? 13 : 10}px;color:#4A4F55;word-break:break-all}
        @media print{
          .qr-head,.qr-warn{display:none}
          .qr-sheet-page{padding:0;max-width:none}
          @page{margin:12mm}
        }
      `}</style>
      <div className="qr-head">
        <Link href="/admin/codes">← Codes</Link>
        <PrintControls copies={copies} />
      </div>
      {(spent || expired) && (
        <p className="qr-warn">
          This code is {spent ? "used up" : "expired"}. New sign-ups with it
          will be refused while invites are required.
        </p>
      )}
      {singleUseSheet && !spent && (
        <p className="qr-warn">
          This code allows {row.maxUses} use{row.maxUses === 1 ? "" : "s"}, but
          you&apos;re printing {copies} cards. Mint an unlimited code for
          printed cards.
        </p>
      )}
      <div className="qr-grid">
        {Array.from({ length: copies }, (_, i) => (
          <div className="qr-card" key={i}>
            <h1>Play Made Of</h1>
            <p>Scan to join the playtest.</p>
            <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
            <p>
              Invite code <code>{row.code}</code>
            </p>
            <span className="qr-url">{displayUrl}</span>
          </div>
        ))}
      </div>
    </main>
  );
}
