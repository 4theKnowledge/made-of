import { Header } from "@/components/common/Header";
import { Footer } from "@/components/common/Footer";
import { getLiveSnapshot } from "@/graph/live";
import { linkSchedule, MAX_PAR, MIN_PAR } from "@/graph/link-schedule";
import { LINK_PAUSED } from "@/graph/link-live";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import { Breadcrumb } from "../../Breadcrumb";
import { LinkDailyAdmin } from "./LinkDailyAdmin";

export const dynamic = "force-dynamic";

const DAYS = 14;

/** Link → Daily admin (T-0480): the next two weeks of Link dailies, with
 *  pin, re-roll, set-by-hand and clear for days nobody has open yet. */
export default async function AdminLinkDailyPage() {
  const live = await getLiveSnapshot();
  const from = new Date(Date.parse(`${utcDayKey(new Date())}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const rows = await linkSchedule(live, from, DAYS);
  return (
    <main className="wrap">
      <Header />
      <section className="phero">
        <Breadcrumb trail={[{ label: "Admin", href: "/admin" }, { label: "Link" }, { label: "Daily" }]} />
        <h2>Link · Daily</h2>
        <p style={{ color: "var(--muted)" }}>
          Each day is stored the first time anyone opens it. Until then it shows the generator&rsquo;s
          pick, which can change as the graph changes: pin a day to keep it. Days a player could have
          open are locked. Hand-set pairs need a par of {MIN_PAR}–{MAX_PAR} and can&rsquo;t use hub
          items.
          {LINK_PAUSED ? " Link is paused, so players can't see any of these yet." : ""}
        </p>
      </section>
      <LinkDailyAdmin initialRows={rows} />
      <Footer />
    </main>
  );
}
