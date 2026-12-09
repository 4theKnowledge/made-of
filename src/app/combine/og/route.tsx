import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import {
  parseShareCard,
  pickShareParams,
  shareHeadline,
  shareSquares,
  shareStats,
  shareTitle,
} from "@/combine/share-card";

export const runtime = "nodejs";

const SIZE = { width: 1200, height: 630 };

export async function GET(req: NextRequest) {
  // Same parser as the share page (T-0448). Public in stealth mode: the
  // image is drawn from the query string only.
  const card = parseShareCard(pickShareParams(req.nextUrl.searchParams));
  const title = card ? shareTitle(card) : "Combine";
  const headline = card ? shareHeadline(card) : "What is everything made of?";
  const stats = card ? shareStats(card) : [];
  const squares = card ? shareSquares(card) : [];
  // Fit the row inside the 1040px content width (18px gaps).
  const n = Math.max(1, squares.length);
  const sq = Math.max(24, Math.min(112, Math.floor((1040 - 18 * (n - 1)) / n)));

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
          color: "#111417",
          fontFamily: "sans-serif",
        }}
      >
        {/* Brand strip */}
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: 16,
            fontWeight: 800,
          }}
        >
          <div style={{ fontSize: 42, letterSpacing: "-0.02em" }}>Made Of</div>
          <div style={{ fontSize: 20, color: "#4A4F55" }}>{title}</div>
        </div>

        {/* Squares: the daily core list, or chapters for endless */}
        {squares.length ? (
          <div style={{ display: "flex", gap: 18, marginTop: 52 }}>
            {squares.map((on, k) => (
              <div
                key={k}
                style={{
                  width: sq,
                  height: sq,
                  background: on ? "#B5DDA4" : "#E6E7E2",
                  border: "6px solid #111417",
                  borderRadius: 10,
                  boxShadow: on ? "8px 8px 0 #111417" : "none",
                }}
              />
            ))}
          </div>
        ) : null}

        {/* Headline */}
        <div
          style={{
            marginTop: squares.length ? 44 : 84,
            fontSize: 96,
            fontWeight: 800,
            letterSpacing: "-0.03em",
            lineHeight: 1,
          }}
        >
          {headline}
        </div>

        {/* Stats row */}
        <div
          style={{
            marginTop: "auto",
            display: "flex",
            flexWrap: "wrap",
            rowGap: 12,
            columnGap: 36,
            fontSize: 28,
            fontWeight: 600,
            color: "#111417",
          }}
        >
          {stats.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>

        {/* Footer */}
        <div
          style={{
            marginTop: 24,
            fontSize: 24,
            color: "#4A4F55",
            fontWeight: 600,
          }}
        >
          madeof.app · Can you beat it?
        </div>
      </div>
    ),
    SIZE,
  );
  // The query string makes each daily result unique, so a long immutable
  // cache is safe. This keeps iMessage's link-preview fetch inside its
  // short budget — a cold @vercel/og render otherwise drops the preview.
  response.headers.set(
    "Cache-Control",
    "public, max-age=31536000, s-maxage=31536000, immutable",
  );
  return response;
}
