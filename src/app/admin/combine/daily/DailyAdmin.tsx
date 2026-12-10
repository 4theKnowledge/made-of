"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_MANIFEST_BONUS_SIZE,
  DEFAULT_MANIFEST_PARTNER_BIAS,
  DEFAULT_MANIFEST_SIZE,
  MAX_MANIFEST_BONUS_SIZE,
  type DailyConfig,
} from "@/combine/daily-config";
import type { DailyPayload } from "@/combine/daily-schedule";
import { localDayKey } from "@made-of/core/combine/daily-window";
import { useConfirm } from "@/components/common/useConfirm";
import { EditDayModal } from "./EditDayModal";

export interface ThemeOption {
  code: string;
  label: string;
}

interface PoolMember {
  id: string;
  name: string;
}

interface PoolStatsPayload {
  total: number;
  reachable: number;
  solvable: number;
  unsolvable: number;
  unsolvableIds: string[];
  medianDifficulty: number;
  difficultyBuckets: Array<{ range: string; count: number }>;
  coreBand: number;
  bonusBand: number;
}

type DifficultyStatus =
  | { state: "ready"; computedAt: string; items: number }
  | { state: "computing"; done: number; total: number; hasPrevious?: boolean }
  | { state: "missing" };

interface ManifestPreview {
  day: string;
  manifest: string[];
  bonus: string[];
  pinned: string[];
  turnsToSolve: number | null;
  sampler: string | null;
  reducedFrom: number | null;
  poolSize: number;
  poolStats: PoolStatsPayload;
  difficultyFresh: boolean;
}

interface ApiError {
  error: string;
  message: string;
  pin?: string;
  manifest?: string[];
  breakers?: Array<{ id: string; solveRate: number | null }> | null;
  status?: DifficultyStatus;
}

interface FailedDay {
  day: string;
  reason: string;
  items: string[];
}

export interface ScheduleRow {
  day: string;
  /** Null when the day has no row (not generated yet, or the solver
   *  couldn't build it). */
  payload: DailyPayload | null;
  /** Ended in every time zone. */
  isPast: boolean;
  /** "Today" somewhere right now (T-0436): players may be mid-run. */
  isLive: boolean;
}

export interface ActivePayload {
  themeCode: string;
  config: DailyConfig;
}

/** Admin page body for /admin/combine/daily.
 *
 *  1. Setup: which theme hosts the daily and how its find list is built
 *     (core size, bonus size, optional target filter, pins, partner bias).
 *     Save stores the config; Test settings samples tomorrow from the *unsaved*
 *     form without writing anything.
 *  2. Schedule: the past 14 days plus the next 30. Missing days are
 *     flagged. Regenerate rebuilds every day after today from the saved
 *     config; the nightly cron fills missing days on its own.
 *
 *  Item difficulty (solve rates from the simulator) is cached per theme
 *  and recomputed in the background when the KB changes; its status shows
 *  at the top of the setup card. */
