"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { DailyPayload } from "@/combine/daily-schedule";

interface PoolMember {
  id: string;
  name: string;
}

interface SaveResponse {
  ok?: boolean;
  payload?: DailyPayload;
  turnsToSolve?: number | null;
  error?: string;
  message?: string;
  invalid?: string[];
  pin?: string;
  manifest?: string[];
  unreachable?: string[];
}

type ManifestMode = "solver" | "explicit";

/** Edit one scheduled day (today or later), or fill a missing day.
 *  Saves via `PUT /api/admin/combine/daily/[day]`: either the solver
 *  reruns (with this day's extra pins, or a reroll salt) or a hand-picked
 *  core + bonus list is saved as-is.
 *
 *  `manifestPoolMembers` comes from the parent so this doesn't re-fetch
 *  on every open; `null` means not loaded yet. */
export function EditDayModal({
  day,
  isToday,
  currentPayload,
  itemNamesById,
  manifestPoolMembers,
  configPins,
  onClose,
  onSaved,
}: {
  day: string;
  isToday: boolean;
  /** Null when the day has no row yet (a hole in the schedule). */
  currentPayload: DailyPayload | null;
  itemNamesById: Record<string, string>;
  manifestPoolMembers: PoolMember[] | null;
  configPins: string[];
  onClose: () => void;
  /** Called after a successful save with a short summary for the page. */
  onSaved: (summary?: string) => void | Promise<void>;
}) {
  // Extra pins are pins the admin is adding to this day only — on top of
  // the globally-configured pins (which stay in configPins, shown but not
  // editable here).
  const existingExtras = useMemo(() => {
    const configSet = new Set(configPins);
    return (currentPayload?.config?.manifest?.pins ?? []).filter(
      (p) => !configSet.has(p),
    );
  }, [currentPayload, configPins]);
  const [extraPins, setExtraPins] = useState<string[]>(existingExtras);

  const [pinQuery, setPinQuery] = useState("");
  const [busy, setBusy] = useState<"save" | "reroll" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Today only: Save first shows a confirm step with these options.
  const [confirming, setConfirming] = useState(false);
  const [restartInProgress, setRestartInProgress] = useState(false);
  const [wipeResults, setWipeResults] = useState(false);

  // Live preview of the current manifest. Starts as the row's saved
  // manifest; Reroll replaces it via PUT, explicit-mode edits replace it
  // locally until Save.
  const [displayManifest, setDisplayManifest] = useState<string[]>(
    currentPayload?.manifest ?? [],
  );
  const [displayBonus, setDisplayBonus] = useState<string[]>(currentPayload?.bonus ?? []);
  const [manifestMode, setManifestMode] = useState<ManifestMode>("solver");
  // Salt of an unsaved reroll draft. Reroll is a dry run; Save rebuilds
  // with this salt (deterministic, so it writes the list on screen).
  const [draftSalt, setDraftSalt] = useState<number | null>(null);
  // Explicit manifest the admin curates by hand. Seeded with the current
  // display manifest so switching modes picks up where the solver left
  // off.
  const [explicitManifest, setExplicitManifest] = useState<string[]>(
    currentPayload?.manifest ?? [],
  );
  const [explicitQuery, setExplicitQuery] = useState("");
  const [explicitBonus, setExplicitBonus] = useState<string[]>(currentPayload?.bonus ?? []);
  const [bonusQuery, setBonusQuery] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pinSuggestions = useMemo<PoolMember[]>(() => {
    if (!manifestPoolMembers) return [];
    const already = new Set([...configPins, ...extraPins]);
    const q = pinQuery.trim().toLowerCase();
    const matches = manifestPoolMembers.filter((m) => !already.has(m.id));
    if (!q) return matches.slice(0, 8);
    return matches.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8);
  }, [manifestPoolMembers, configPins, extraPins, pinQuery]);

  const explicitSuggestions = useMemo<PoolMember[]>(() => {
    if (!manifestPoolMembers) return [];
    const already = new Set(explicitManifest);
    const q = explicitQuery.trim().toLowerCase();
    const matches = manifestPoolMembers.filter((m) => !already.has(m.id));
    if (!q) return matches.slice(0, 8);
    return matches.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8);
  }, [manifestPoolMembers, explicitManifest, explicitQuery]);

  const bonusSuggestions = useMemo<PoolMember[]>(() => {
    if (!manifestPoolMembers) return [];
    const already = new Set([...explicitManifest, ...explicitBonus]);
    const q = bonusQuery.trim().toLowerCase();
    const matches = manifestPoolMembers.filter((m) => !already.has(m.id));
    if (!q) return matches.slice(0, 8);
    return matches.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8);
  }, [manifestPoolMembers, explicitManifest, explicitBonus, bonusQuery]);
  const addBonus = useCallback((id: string) => {
    setExplicitBonus((cur) => (cur.includes(id) ? cur : [...cur, id]));
    setBonusQuery("");
  }, []);
  const removeBonus = useCallback((id: string) => {
    setExplicitBonus((cur) => cur.filter((p) => p !== id));
  }, []);
  const addExtraPin = useCallback((id: string) => {
    setExtraPins((cur) => (cur.includes(id) ? cur : [...cur, id]));
    setPinQuery("");
  }, []);
  const removeExtraPin = useCallback((id: string) => {
    setExtraPins((cur) => cur.filter((p) => p !== id));
  }, []);
  const addExplicit = useCallback((id: string) => {
    setExplicitManifest((cur) => (cur.includes(id) ? cur : [...cur, id]));
    setExplicitQuery("");
  }, []);
  const removeExplicit = useCallback((id: string) => {
    setExplicitManifest((cur) => cur.filter((p) => p !== id));
  }, []);

  const callPut = async (extra: Record<string, unknown>): Promise<SaveResponse> => {
    const res = await fetch(
      `/api/admin/combine/daily/${encodeURIComponent(day)}`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ extraPins, ...extra }),
      },
    );
    const j = (await res.json()) as SaveResponse;
    if (!res.ok || !j.ok) {
      const parts: string[] = [];
      parts.push(j.message ?? j.error ?? `request_failed_${res.status}`);
      if (j.invalid?.length) {
        parts.push(
          `Invalid: ${j.invalid.map((i) => itemNamesById[i] ?? i).join(", ")}`,
        );
      }
      if (j.unreachable?.length) {
        parts.push(
          `Unreachable: ${j.unreachable.map((i) => itemNamesById[i] ?? i).join(", ")}`,
        );
      }
      if (j.pin) {
        parts.push(`Pin: ${itemNamesById[j.pin] ?? j.pin}`);
      }
      throw new Error(parts.join(" · "));
    }
    return j;
  };

  const pinsChanged = extraPins.join() !== existingExtras.join();
  const unchanged =
    manifestMode === "solver" && draftSalt == null && !pinsChanged && !!currentPayload;
  const save = async () => {
    // Solver mode with nothing changed: nothing to write.
    if (unchanged) {
      onClose();
      return;
    }
    // Today: ask what should happen to players before writing.
    if (isToday && !confirming) {
      setConfirming(true);
      return;
    }
    setBusy("save");
    setErr(null);
    try {
      const j = (await callPut({
        ...(manifestMode === "explicit"
          ? { explicitManifest, explicitBonus }
          : { rerollSalt: draftSalt ?? currentPayload?.meta?.salt ?? null }),
        ...(isToday ? { restartInProgress, wipeResults } : {}),
      })) as SaveResponse & { restartedRuns?: number; deletedResults?: number };
      const extras: string[] = [];
      if (isToday && restartInProgress) extras.push(`restarted ${j.restartedRuns ?? 0} run(s) in progress`);
      if (isToday && wipeResults) extras.push(`deleted ${j.deletedResults ?? 0} result(s)`);
      await onSaved(`Updated ${day}${extras.length ? ` · ${extras.join(" · ")}` : ""}.`);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const reroll = async () => {
    setBusy("reroll");
    setErr(null);
    try {
      // Fresh salt per click. Not deterministic — we don't need it to be;
      // the admin just wants a different draw.
      const salt = Math.floor(Math.random() * 1_000_000);
      const j = await callPut({ rerollSalt: salt, dryRun: true });
      if (j.payload) {
        setDisplayManifest(j.payload.manifest);
        setDisplayBonus(j.payload.bonus ?? []);
        setExplicitManifest(j.payload.manifest);
        setExplicitBonus(j.payload.bonus ?? []);
        setDraftSalt(salt);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div className="cbscrim" onClick={onClose} aria-hidden="true" />
      <section
        className="cbover tree-root-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit daily for ${day}`}
        style={{
          maxWidth: 560,
          width: "min(92vw, 560px)",
          textAlign: "left",
          alignItems: "stretch",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            marginBottom: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 18 }}>Edit daily · {day}</h3>
          <span
            style={{
              fontSize: 11,
              color: "var(--muted)",
              fontFamily: "var(--mono, monospace)",
            }}
          >
            {currentPayload ? `seed ${currentPayload.seed}` : "not scheduled"}
          </span>
        </div>

        <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0 }}>
          Add pins for this day only and let the solver rebuild the list, or
          hand-pick the exact core and bonus items. The seed stays the same,
          so the board layout doesn&apos;t change.
        </p>
        {isToday && (
          <div
            style={{
              border: "1.5px solid var(--warn, #a66400)",
              background: "color-mix(in srgb, #a66400 10%, var(--surface))",
              borderRadius: 3,
              padding: 10,
              fontSize: 12,
              color: "var(--ink)",
              marginBottom: 10,
            }}
          >
            <strong style={{ color: "var(--warn, #a66400)" }}>
              Editing today&apos;s row.
            </strong>{" "}
            When you save, you&apos;ll choose whether players who are
            already mid-run should start over on the new list.
          </div>
        )}

        <div style={{ display: "grid", gap: 14 }}>
          <Section
            label={`Extra pins for this day (${extraPins.length})`}
            hint="Items that must appear on this day's core list, on top of the config's pins. Used by Save and Reroll in Solver mode."
          >
            {configPins.length > 0 && (
              <div style={{ marginBottom: 6 }}>
                <div
                  style={{
                    fontSize: 10,
                    color: "var(--muted)",
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    marginBottom: 4,
                  }}
                >
                  Config pins (read-only)
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {configPins.map((id) => (
                    <span key={id} style={{ ...pillStyle, opacity: 0.7 }}>
                      {itemNamesById[id] ?? id}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <ChipList
              ids={extraPins}
              itemNamesById={itemNamesById}
              onRemove={removeExtraPin}
              emptyText="No extra pins for this day."
            />
            <Typeahead
              query={pinQuery}
              onQuery={setPinQuery}
              suggestions={pinSuggestions}
              onPick={addExtraPin}
              placeholder={
                manifestPoolMembers == null
                  ? "Loading pool…"
                  : `Search ${manifestPoolMembers.length} items to pin…`
              }
              disabled={manifestPoolMembers == null}
            />
          </Section>

          <div
            style={{
              borderTop: "1px dashed var(--line)",
              paddingTop: 12,
              display: "grid",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600 }}>Find list</div>
              <div
                role="radiogroup"
                aria-label="Manifest mode"
                style={{ display: "flex", gap: 4, fontSize: 11 }}
              >
                <ModeButton
                  active={manifestMode === "solver"}
                  onClick={() => setManifestMode("solver")}
                  label="Solver"
                />
                <ModeButton
                  active={manifestMode === "explicit"}
                  onClick={() => setManifestMode("explicit")}
                  label="Explicit"
                />
              </div>
            </div>

            {manifestMode === "solver" ? (
              <>
                <div
                  style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.45 }}
                >
                  Reroll shows a different list; keep clicking until you like
                  one, then Save to keep it (Cancel discards it). Changing the
                  extra pins rebuilds the list on Save. Every list is checked
                  by the simulator on the day&apos;s real seed.
                </div>
                <div>
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.08em",
                      marginBottom: 4,
                    }}
                  >
                    Core ({displayManifest.length}){draftSalt != null ? " · unsaved draft" : ""}
                  </div>
                  {displayManifest.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      Nothing yet. Save or Reroll to build one.
                    </div>
                  ) : (
                    <div
                      style={{ display: "flex", flexWrap: "wrap", gap: 4 }}
                    >
                      {displayManifest.map((id) => (
                        <span key={id} style={pillStyle}>
                          {itemNamesById[id] ?? id}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {displayBonus.length > 0 && (
                  <div>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--muted)",
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                        marginBottom: 4,
                      }}
                    >
                      Bonus ({displayBonus.length})
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {displayBonus.map((id) => (
                        <span key={id} style={{ ...pillStyle, borderStyle: "dashed" }}>
                          {itemNamesById[id] ?? id}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={reroll}
                    disabled={busy !== null}
                  >
                    {busy === "reroll" ? "…" : "Reroll"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.45 }}
                >
                  Hand-pick the exact core (needed to win) and bonus (optional)
                  items. Extra pins above are ignored. Each item must be makeable
                  in the daily theme. Hand-picked lists skip the simulator
                  check, so keep them reasonable. An empty core means no daily
                  that day.
                </div>
                <ChipList
                  ids={explicitManifest}
                  itemNamesById={itemNamesById}
                  onRemove={removeExplicit}
                  emptyText="No items yet."
                />
                <Typeahead
                  query={explicitQuery}
                  onQuery={setExplicitQuery}
                  suggestions={explicitSuggestions}
                  onPick={addExplicit}
                  placeholder={
                    manifestPoolMembers == null
                      ? "Loading pool…"
                      : `Search ${manifestPoolMembers.length} items for the core…`
                  }
                  disabled={manifestPoolMembers == null}
                />
                <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>
                  Bonus ({explicitBonus.length})
                </div>
                <ChipList
                  ids={explicitBonus}
                  itemNamesById={itemNamesById}
                  onRemove={removeBonus}
                  emptyText="No bonus items."
                />
                <Typeahead
                  query={bonusQuery}
                  onQuery={setBonusQuery}
                  suggestions={bonusSuggestions}
                  onPick={addBonus}
                  placeholder={
                    manifestPoolMembers == null
                      ? "Loading pool…"
                      : `Search ${manifestPoolMembers.length} items for the bonus row…`
                  }
                  disabled={manifestPoolMembers == null}
                />
              </>
            )}
          </div>

          {err && (
            <div
              style={{
                border: "1.5px solid #f85149",
                borderRadius: 3,
                padding: 10,
                background: "color-mix(in srgb, #f85149 10%, var(--surface))",
                fontSize: 13,
                color: "var(--ink)",
              }}
            >
              {err}
            </div>
          )}
        </div>

        {confirming ? (
          <div
            style={{
              marginTop: 16,
              paddingTop: 14,
              borderTop: "1px solid var(--line)",
              display: "grid",
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600 }}>Save today&apos;s daily?</div>
            <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
              Players who haven&apos;t started yet will get the new list. Players
              already mid-run keep the list they started with, unless you restart
              them. Collections are never touched.
            </div>
            <label style={checkRow}>
              <input
                type="checkbox"
                checked={restartInProgress}
                onChange={(e) => setRestartInProgress(e.target.checked)}
                disabled={busy !== null}
              />
              <span>
                Restart players who are mid-run
                <span style={checkHint}>
                  Their current run ends and they start over on the new list.
                </span>
              </span>
            </label>
            <label style={checkRow}>
              <input
                type="checkbox"
                checked={wipeResults}
                onChange={(e) => setWipeResults(e.target.checked)}
                disabled={busy !== null}
              />
              <span>
                Delete today&apos;s finished results
                <span style={checkHint}>Clears today&apos;s leaderboard. Can&apos;t be undone.</span>
              </span>
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => setConfirming(false)}
                disabled={busy !== null}
              >
                Back
              </button>
              <button
                type="button"
                className={restartInProgress || wipeResults ? "btn danger" : "btn"}
                onClick={save}
                disabled={busy !== null}
              >
                {busy === "save" ? "…" : "Save today's daily"}
              </button>
            </div>
          </div>
        ) : (
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 8,
              marginTop: 16,
            }}
          >
            <button type="button" className="btn" onClick={onClose} disabled={busy !== null}>
              Cancel
            </button>
            <button type="button" className="btn" onClick={save} disabled={busy !== null}>
              {busy === "save" ? "…" : unchanged ? "Close" : "Save"}
            </button>
          </div>
        )}
      </section>
    </>,
    document.body,
  );
}

function Section({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ fontSize: 13, fontWeight: 600 }}>{label}</div>
      {hint && (
        <div style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.45 }}>
          {hint}
        </div>
      )}
      {children}
    </div>
  );
}

