import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { pictogramDataUri } from "@/pictograms/static-svg";
import { cap } from "@made-of/core/taxonomy";
import {
  parseShareCard,
  pickShareParams,
  shareHeadline,
  shareSquares,
  shareStars,
  shareStats,
  shareTitle,
} from "@made-of/core/combine/share-card";

export const runtime = "nodejs";

const SIZE = { width: 1200, height: 630 };
const INK = "#111417";
const MUTED = "#4A4F55";
const TIER_FILL: Record<string, string> = {
  F: "#C9B8F5",
  N: "#B5DDA4",
  M: "#F5C96B",
  C: "#9ED9D5",
  P: "#F4A38C",
  S: "#A9B8E8",
};
const TILE = 260;

interface BestTile {
  name: string;
  tier: string;
  symbol: string | null;
  svg: string | null;
}

/** The best item's tile (T-0484). Live items only: the live snapshot
 *  never holds drafts, so a shared slug can't surface unpublished work.
 *  Any failure just drops the tile. */
async function bestTile(slug: string): Promise<BestTile | null> {
  if (!slug) return null;
  try {
    const live = await getLiveSnapshot();
    const n = live.snapshot.bySlug.get(slug);
    if (!n) return null;
    return {
      name: cap(n.name),
      tier: n.tier,
      symbol: n.symbol,
      svg: n.pictogram ?? live.kindPictograms.get(n.kind) ?? null,
    };
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  // Same parser as the share page (T-0448). Public in stealth mode: the
  // card is drawn from the query string, plus public live-item art.
  const card = parseShareCard(pickShareParams(req.nextUrl.searchParams));
  const title = card ? shareTitle(card) : "Combine";
  const headline = card ? shareHeadline(card) : "What is everything made of?";
  const squares = card ? shareSquares(card) : [];
  const stars = card ? shareStars(card) : [];
  const tile = card ? await bestTile(card.bestSlug) : null;
  // The tile already names the best item.
  const stats = card ? shareStats(card).filter((t) => !(tile && t.startsWith("best: "))) : [];
  // Fit squares + stars inside the 1040px content width (18px gaps, a
  // wider gap before the stars).
  const n = Math.max(1, squares.length + stars.length);
  const sq = Math.max(24, Math.min(112, Math.floor((1040 - 18 * (n - 1) - (stars.length ? 24 : 0)) / n)));
  const headSize = tile ? 84 : 96;

  const response = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          padding: "64px 80px",
          background: "#F2F3EF",
          color: INK,
          fontFamily: "sans-serif",
        }}
      >
        {/* Brand strip */}
        <div style={{ display: "flex", alignItems: "baseline", gap: 16, fontWeight: 800 }}>
          <div style={{ fontSize: 42, letterSpacing: "-0.02em" }}>Made Of</div>
          <div style={{ fontSize: 20, color: MUTED }}>{title}</div>
        </div>

        <div style={{ display: "flex", flex: 1, gap: 56, alignItems: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            {/* Squares: the daily core list, or chapters for old endless */}
            {squares.length ? (
              <div style={{ display: "flex", gap: 18, marginBottom: 40 }}>
                {squares.map((on, k) => (
                  <div
                    key={k}
                    style={{
                      width: sq,
                      height: sq,
                      background: on ? "#B5DDA4" : "#E6E7E2",
                      border: `6px solid ${INK}`,
                      borderRadius: 10,
                      boxShadow: on ? `8px 8px 0 ${INK}` : "none",
                    }}
                  />
                ))}
                {stars.map((on, k) => (
                  <svg
                    key={`s${k}`}
                    width={sq}
                    height={sq}
                    viewBox="1 1 22 22"
                    style={{ marginLeft: k === 0 ? 24 : 0 }}
                  >
                    <path
                      d="M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5 1.4-7.1-5.3-5 7.2-.9z"
                      fill={on ? "#F5C96B" : "#E6E7E2"}
                      stroke={INK}
                      strokeWidth={1.6}
                      strokeLinejoin="round"
                    />
                  </svg>
                ))}
              </div>
            ) : null}

            {/* Headline */}
            <div
              style={{
                display: "flex",
                fontSize: headSize,
                fontWeight: 800,
                letterSpacing: "-0.03em",
                lineHeight: 1.05,
              }}
            >
              {headline}
            </div>

            {/* Stats */}
            <div
              style={{
                marginTop: 28,
                display: "flex",
                flexWrap: "wrap",
                rowGap: 10,
                columnGap: 32,
                fontSize: 28,
                fontWeight: 600,
                color: INK,
              }}
            >
              {stats.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          </div>

          {tile ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: TILE + 20 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: TILE,
                  height: TILE,
                  background: TIER_FILL[tile.tier] ?? "#fff",
                  border: `8px solid ${INK}`,
                  borderRadius: 18,
                  boxShadow: `12px 12px 0 ${INK}`,
                }}
              >
                {tile.symbol ? (
                  <div style={{ display: "flex", fontSize: 120, fontWeight: 800, color: INK }}>{tile.symbol}</div>
                ) : tile.svg ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={pictogramDataUri(tile.svg, 192)} width={TILE - 80} height={TILE - 80} alt="" />
                ) : null}
              </div>
              <div style={{ display: "flex", marginTop: 26, fontSize: 22, fontWeight: 700, color: MUTED }}>
                BEST MAKE
              </div>
              <div style={{ display: "flex", marginTop: 4, fontSize: 30, fontWeight: 800, textAlign: "center" }}>
                {tile.name.length > 20 ? `${tile.name.slice(0, 19)}…` : tile.name}
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", fontSize: 24, color: MUTED, fontWeight: 600 }}>
          madeof.app · Can you beat it?
        </div>
      </div>
    ),
    SIZE,
  );
  // The query string makes each result unique, so a long immutable cache
  // is safe. This keeps iMessage's link-preview fetch inside its short
  // budget — a cold @vercel/og render otherwise drops the preview.
  response.headers.set("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable");
  return response;
}