export function DailyAdmin({
  themes,
  initialActive,
  initialSchedule,
  itemNamesById,
}: {
  themes: ThemeOption[];
  initialActive: ActivePayload | null;
  initialSchedule: ScheduleRow[];
  itemNamesById: Record<string, string>;
}) {
  const initialManifest = initialActive?.config.manifest;
  const [themeCode, setThemeCode] = useState<string>(
    initialActive?.themeCode ?? themes[0]?.code ?? "",
  );
  const [enabled, setEnabled] = useState<boolean>(!!initialManifest || !initialActive);
  const [coreSize, setCoreSize] = useState<string>(
    String(initialManifest?.size ?? DEFAULT_MANIFEST_SIZE),
  );
  const [bonusSize, setBonusSize] = useState<string>(
    String(initialManifest?.bonusSize ?? (initialManifest ? 0 : DEFAULT_MANIFEST_BONUS_SIZE)),
  );
  const [targetFilter, setTargetFilter] = useState<string>(initialManifest?.pool ?? "");
  const [partnerBias, setPartnerBias] = useState<string>(
    String(initialManifest?.partnerBias ?? DEFAULT_MANIFEST_PARTNER_BIAS),
  );
  const [pins, setPins] = useState<string[]>(initialManifest?.pins?.slice() ?? []);

  const [poolMembers, setPoolMembers] = useState<PoolMember[] | null>(null);
  const [pinQuery, setPinQuery] = useState("");
  const [preview, setPreview] = useState<ManifestPreview | null>(null);
  const [previewError, setPreviewError] = useState<ApiError | null>(null);
  const [schedule, setSchedule] = useState<ScheduleRow[]>(initialSchedule);
  // The admin's own local day (T-0436). Set after mount so the server
  // render (which can't know the zone) matches the first client render.
  const [myDay, setMyDay] = useState<string | null>(null);
  useEffect(() => setMyDay(localDayKey()), []);
  const [busy, setBusy] = useState<"save" | "preview" | "regen" | "clear" | "reset" | null>(null);
  const [msg, setMsg] = useState<{ text: string; kind: "ok" | "err" } | null>(null);
  const [failedDays, setFailedDays] = useState<FailedDay[]>([]);
  const [editingDay, setEditingDay] = useState<ScheduleRow | null>(null);
  const [difficulty, setDifficulty] = useState<DifficultyStatus | null>(null);
  const [wipeTodayResults, setWipeTodayResults] = useState(false);
  const [restartTodayRuns, setRestartTodayRuns] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(
    JSON.stringify(initialActive ?? null),
  );

  const effectivePool = targetFilter || themeCode;

  const formConfig = useCallback((): DailyConfig => {
    if (!enabled) return {};
    const manifest: NonNullable<DailyConfig["manifest"]> = {
      size: Number(coreSize || DEFAULT_MANIFEST_SIZE),
      partnerBias: Number(partnerBias || DEFAULT_MANIFEST_PARTNER_BIAS),
    };
    const b = Number(bonusSize || 0);
    if (b > 0) manifest.bonusSize = b;
    if (targetFilter) manifest.pool = targetFilter;
    if (pins.length > 0) manifest.pins = pins.slice();
    return { manifest };
  }, [enabled, coreSize, bonusSize, partnerBias, targetFilter, pins]);

  const dirty = JSON.stringify({ themeCode, config: formConfig() }) !== savedSnapshot;

  // Difficulty cache status. Opening the page warms it; poll while it's
  // computing.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const res = await fetch("/api/admin/combine/daily/difficulty");
        if (!res.ok) return;
        const j = (await res.json()) as { status: DifficultyStatus };
        if (cancelled) return;
        setDifficulty(j.status);
        if (j.status.state === "computing") timer = setTimeout(poll, 4000);
      } catch {
        // Status is advisory; ignore.
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [savedSnapshot]);

  // Pool members for the pin typeahead + per-day edits.
  useEffect(() => {
    if (!effectivePool) return;
    let cancelled = false;
    setPoolMembers(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/admin/combine/daily/pool-members?pool=${encodeURIComponent(effectivePool)}`,
        );
        if (!res.ok) throw new Error(`pool_fetch_${res.status}`);
        const j = (await res.json()) as { items: PoolMember[] };
        if (!cancelled) setPoolMembers(j.items);
      } catch {
        if (!cancelled) setPoolMembers([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [effectivePool]);

  const pinSuggestions = useMemo<PoolMember[]>(() => {
    if (!poolMembers) return [];
    const q = pinQuery.trim().toLowerCase();
    const already = new Set(pins);
    const matches = poolMembers.filter((m) => !already.has(m.id));
    return (q ? matches.filter((m) => m.name.toLowerCase().includes(q)) : matches).slice(0, 8);
  }, [poolMembers, pinQuery, pins]);

  const refreshSchedule = useCallback(async () => {
    const res = await fetch("/api/admin/combine/daily");
    if (!res.ok) return;
    const j = (await res.json()) as { schedule: ScheduleRow[] };
    setSchedule(j.schedule);
  }, []);

  const { confirm, dialog: confirmDialog } = useConfirm();

  const describeError = (j: ApiError): string => {
    if (j.error === "difficulty_computing" && j.status?.state === "computing") {
      return `${j.message} (${j.status.done}/${j.status.total})`;
    }
    return j.message ?? j.error;
  };

  const save = async () => {
    setBusy("save");
    setMsg(null);
    try {
      const body = { themeCode, config: formConfig() };
      const res = await fetch("/api/admin/combine/daily", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await res.json()) as { ok?: boolean } & Partial<ApiError>;
      if (!res.ok || !j.ok) throw new Error(j.message ?? j.error ?? `request_failed_${res.status}`);
      setSavedSnapshot(JSON.stringify(body));
      setMsg({ text: "Saved. Regenerate to apply it to upcoming days.", kind: "ok" });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const previewTomorrow = async () => {
    setBusy("preview");
    setPreview(null);
    setPreviewError(null);
    try {
      const res = await fetch("/api/admin/combine/daily/preview-manifest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ themeCode, config: formConfig() }),
      });
      const j = (await res.json()) as ManifestPreview | ApiError;
      if (!res.ok || "error" in j) setPreviewError(j as ApiError);
      else setPreview(j as ManifestPreview);
    } catch (e) {
      setPreviewError({ error: "preview_failed", message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const regenerate = async () => {
    if (
      !(await confirm({
        title: "Regenerate upcoming days?",
        body: dirty
          ? "You have unsaved changes; Regenerate uses the saved config. Every day after today is rebuilt. Today is left alone."
          : "Every day after today is rebuilt from the saved config. Today is left alone.",
        confirmLabel: "Regenerate",
        destructive: true,
      }))
    )
      return;
    setBusy("regen");
    setMsg(null);
    setFailedDays([]);
    try {
      const res = await fetch("/api/admin/combine/daily/regenerate", { method: "POST" });
      const j = (await res.json()) as {
        ok?: boolean;
        written?: number;
        failed?: FailedDay[];
        difficultyFresh?: boolean;
      } & Partial<ApiError>;
      if (!res.ok || !j.ok) throw new Error(describeError(j as ApiError));
      const failed = j.failed ?? [];
      setFailedDays(failed);
      const stale = j.difficultyFresh === false ? " (using the previous difficulty map while it recomputes)" : "";
      setMsg({
        text: `Built ${j.written} day(s)${failed.length ? `, ${failed.length} couldn't be solved` : ""}${stale}.`,
        kind: failed.length ? "err" : "ok",
      });
      await refreshSchedule();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const resetToday = useCallback(
    async ({ wipeResults, restartInProgress }: { wipeResults: boolean; restartInProgress: boolean }) => {
      if (
        !(await confirm({
          title: "Rebuild today's daily?",
          body: restartInProgress
            ? "Today gets a new list from the saved config, and players who are mid-run start over on it."
            : "Today gets a new list from the saved config. Players who are mid-run keep the list they started with.",
          confirmLabel: "Rebuild today",
          destructive: true,
        }))
      )
        return;
      if (
        wipeResults &&
        !(await confirm({
          title: "Also delete today's finished run records?",
          body: "This cannot be undone.",
          confirmLabel: "Delete results",
          destructive: true,
        }))
      )
        return;
      setBusy("reset");
      setMsg(null);
      try {
        const res = await fetch("/api/admin/combine/daily/reset-today", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmDay: localDayKey(), wipeResults, restartInProgress }),
        });
        const j = (await res.json()) as {
          ok?: boolean;
          deletedResults?: number;
          restartedRuns?: number;
        } & Partial<ApiError>;
        if (!res.ok || !j.ok) throw new Error(describeError(j as ApiError));
        const parts = ["Today's daily rebuilt."];
        if (restartInProgress) parts.push(`Restarted ${j.restartedRuns ?? 0} run(s) in progress.`);
        if (wipeResults) parts.push(`Deleted ${j.deletedResults ?? 0} result(s).`);
        setMsg({ text: parts.join(" "), kind: "ok" });
        await refreshSchedule();
      } catch (e) {
        setMsg({ text: e instanceof Error ? e.message : String(e), kind: "err" });
        throw e;
      } finally {
        setBusy(null);
      }
    },
    [confirm, refreshSchedule],
  );

  const disableDaily = async () => {
    if (
      !(await confirm({
        title: "Turn off the daily?",
        body: "Clears the daily config. Already scheduled days stay as they are; new days get no find list, so players see “Check back tomorrow”.",
        confirmLabel: "Turn off",
        destructive: true,
      }))
    )
      return;
    setBusy("clear");
    setMsg(null);
    try {
      const res = await fetch("/api/admin/combine/daily", { method: "DELETE" });
      if (!res.ok) throw new Error(`request_failed_${res.status}`);
      setEnabled(false);
      setPreview(null);
      setPreviewError(null);
      setSavedSnapshot(JSON.stringify(null));
      setMsg({ text: "Daily turned off.", kind: "ok" });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), kind: "err" });
    } finally {
      setBusy(null);
    }
  };

  const upcoming = schedule.filter((r) => !r.isPast);
  const missing = upcoming.filter((r) => !r.payload || r.payload.manifest.length === 0);
  const name = (id: string) => itemNamesById[id] ?? id;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="feat">
        <h3 style={{ marginTop: 0, fontSize: 16 }}>Setup</h3>
        <DifficultyLine status={difficulty} />
        <div style={{ display: "grid", gap: 10, maxWidth: 560 }}>
          <Field
            label="Daily theme"
            hint="Whose recipes power the daily board. Endless and Fast are unaffected. Players mid-run keep today's daily until their local midnight."
          >
            <select value={themeCode} onChange={(e) => setThemeCode(e.target.value)} style={input}>
              {themes.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.label} ({t.code})
                </option>
              ))}
            </select>
          </Field>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Daily is on (players get a find list each day)
          </label>

          {enabled && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <Field
                  label="Core items"
                  hint="Finding all of them wins the daily. Drawn from the easier part of the pool. 5 builds reliably; 8 sometimes needs a smaller core on hard days."
                >
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={coreSize}
                    onChange={(e) => setCoreSize(e.target.value)}
                    style={input}
                  />
                </Field>
                <Field
                  label="Bonus items"
                  hint={`Optional, harder items shown as stars. No points; they break ties after turns, and playing on for them after the core costs nothing. 0 turns the bonus row off. Max ${MAX_MANIFEST_BONUS_SIZE}.`}
                >
                  <input
                    type="number"
                    min={0}
                    max={MAX_MANIFEST_BONUS_SIZE}
                    value={bonusSize}
                    onChange={(e) => setBonusSize(e.target.value)}
                    style={input}
                  />
                </Field>
              </div>

              <Field
                label="Target filter (optional)"
                hint="Limit which items can appear on the list to another combine theme's members. Leave as is to use the daily theme's own items."
              >
                <select value={targetFilter} onChange={(e) => { setTargetFilter(e.target.value); setPins([]); }} style={input}>
                  <option value="">Same as daily theme</option>
                  {themes.filter((t) => t.code !== themeCode).map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.label} ({t.code})
                    </option>
                  ))}
                </select>
              </Field>

              <Field
                label={`Pinned items (${pins.length})`}
                hint="Pins go on every day's core list; the solver fills the rest."
              >
                <ChipRow ids={pins} name={name} onRemove={(id) => setPins((p) => p.filter((x) => x !== id))} empty="No pins." />
                <div style={{ position: "relative" }}>
                  <input
                    type="text"
                    value={pinQuery}
                    onChange={(e) => setPinQuery(e.target.value)}
                    placeholder={poolMembers == null ? "Loading items…" : `Search ${poolMembers.length} items to pin…`}
                    disabled={poolMembers == null}
                    style={input}
                  />
                  {pinQuery && pinSuggestions.length > 0 && (
                    <div style={suggestBox}>
                      {pinSuggestions.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          style={suggestItem}
                          onClick={() => {
                            setPins((p) => (p.includes(m.id) || p.length >= Number(coreSize || 0) ? p : [...p, m.id]));
                            setPinQuery("");
                          }}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </Field>

              <Field
                label="Partner bias"
                hint="How much the dealer favours tiles that combine toward unfound core items. 0 = off, 0.3 = default, 2 = max."
              >
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={partnerBias}
                  onChange={(e) => setPartnerBias(e.target.value)}
                  style={{ ...input, maxWidth: 140 }}
                />
              </Field>
            </>
          )}

          <div className="cb-daily-actions">
            <button type="button" className="btn" disabled={busy !== null || !themeCode || !dirty} onClick={save}>
              {busy === "save" ? "…" : dirty ? "Save" : "Saved"}
            </button>
            {enabled && (
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={previewTomorrow}
                title="Build a sample day from the form as it is now. Nothing is saved and the schedule doesn't change."
              >
                {busy === "preview" ? "…" : "Test settings"}
              </button>
            )}
            {initialActive && (
              <button type="button" className="btn" disabled={busy !== null} onClick={disableDaily}>
                Turn off daily
              </button>
            )}
            {msg && (
              <span style={{ fontSize: 12, color: msg.kind === "err" ? "#f85149" : "var(--good, #2a7a2a)", flexBasis: "100%" }}>
                {msg.text}
              </span>
            )}
          </div>

          {previewError && (
            <div style={errorBox}>
              <strong>Preview failed:</strong> {describeError(previewError)}
              {previewError.pin && (
                <div style={{ marginTop: 4, fontSize: 12, color: "var(--muted)" }}>
                  Pin that can&apos;t be made: <code>{name(previewError.pin)}</code>
                </div>
              )}
              {previewError.breakers && previewError.breakers.length > 0 && (
                <div style={{ marginTop: 8, fontSize: 12, color: "var(--muted)" }}>
                  Last attempt (solve rate in the simulator; &ldquo;failed&rdquo; = couldn&apos;t make it on this day&apos;s seed):
                  <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                    {previewError.breakers.map((b) => (
                      <li key={b.id}>
                        {name(b.id)}
                        <span style={{ marginLeft: 6, opacity: 0.7 }}>
                          — {b.solveRate == null ? "failed" : `${Math.round(b.solveRate * 100)}%`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {preview && (
            <div style={panel}>
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                Sample of what {preview.day} would get if you saved these settings and regenerated. Nothing has
                been saved. Simulator finished the core in <strong>{preview.turnsToSolve ?? "—"}</strong> turns
                {preview.reducedFrom && <> · core reduced from {preview.reducedFrom} to {preview.manifest.length} to make it solvable</>}
                {!preview.difficultyFresh && <> · using the previous difficulty map while it recomputes</>}
              </div>
              <PillRow label="CORE" ids={preview.manifest} name={name} />
              {preview.bonus.length > 0 && <PillRow label="BONUS" ids={preview.bonus} name={name} dashed />}
              {(() => {
                const scheduled = schedule.find((r) => r.day === preview.day)?.payload;
                if (!scheduled || scheduled.manifest.length === 0) return null;
                const same =
                  scheduled.manifest.join() === preview.manifest.join() &&
                  (scheduled.bonus ?? []).join() === preview.bonus.join();
                return (
                  <div style={{ borderTop: "1px dashed var(--line)", paddingTop: 6 }}>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>
                      {same
                        ? `Same as what's scheduled for ${preview.day}.`
                        : `Currently scheduled for ${preview.day} (stays until you regenerate or edit that day). Lists can differ even with the same settings, because the solver avoids items used on recent days, and earlier days may have changed since this one was built.`}
                    </div>
                    {!same && (
                      <>
                        <PillRow label="CORE" ids={scheduled.manifest} name={name} />
                        {(scheduled.bonus?.length ?? 0) > 0 && (
                          <PillRow label="BONUS" ids={scheduled.bonus!} name={name} dashed />
                        )}
                      </>
                    )}
                  </div>
                );
              })()}
              <PoolHealth stats={preview.poolStats} name={name} />
            </div>
          )}
        </div>
      </section>

      <section className="feat">
        <h3 style={{ marginTop: 0, fontSize: 16 }}>Schedule</h3>
        <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0 }}>
          The past 14 days (read-only) plus today and the next 29. A nightly job fills any missing upcoming
          days from the saved config. Regenerate rebuilds every day after today; today itself only changes
          through Edit or Reset.
        </p>
        <div className="cb-daily-actions" style={{ marginBottom: 10 }}>
          <button type="button" className="btn" disabled={busy !== null || !initialActive} onClick={regenerate}>
            {busy === "regen" ? "Building…" : "Regenerate upcoming days"}
          </button>
          <span style={{ fontSize: 12, color: missing.length ? "var(--warn, #a66400)" : "var(--muted)" }}>
            {upcoming.length - missing.length} of {upcoming.length} upcoming days have a daily
            {missing.length > 0 && ` · ${missing.length} missing`}
          </span>
        </div>

        {failedDays.length > 0 && (
          <div style={{ ...panel, borderColor: "var(--warn, #a66400)", marginBottom: 10 }}>
            <strong style={{ color: "var(--warn, #a66400)" }}>Days the solver couldn&apos;t build</strong>
            <div style={{ color: "var(--muted)" }}>
              These days have no daily. Edit a day to hand-pick its list, lower the core size, or loosen pins and regenerate.
            </div>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {failedDays.map((f) => (
                <li key={f.day}>
                  <code>{f.day}</code>
                  {f.reason === "unreachable_pin" ? ` — pin can't be made: ${f.items.map(name).join(", ")}` : " — no solvable list found"}
                </li>
              ))}
            </ul>
          </div>
        )}

        {schedule.length === 0 ? (
          <p style={{ fontSize: 12, color: "var(--muted)" }}>No schedule yet. Save a config and click Regenerate.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--line)" }}>
                  <th style={th}>Day</th>
                  <th style={th}>Find list</th>
                  <th style={th}>Check</th>
                  <th style={th}></th>
                </tr>
              </thead>
              <tbody>
                {schedule.map((r) => {
                  const isToday = r.day === myDay;
                  const p = r.payload;
                  const hole = !p || p.manifest.length === 0;
                  return (
                    <Fragment key={r.day}>
                      <tr
                        style={{
                          borderBottom: "1px solid var(--line)",
                          opacity: r.isPast ? 0.55 : 1,
                          ...(isToday ? todayRow : {}),
                        }}
                      >
                        <td style={{ ...td, fontFamily: "var(--mono, monospace)", whiteSpace: "nowrap" }}>
                          {r.day}
                          {isToday ? (
                            <span style={todayTag}>Today</span>
                          ) : r.isLive ? (
                            <span style={{ ...todayTag, opacity: 0.6 }}>Live</span>
                          ) : null}
                        </td>
                        <td style={td}>
                          {hole ? (
                            <span style={{ color: r.isPast ? "var(--muted)" : "var(--warn, #a66400)" }}>
                              {p ? "No daily (empty list)" : r.isPast ? "—" : "Missing"}
                            </span>
                          ) : (
                            <>
                              <PillRow ids={p.manifest} name={name} />
                              {(p.bonus?.length ?? 0) > 0 && <PillRow ids={p.bonus!} name={name} dashed />}
                            </>
                          )}
                        </td>
                        <td style={{ ...td, color: "var(--muted)", whiteSpace: "nowrap" }}>
                          {p?.meta ? (
                            p.meta.source === "explicit" ? (
                              "hand-picked"
                            ) : (
                              <>
                                {p.meta.turnsToSolve ?? "—"} turns
                                {p.meta.reducedFrom ? ` · core cut from ${p.meta.reducedFrom}` : ""}
                              </>
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>
                          {!r.isPast && initialActive && (
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: "2px 8px", fontSize: 11 }}
                              onClick={() => setEditingDay(r)}
                            >
                              {p ? "Edit" : "Fill"}
                            </button>
                          )}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {initialActive && (
        <section className="feat">
          <h3 style={{ marginTop: 0, fontSize: 16, color: "var(--warn, #a66400)" }}>Rebuild today</h3>
          <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0 }}>
            Give today ({myDay ?? "…"}, your local date) a fresh list from the saved config. To pick or reroll today&apos;s list
            yourself, use Edit on today&apos;s row instead. Collections are never touched.
          </p>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 6 }}>
            <input
              type="checkbox"
              checked={restartTodayRuns}
              onChange={(e) => setRestartTodayRuns(e.target.checked)}
              disabled={busy !== null}
            />
            Restart players who are mid-run
            <span style={{ fontSize: 11, color: "var(--muted)" }}>(they start over on the new list)</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={wipeTodayResults}
              onChange={(e) => setWipeTodayResults(e.target.checked)}
              disabled={busy !== null}
            />
            Also delete today&apos;s finished player results
            <span style={{ fontSize: 11, color: "var(--muted)" }}>(clears today&apos;s leaderboard)</span>
          </label>
          <button
            type="button"
            className="btn danger"
            disabled={busy !== null}
            onClick={() => {
              resetToday({ wipeResults: wipeTodayResults, restartInProgress: restartTodayRuns }).catch(() => {
                // Message already shown via setMsg.
              });
            }}
          >
            {busy === "reset" ? "…" : "Rebuild today's daily"}
          </button>
          {msg && (
            <p style={{ fontSize: 12, marginBottom: 0, color: msg.kind === "err" ? "#f85149" : "var(--good, #2a7a2a)" }}>
              {msg.text}
            </p>
          )}
        </section>
      )}

      {confirmDialog}
      {editingDay && (
        <EditDayModal
          day={editingDay.day}
          isToday={schedule.some((r) => r.day === editingDay.day && r.isLive)}
          currentPayload={editingDay.payload}
          itemNamesById={itemNamesById}
          manifestPoolMembers={poolMembers}
          configPins={initialActive?.config.manifest?.pins ?? []}
          onClose={() => setEditingDay(null)}
          onSaved={async (summary) => {
            await refreshSchedule();
            setMsg({ text: summary ?? `Updated ${editingDay.day}.`, kind: "ok" });
          }}
        />
      )}
    </div>
  );
}