function ChipList({
  ids,
  itemNamesById,
  onRemove,
  emptyText,
}: {
  ids: string[];
  itemNamesById: Record<string, string>;
  onRemove: (id: string) => void;
  emptyText: string;
}) {
  if (ids.length === 0) {
    return (
      <div style={{ fontSize: 12, color: "var(--muted)" }}>{emptyText}</div>
    );
  }
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {ids.map((id) => {
        const name = itemNamesById[id] ?? id;
        return (
          <span
            key={id}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: "1px solid var(--ink)",
              borderRadius: 10,
              padding: "2px 4px 2px 10px",
              fontSize: 12,
            }}
          >
            {name}
            <button
              type="button"
              aria-label={`Remove ${name}`}
              onClick={() => onRemove(id)}
              style={{
                width: 18,
                height: 18,
                lineHeight: "16px",
                borderRadius: 9,
                border: "1px solid var(--line)",
                background: "var(--surface)",
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              ×
            </button>
          </span>
        );
      })}
    </div>
  );
}

function Typeahead({
  query,
  onQuery,
  suggestions,
  onPick,
  placeholder,
  disabled,
}: {
  query: string;
  onQuery: (q: string) => void;
  suggestions: PoolMember[];
  onPick: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  return (
    <div style={{ position: "relative" }}>
      <input
        type="text"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        style={inputStyle}
      />
      {query && suggestions.length > 0 && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            marginTop: 4,
            background: "var(--surface)",
            border: "1px solid var(--ink)",
            borderRadius: 3,
            maxHeight: 220,
            overflowY: "auto",
            zIndex: 20,
          }}
        >
          {suggestions.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onPick(m.id)}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                padding: "6px 10px",
                border: "none",
                background: "transparent",
                cursor: "pointer",
                fontSize: 13,
                color: "var(--ink)",
              }}
            >
              {m.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ModeButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      style={{
        padding: "4px 10px",
        fontSize: 11,
        border: `1px solid ${active ? "var(--ink)" : "var(--line)"}`,
        background: active ? "var(--ink)" : "var(--surface)",
        color: active ? "var(--bg)" : "var(--ink)",
        borderRadius: 3,
        cursor: "pointer",
        fontWeight: active ? 600 : 400,
      }}
    >
      {label}
    </button>
  );
}

const inputStyle: React.CSSProperties = {
  padding: "8px 10px",
  fontSize: 14,
  border: "1px solid var(--line)",
  borderRadius: 3,
  background: "var(--card)",
  color: "var(--ink)",
  width: "100%",
  boxSizing: "border-box",
};

const pillStyle: React.CSSProperties = {
  display: "inline-block",
  border: "1px solid var(--line)",
  borderRadius: 10,
  padding: "1px 8px",
  margin: "0 4px 4px 0",
  fontSize: 11,
};

const checkRow: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  fontSize: 13,
  color: "var(--ink)",
};

const checkHint: React.CSSProperties = {
  display: "block",
  fontSize: 11,
  color: "var(--muted)",
};
