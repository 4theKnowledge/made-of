import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import {
  linkShareHeadline,
  linkShareRoute,
  linkShareStats,
  linkShareTitle,
  parseLinkShareCard,
} from "@made-of/core/link/share-card";

export const runtime = "nodejs";

const SIZE = { width: 1200, height: 630 };
const FILL = { closer: "#B5DDA4", same: "#F5C96B", further: "#F4A38C" } as const;

/** Preview image for a shared Link result (T-0474). Public in the private
 *  beta: drawn from the query string only. */
export async function GET(req: NextRequest) {
  const card = parseLinkShareCard(req.nextUrl.searchParams);
  const title = card ? linkShareTitle(card) : "Link";
  const route = card ? linkShareRoute(card) : "Link two things, one step at a time";
  const headline = card ? linkShareHeadline(card) : "";
  const stats = card ? linkShareStats(card) : [];
  const squares = card?.squares ?? [];
  // Fit the row inside the 1040px content width (14px gaps).
  const n = Math.max(1, squares.length);
  const sq = Math.max(20, Math.min(72, Math.floor((1040 - 14 * (n - 1)) / n)));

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
        <div style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
          <div style={{ fontSize: 42, letterSpacing: "-0.02em" }}>Made Of</div>
          <div style={{ fontSize: 20, color: "#4A4F55" }}>{title}</div>
        </div>
        <div style={{ marginTop: 28, fontSize: 40, letterSpacing: "-0.015em" }}>{route}</div>
        {squares.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 28 }}>
            {squares.map((d, k) => (
              <div
                key={k}
                style={{
                  width: sq,
                  height: sq,
                  background: FILL[d],
                  border: "5px solid #111417",
                  borderRadius: 8,
                }}
              />
            ))}
          </div>
        ) : null}
        {headline ? (
          <div
            style={{ marginTop: 28, fontSize: 80, letterSpacing: "-0.03em", lineHeight: 1 }}
          >
            {headline}
          </div>
        ) : null}
        <div
          style={{
            marginTop: "auto",
            display: "flex",
            rowGap: 12,
            columnGap: 36,
            fontSize: 28,
          }}
        >
          {stats.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div style={{ marginTop: 20, fontSize: 24, color: "#4A4F55" }}>
          madeof.app · Can you beat it?
        </div>
      </div>
    ),
    SIZE,
  );
  // The query makes each result unique, so a long immutable cache is safe
  // and keeps the preview fetch inside iMessage's short budget.
  response.headers.set("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable");
  return response;
}