function DifficultyLine({ status }: { status: DifficultyStatus | null }) {
  if (!status) return null;
  const text =
    status.state === "ready"
      ? `Item difficulty measured ${new Date(status.computedAt).toLocaleString()} (${status.items} items).`
      : status.state === "computing"
        ? status.hasPrevious
          ? `Updating item difficulty for the current KB… ${status.done}/${status.total} (unchanged items are reused). Builds use the previous measurement until this finishes.`
          : `Measuring item difficulty for the first time… ${status.done}/${status.total}. Daily builds (Test settings, Reroll, Regenerate) are paused until this finishes.`
        : "Item difficulty hasn't been measured for this theme yet.";
  return (
    <p style={{ fontSize: 12, color: status.state === "ready" ? "var(--muted)" : "var(--warn, #a66400)", marginTop: 0 }}>
      {text}
    </p>
  );
}

function PoolHealth({ stats, name }: { stats: PoolStatsPayload; name: (id: string) => string }) {
  const [showUnsolvable, setShowUnsolvable] = useState(false);
  return (
    <div style={{ display: "grid", gap: 4, fontSize: 12, borderTop: "1px dashed var(--line)", paddingTop: 6 }}>
      <div>
        <strong>{stats.total}</strong> items in pool · <strong>{stats.solvable}</strong> usable ({stats.coreBand} core,{" "}
        {stats.bonusBand} bonus) · <strong>{stats.unsolvable}</strong> the simulator never made
      </div>
      <div style={{ color: "var(--muted)" }}>
        Median expected turns: <strong>{stats.medianDifficulty}</strong>
        {stats.difficultyBuckets.map((b) => (
          <span key={b.range} style={{ ...pillStyle, marginLeft: 6 }}>
            {b.range}t · {b.count}
          </span>
        ))}
      </div>
      {stats.unsolvable > 0 && (
        <div>
          <button type="button" onClick={() => setShowUnsolvable((v) => !v)} style={linkButton}>
            {showUnsolvable ? "Hide" : "Show"} {stats.unsolvable} unused item{stats.unsolvable === 1 ? "" : "s"}
          </button>
          {showUnsolvable && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {stats.unsolvableIds.map((id) => (
                <li key={id}>{name(id)}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function PillRow({
  label,
  ids,
  name,
  dashed,
}: {
  label?: string;
  ids: string[];
  name: (id: string) => string;
  dashed?: boolean;
}) {
  return (
    <div>
      {label && <span style={{ fontSize: 11, color: "var(--muted)" }}>{label} </span>}
      {ids.map((id) => (
        <span key={id} style={dashed ? { ...pillStyle, borderStyle: "dashed" } : pillStyle}>
          {name(id)}
        </span>
      ))}
    </div>
  );
}

function ChipRow({
  ids,
  name,
  onRemove,
  empty,
}: {
  ids: string[];
  name: (id: string) => string;
  onRemove: (id: string) => void;
  empty: string;
}) {
  if (ids.length === 0) return <span style={{ fontSize: 12, color: "var(--muted)" }}>{empty}</span>;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
      {ids.map((id) => (
        <span key={id} style={chip}>
          {name(id)}
          <button type="button" aria-label={`Remove ${name(id)}`} onClick={() => onRemove(id)} style={chipX}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
      <span>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.45 }}>{hint}</span>}
    </label>
  );
}

const input: React.CSSProperties = {
  padding: "8px 10px",
  fontSize: 14,
  border: "1px solid var(--line)",
  borderRadius: 3,
  background: "var(--card)",
  color: "var(--ink)",
  width: "100%",
  // Width 100% plus padding needs border-box; the global stylesheet
  // doesn't set it universally.
  boxSizing: "border-box",
};
const th: React.CSSProperties = { padding: "6px 10px", fontSize: 11, color: "var(--muted)" };
const td: React.CSSProperties = { padding: "6px 10px", verticalAlign: "top" };
const todayRow: React.CSSProperties = {
  background: "var(--surface)",
  borderTop: "2px solid var(--ink)",
};
const todayTag: React.CSSProperties = {
  display: "block",
  marginTop: 2,
  fontSize: 10,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  color: "var(--muted)",
};
const pillStyle: React.CSSProperties = {
  display: "inline-block",
  border: "1px solid var(--line)",
  borderRadius: 10,
  padding: "1px 8px",
  margin: "0 4px 4px 0",
  fontSize: 11,
};
const panel: React.CSSProperties = {
  border: "1px solid var(--line)",
  borderRadius: 3,
  padding: 10,
  background: "var(--surface)",
  fontSize: 13,
  display: "grid",
  gap: 6,
};
const errorBox: React.CSSProperties = {
  border: "1.5px solid #f85149",
  borderRadius: 3,
  padding: 10,
  background: "color-mix(in srgb, #f85149 10%, var(--surface))",
  fontSize: 13,
};
const suggestBox: React.CSSProperties = {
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
};
const suggestItem: React.CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "6px 10px",
  border: "none",
  background: "transparent",
  cursor: "pointer",
  fontSize: 13,
  color: "var(--ink)",
};
const chip: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  border: "1px solid var(--ink)",
  borderRadius: 10,
  padding: "2px 4px 2px 10px",
  fontSize: 12,
};
const chipX: React.CSSProperties = {
  width: 18,
  height: 18,
  lineHeight: "16px",
  borderRadius: 9,
  border: "1px solid var(--line)",
  background: "var(--surface)",
  cursor: "pointer",
  fontSize: 12,
};
const linkButton: React.CSSProperties = {
  background: "transparent",
  border: "none",
  padding: 0,
  fontSize: 11,
  color: "var(--warn, #a66400)",
  cursor: "pointer",
  textDecoration: "underline",
};
