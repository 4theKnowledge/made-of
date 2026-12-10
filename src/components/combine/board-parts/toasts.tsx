import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Pictogram } from "@/pictograms/Pictogram";
import type { HintResult } from "@/combine/hint";
import type { ThemeBundle } from "@/combine/types";
import type { ReactionState } from "@/combine/useReactions";
import { cap } from "@made-of/core/taxonomy";
import { fillVar } from "@/components/combine/board-parts/util";
import { ReactionButtons } from "@/components/combine/board-parts/ReactionButtons";

/** Most toasts shown at once; the rest wait in their parent state. */
const MAX_VISIBLE_TOASTS = 3;

/**
 * One host for every board toast (T-0486). Toasts used to share one
 * absolute slot over the board, so two firing together (chapter-up and
 * discovery on the same move) covered each other. Here they stack in a
 * column centred on screen, scrolling past half the screen height.
 *
 * Pass toasts as children in priority order (top first); falsy children
 * are skipped. The host ignores pointer events so the board stays
 * playable around it; the toasts themselves still take taps.
 */
export function ToastStack({ children }: { children: React.ReactNode }) {
  // Portal only after mount so server and first client render match.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const toasts = React.Children.toArray(children).slice(0, MAX_VISIBLE_TOASTS);
  if (!mounted || toasts.length === 0) return null;
  return createPortal(
    <div className="cbtoasts">
      <div className="cbtoasts-col">{toasts}</div>
    </div>,
    document.body,
  );
}

export function AgePromoToast({
  ageName,
  onDismiss,
}: {
  ageName: string;
  onDismiss: () => void;
}) {
  return (
    <div className="cbdisc cbagepromo" role="status" onClick={onDismiss}>
      <div className="cbagebody">
        <span className="k">New content · tap to close</span>
        <b>Chapter {ageName} has emerged</b>
        <p>New items are in the pool since you last played.</p>
      </div>
    </div>
  );
}

/** Daily core/bonus moments (T-0383): "core complete, bonus left" and
 *  "bonus item found". Same look as the age-promo toast. */
export function DailyNoticeToast({
  notice,
  onDismiss,
}: {
  notice: { title: string; body: string; kicker?: string };
  onDismiss: () => void;
}) {
  return (
    <div className="cbdisc cbagepromo" role="status" onClick={onDismiss}>
      <div className="cbagebody">
        <span className="k">{notice.kicker ?? "Daily"} · tap to close</span>
        <b>{notice.title}</b>
        <p>{notice.body}</p>
      </div>
    </div>
  );
}

export function ChapterToast({
  toast,
  levels = false,
  bundle: _bundle,
  onDismiss,
}: {
  /** Endless with missions (T-0458): chapters are levels. */
  levels?: boolean;
  toast: {
    chapter: number;
    sample: string[];
    grants: { mv: number; swap: number; clear: number; hint: number; shore: number; pluck: number; pull?: number };
  };
  bundle: ThemeBundle;
  onDismiss: () => void;
}) {
  const grantBits = [
    toast.grants.mv > 0 ? `${toast.grants.mv} move` : null,
    toast.grants.swap > 0 ? `${toast.grants.swap} swap` : null,
    toast.grants.clear > 0 ? `${toast.grants.clear} clear` : null,
    toast.grants.hint > 0 ? `${toast.grants.hint} hint` : null,
    toast.grants.shore > 0 ? `${toast.grants.shore} shore` : null,
    toast.grants.pluck > 0 ? `${toast.grants.pluck} pluck` : null,
    (toast.grants.pull ?? 0) > 0 ? `${toast.grants.pull} pull` : null,
  ].filter(Boolean) as string[];
  return (
    <div
      className="cbdisc cbagetoast cbagebig"
      role="status"
      onClick={onDismiss}
    >
      <span className="cbagesweep" aria-hidden="true" />
      <div className="cbagebody">
        <span className="k">{levels ? "Level up" : "New chapter"} · tap to close</span>
        <b>{levels ? "Level" : "Chapter"} {toast.chapter + 1}</b>
        <p>
          {levels
            ? "Three missions done. Your hold has grown."
            : "New tiles will start turning up in your tray. Keep discovering."}
        </p>
        {grantBits.length > 0 && (
          <p className="cbagegrants">Replenished: +{grantBits.join(", +")}.</p>
        )}
      </div>
    </div>
  );
}

