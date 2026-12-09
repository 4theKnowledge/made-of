import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { getActiveDaily } from "@/combine/daily-config-db";
import { getDailyPayload } from "@/combine/daily-schedule-db";
import { isClosedDay, isFutureDay } from "@/combine/daily-window";
import { pictogramDataUri } from "@/pictograms/static-svg";
import type { Tier } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PNG of a day's daily find list: the core grid, then the bonus row
 * (T-0430). Used in reminder emails, where SVG doesn't render.
 *
 * Served at /combine/daily-card/<YYYY-MM-DD>.png. Days that haven't
 * started in any time zone 404 (T-0436),
 * so future dailies can't be fetched early. Items to find are already
 * shown on the Start sheet; the recipe path never appears here.
 */

const WIDTH = 1080;
const PAD = 48;
const COLS = 6;
const GAP = 20;
const TILE = Math.floor((WIDTH - PAD * 2 - GAP * (COLS - 1)) / COLS);
const LABEL_H = 46;
const ROW_H = TILE + LABEL_H;

const BG = "#F2F3EF";
const INK = "#111417";
const MUTED = "#4A4F55";
const FILL: Record<Tier, string> = {
  F: "#C9B8F5",
  N: "#B5DDA4",
  M: "#F5C96B",
  C: "#9ED9D5",
  P: "#F4A38C",
  S: "#A9B8E8",
};

interface CardItem {
  id: string;
  name: string;
  tier: Tier;
  symbol: string | null;
  svg: string | null;
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=300" } });
}

function Tile({ it }: { it: CardItem }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: TILE }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: TILE,
          height: TILE,
          background: FILL[it.tier] ?? "#fff",
          border: `5px solid ${INK}`,
          borderRadius: 10,
        }}
      >
        {it.symbol ? (
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, color: INK }}>{it.symbol}</div>
        ) : it.svg ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pictogramDataUri(it.svg, 128)} width={TILE - 44} height={TILE - 44} alt="" />
        ) : null}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          marginTop: 10,
          width: TILE + GAP - 4,
          fontSize: 22,
          fontWeight: 600,
          color: INK,
          textAlign: "center",
          lineHeight: 1.15,
          overflow: "hidden",
        }}
      >
        {it.name.length > 18 ? `${it.name.slice(0, 17)}…` : it.name}
      </div>
    </div>
  );
}

function Grid({ items }: { items: CardItem[] }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: GAP, rowGap: GAP }}>
      {items.map((it) => (
        <Tile key={it.id} it={it} />
      ))}
    </div>
  );
}

function rowsFor(n: number) {
  return Math.max(1, Math.ceil(n / COLS));
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ day: string }> }) {
  if (process.env.COMBINE_DAILY_ENABLED === "0") return notFound();
  const { day: raw } = await ctx.params;
  const day = raw.replace(/\.png$/, "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return notFound();
  if (isFutureDay(day)) return notFound();

  const active = await getActiveDaily();
  if (!active) return notFound();
  const payload = await getDailyPayload(active.themeCode, day);
  if (!payload || payload.manifest.length === 0) return notFound();

  const live = await getLiveSnapshot();
  const toItem = (id: string): CardItem | null => {
    const n = live.snapshot.nodes.get(id);
    if (!n) return null;
    return {
      id,
      name: n.name,
      tier: n.tier,
      symbol: n.symbol,
      svg: n.pictogram ?? live.kindPictograms.get(n.kind) ?? null,
    };
  };
  const core = payload.manifest.map(toItem).filter((x): x is CardItem => x != null);
  const bonus = (payload.bonus ?? []).map(toItem).filter((x): x is CardItem => x != null);
  if (core.length === 0) return notFound();

  const headH = 64;
  const sectionLabelH = 44;
  const height =
    PAD +
    headH +
    sectionLabelH +
    rowsFor(core.length) * ROW_H +
    (rowsFor(core.length) - 1) * GAP +
    (bonus.length
      ? 28 + sectionLabelH + rowsFor(bonus.length) * ROW_H + (rowsFor(bonus.length) - 1) * GAP
      : 0) +
    PAD;

  const label = (text: string) => (
    <div
      style={{
        display: "flex",
        height: sectionLabelH,
        alignItems: "flex-end",
        paddingBottom: 12,
        fontSize: 20,
        letterSpacing: 2,
        textTransform: "uppercase",
        color: MUTED,
      }}
    >
      {text}
    </div>
  );

  const res = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          padding: PAD,
          background: BG,
          color: INK,
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 16, height: headH }}>
          <div style={{ display: "flex", fontSize: 40, fontWeight: 800, letterSpacing: "-0.02em" }}>Made Of</div>
          <div style={{ display: "flex", fontSize: 24, color: MUTED }}>Daily Combine · {day}</div>
        </div>
        {label(`Find all ${core.length}`)}
        <Grid items={core} />
        {bonus.length > 0 && <div style={{ display: "flex", height: 28 }} />}
        {bonus.length > 0 && label("Bonus · optional")}
        {bonus.length > 0 && <Grid items={bonus} />}
      </div>
    ),
    { width: WIDTH, height },
  );
  // Today's card can change if an admin edits the day; past days can't.
  res.headers.set(
    "cache-control",
    isClosedDay(day) ? "public, max-age=86400, s-maxage=604800" : "public, max-age=600, s-maxage=3600",
  );
  return res;
}