export function HintToast({
  hint,
  bundle,
  onDismiss,
}: {
  hint: HintResult;
  bundle: ThemeBundle;
  onDismiss: () => void;
}) {
  const item = bundle.items.get(hint.out);
  if (!item) return null;
  const using = hint.using ? bundle.items.get(hint.using) : null;
  const headline =
    hint.kind === "ready"
      ? using
        ? `Drop ${cap(using.name)} on the board — it combines now.`
        : "A combination is ready on the board."
      : hint.kind === "one-move"
        ? using
          ? `Place ${cap(using.name)} next to its match.`
          : "One placement completes a combination."
        : "Nothing fits right now. Try this:";
  const footer =
    hint.kind === "teach"
      ? "Keep the pieces you have, and watch your tray for the rest."
      : "Tap to close.";
  return (
    <div className="cbdisc" role="status" onClick={onDismiss}>
      <Pictogram
        name={item.name}
        tier={item.tier}
        kind={item.kind}
        symbol={item.symbol}
      />
      <div>
        <span className="k">Hint · tap to close</span>
        <b>{headline}</b>
        <div className="cbchip cbchip-sm cbchip-ghost">
          {hint.recipe.map((pid, k) => {
            const p = bundle.items.get(pid);
            if (!p) return null;
            return (
              <React.Fragment key={k}>
                {k > 0 && <i>+</i>}
                <span>
                  <Pictogram
                    name={p.name}
                    tier={p.tier}
                    kind={p.kind}
                    symbol={p.symbol}
                  />
                  {cap(p.name)}
                </span>
              </React.Fragment>
            );
          })}
          <i>=</i>
          <span>
            <Pictogram
              name={item.name}
              tier={item.tier}
              kind={item.kind}
              symbol={item.symbol}
            />
            {cap(item.name)}
          </span>
        </div>
        <p>{footer}</p>
      </div>
    </div>
  );
}

export function DiscoveryToast({
  discovery,
  bundle,
  onDismiss,
  onReport,
  reaction,
  onReact,
  authed,
}: {
  discovery: {
    out: string;
    recipe: string[];
    firstLifetime: boolean;
    /** Recipe row id for the variant the player made. Optional so
     *  mid-game saves that predate the id-carrying event shape still
     *  render the toast — just without reaction buttons. */
    recipeId?: string;
  };
  bundle: ThemeBundle;
  onDismiss: () => void;
  /** Open feedback sheet seeded with this recipe. Hidden when absent. */
  onReport?: () => void;
  /** The player's reaction state for this recipe (if available). */
  reaction?: ReactionState;
  /** Fired when the player taps a thumb. Parent owns the write. */
  onReact?: (value: -1 | 0 | 1) => void;
  /** Signed-in flag so the thumbs can degrade to sign-in prompts. */
  authed?: boolean;
}) {
  const item = bundle.items.get(discovery.out);
  if (!item) return null;
  return (
    <div
      className={`cbdisc${discovery.firstLifetime ? " cbfirst" : ""}`}
      role="status"
      data-tour="discovery"
      onClick={onDismiss}
      style={fillVar(item)}
    >
      <span className="cbdisc-pic">
        <Pictogram
          name={item.name}
          tier={item.tier}
          kind={item.kind}
          symbol={item.symbol}
        />
      </span>
      <div>
        <span className="k">
          {discovery.firstLifetime
            ? "First time! · tap to close"
            : "New discovery · tap to close"}
        </span>
        <b>{cap(item.name)}</b>
        <div className="cbchip cbchip-sm cbchip-ghost">
          {discovery.recipe.map((pid, k) => {
            const p = bundle.items.get(pid);
            if (!p) return null;
            return (
              <React.Fragment key={k}>
                {k > 0 && <i>+</i>}
                <span>
                  <Pictogram
                    name={p.name}
                    tier={p.tier}
                    kind={p.kind}
                    symbol={p.symbol}
                  />
                  {cap(p.name)}
                </span>
              </React.Fragment>
            );
          })}
          <i>=</i>
          <span>
            <Pictogram
              name={item.name}
              tier={item.tier}
              kind={item.kind}
              symbol={item.symbol}
            />
            {cap(item.name)}
          </span>
        </div>
        {item.fact && <p>{item.fact}</p>}
        {discovery.recipeId && onReact ? (
          <div className="cbdisc-react" onClick={(e) => e.stopPropagation()}>
            <ReactionButtons
              target="recipe"
              state={reaction}
              onVote={(value) => onReact(value)}
              onReport={onReport}
              authed={!!authed}
              size="xs"
            />
          </div>
        ) : (
          onReport && (
            <button
              type="button"
              className="cbdisc-report"
              onClick={(e) => {
                e.stopPropagation();
                onReport();
              }}
              aria-label="Report this recipe"
              title="Report this recipe"
            >
              Report this recipe
            </button>
          )
        )}
      </div>
    </div>
  );
}
