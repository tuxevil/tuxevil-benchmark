"use client";

import { useMemo, useState } from "react";
import { PROJECT_BRAND } from "@/lib/brand";
import { DeterministicCharts } from "@/components/public/DeterministicCharts";
import {
  deterministicEntriesToCsv,
  familyAccentColor,
  type DeterministicCotMode,
  type DeterministicFamily,
  type PublicDeterministicEntry,
  type PublicDeterministicSnapshot,
} from "@/lib/public-deterministic";

interface DeterministicViewProps {
  snapshot: PublicDeterministicSnapshot;
}

type FamilyFilter = "ALL" | DeterministicFamily;
type CotFilter = "ALL" | DeterministicCotMode;
type SortField =
  | "label"
  | "mmlu_acc"
  | "math_acc"
  | "security_acc"
  | "decode_tok_per_sec"
  | "prefill_tok_per_sec"
  | "ttft_visible_ms"
  | "avg_duration_sec"
  | "vram_gpu_default_gib";

function formatMs(ms: number | null): string {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function formatDelta(value: number | null, suffix = "", digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}${suffix}`;
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function vramColorClass(gib: number | null): string {
  if (gib == null) return "";
  if (gib >= 6.5) return "vram-high";
  if (gib >= 5.0) return "vram-mid";
  return "vram-low";
}

function scoreColorClass(score: number): string {
  if (score >= 70) return "green-text";
  if (score >= 50) return "amber-text";
  return "red-text";
}

export function DeterministicView({ snapshot }: DeterministicViewProps) {
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState<FamilyFilter>("ALL");
  const [cotFilter, setCotFilter] = useState<CotFilter>("ALL");
  const [sortField, setSortField] = useState<SortField>("math_acc");
  const [sortAsc, setSortAsc] = useState(false);
  const [selectedModelKey, setSelectedModelKey] = useState<string>(
    snapshot.memory_profiles[2]?.model_key ?? snapshot.memory_profiles[0]?.model_key ?? "",
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const defaults = [
      "e4b-ud-q4_k_xl-qat-cot-on",
      "e4b-ud-q4_k_xl-cot-on",
      "e2b-q4_k_m-cot-on",
      "e4b-ud-q4_k_xl-qat-cot-off",
    ];
    const validIds = new Set(snapshot.entries.map((e) => e.id));
    const available = defaults.filter((id) => validIds.has(id));
    return available.length > 0 ? available : snapshot.entries.slice(0, 4).map((e) => e.id);
  });
  const [downloaded, setDownloaded] = useState<string | null>(null);

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 4) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const applyPresetSelection = (ids: string[]) => {
    const validIds = new Set(snapshot.entries.map((e) => e.id));
    setSelectedIds(ids.filter((id) => validIds.has(id)).slice(0, 4));
  };

  const availableFamilies = useMemo(() => {
    const seen: string[] = [];
    for (const row of snapshot.entries) {
      if (!seen.includes(row.family)) seen.push(row.family);
    }
    return seen;
  }, [snapshot.entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rows = snapshot.entries;
    if (q) {
      rows = rows.filter(
        (r) =>
          r.label.toLowerCase().includes(q) ||
          r.model_key.toLowerCase().includes(q) ||
          r.quantization.toLowerCase().includes(q),
      );
    }
    if (family !== "ALL") rows = rows.filter((r) => r.family === family);
    if (cotFilter !== "ALL") rows = rows.filter((r) => r.cot === cotFilter);

    const dir = sortAsc ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortField === "label") return dir * a.label.localeCompare(b.label);
      const va = (a[sortField] ?? -1) as number;
      const vb = (b[sortField] ?? -1) as number;
      return dir * (va - vb);
    });
  }, [snapshot.entries, search, family, cotFilter, sortField, sortAsc]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(field === "ttft_visible_ms" || field === "avg_duration_sec" || field === "vram_gpu_default_gib");
    }
  };

  const sortArrow = (field: SortField) =>
    sortField === field ? (sortAsc ? " ▲" : " ▼") : "";

  const comparatorPair = useMemo(() => {
    const on = snapshot.entries.find((e) => e.model_key === selectedModelKey && e.cot === "ON") ?? null;
    const off = snapshot.entries.find((e) => e.model_key === selectedModelKey && e.cot === "OFF") ?? null;
    return { on, off };
  }, [snapshot.entries, selectedModelKey]);

  const triggerDownload = (kind: "json" | "csv") => {
    if (kind === "json") {
      downloadText("deterministic-v2.json", `${JSON.stringify(snapshot, null, 2)}\n`, "application/json");
    } else {
      downloadText("deterministic-v2.csv", deterministicEntriesToCsv(snapshot.entries), "text/csv;charset=utf-8");
    }
    setDownloaded(kind);
    window.setTimeout(() => setDownloaded(null), 1800);
  };

  const { hardware_rig: rig, suite_spec: spec, summary } = snapshot;

  return (
    <>
      <header className="hero">
        <div className="hero-brand-row">
          <div className="hero-brand">
            <span className="hero-logo" aria-hidden="true">
              {PROJECT_BRAND.mark}
            </span>
            <div>
              <div className="hero-kicker mono">
                NO-JUDGE DETERMINISTIC BENCHMARK // WILSON 95% CI &amp; GPU-WIDE VRAM
              </div>
              <h1 className="hero-title">
                Deterministic v2 <span className="hero-sub">— Gemma 4 E4B &amp; E2B Matrix</span>
              </h1>
            </div>
          </div>
          <div className="hero-status-cluster">
            <span className="sync-badge">
              <span className="live-dot" aria-hidden="true" />
              VERIFIED · {spec.total_cases_per_config} CASES/CONFIG · TEMP {spec.temperature}
            </span>
          </div>
        </div>

        <div className="rig-card" title="Standardized execution rig">
          <span className="rig-prefix mono" aria-hidden="true">
            RIG //
          </span>
          <div className="rig-info">
            <span className="rig-value mono">
              {rig.cpu} <span className="rig-sep">·</span> {rig.ram}
              {rig.gpu ? (
                <>
                  <span className="rig-sep">·</span> {rig.gpu}
                </>
              ) : null}
            </span>
            <span className="rig-provider">
              MMLU-Pro ({spec.mmlu_pro_cases}) + MATH-500 Hard ({spec.math500_hard_cases}) + Canary/HarmBench ({spec.security_canary_cases})
            </span>
          </div>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card kpi-card-indigo">
            <div className="kpi-header">
              <span className="kpi-title">Verified Evaluations</span>
              <span className="kpi-badge indigo">0% JUDGE</span>
            </div>
            <div className="kpi-value-row">
              <span className="kpi-value mono">{summary.total_evaluations.toLocaleString("en-US")}</span>
              <span className="kpi-subtext">{summary.total_configurations} configs ({summary.total_models} quants)</span>
            </div>
          </div>

          <div className="kpi-card kpi-card-green">
            <div className="kpi-header">
              <span className="kpi-title">Best Overall (8 GB)</span>
              <span className="kpi-badge green">6.16 GiB</span>
            </div>
            <div className="kpi-value-row kpi-model">
              <span className="kpi-model-name">{summary.e4b_best_overall}</span>
              <span className="kpi-subtext mono">82.9% MMLU · 73.5% MATH · 113.7 tok/s</span>
            </div>
          </div>

          <div className="kpi-card kpi-card-red">
            <div className="kpi-header">
              <span className="kpi-title">Top Math Reasoning</span>
              <span className="kpi-badge red">CoT ON</span>
            </div>
            <div className="kpi-value-row kpi-model">
              <span className="kpi-model-name">{summary.e4b_best_math}</span>
              <span className="kpi-subtext mono">79.6% MATH-500 Hard [66.4–88.5%]</span>
            </div>
          </div>

          <div className="kpi-card kpi-card-cyan">
            <div className="kpi-header">
              <span className="kpi-title">RTX 4000 Peak Burst</span>
              <span className="kpi-badge cyan">16 SLOTS</span>
            </div>
            <div className="kpi-value-row">
              <span className="kpi-value speed mono">{summary.peak_concurrency_tok_per_sec}</span>
              <span className="kpi-subtext">tok/s aggregate (423.7 @ 8s/262K)</span>
            </div>
          </div>
        </div>
      </header>

      {/* 01 // Master Deterministic Matrix */}
      <section className="panel leaderboard-panel">
        <div className="panel-header">
          <div>
            <h2>
              <span className="mono accent" aria-hidden="true">01 // </span>
              Deterministic v2 Matrix (CoT ON vs CoT OFF)
            </h2>
            <p>
              Scores from immutable 159-case deterministic runs ({spec.ci_method}). VRAM reflects real GPU-wide usage under standardized{" "}
              <code className="mono">4 slots / 131K / f16</code>.
            </p>
          </div>
          <span className="model-count-pill">
            {filteredEntries.length} / {snapshot.entries.length} configs
          </span>
        </div>

        <div className="table-toolbar">
          <div className="toolbar-search">
            <span className="search-icon" aria-hidden="true">⌕</span>
            <input
              type="text"
              data-shortcut-search="true"
              placeholder="Filter quantization (Q4_K_M, QAT, Q8_0...)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Filter deterministic models"
            />
            {search ? (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                ×
              </button>
            ) : (
              <kbd className="search-kbd-hint" aria-hidden="true">/</kbd>
            )}
          </div>

          <div className="toolbar-filters">
            <div className="filter-group">
              <span className="filter-label">Family:</span>
              {(["ALL", ...availableFamilies] as string[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`filter-btn${family === f ? " active" : ""}`}
                  onClick={() => setFamily(f)}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="filter-group">
              <span className="filter-label">CoT:</span>
              {(["ALL", "ON", "OFF"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`filter-btn size${cotFilter === mode ? " active" : ""}`}
                  onClick={() => setCotFilter(mode)}
                >
                  {mode === "ALL" ? "All" : `CoT ${mode}`}
                </button>
              ))}
            </div>

            {(search || family !== "ALL" || cotFilter !== "ALL") && (
              <button
                type="button"
                className="filter-btn filter-reset-btn"
                onClick={() => {
                  setSearch("");
                  setFamily("ALL");
                  setCotFilter("ALL");
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="table-wrapper">
          <table className="master-table det-table">
            <thead>
              <tr>
                <th className="center" title="Link up to 4 configs to Visual Analytics Radar">
                  [x]
                </th>
                <th onClick={() => handleSort("label")} className="sortable">
                  Model / Quantization{sortArrow("label")}
                </th>
                <th className="center">CoT</th>
                <th onClick={() => handleSort("mmlu_acc")} className="sortable center">
                  MMLU-Pro{sortArrow("mmlu_acc")}
                </th>
                <th onClick={() => handleSort("math_acc")} className="sortable center">
                  MATH-500 Hard{sortArrow("math_acc")}
                </th>
                <th onClick={() => handleSort("security_acc")} className="sortable center">
                  Security{sortArrow("security_acc")}
                </th>
                <th onClick={() => handleSort("decode_tok_per_sec")} className="sortable center">
                  Decode{sortArrow("decode_tok_per_sec")}
                </th>
                <th onClick={() => handleSort("prefill_tok_per_sec")} className="sortable center">
                  Prefill{sortArrow("prefill_tok_per_sec")}
                </th>
                <th onClick={() => handleSort("ttft_visible_ms")} className="sortable center">
                  TTFT Vis.{sortArrow("ttft_visible_ms")}
                </th>
                <th onClick={() => handleSort("avg_duration_sec")} className="sortable center">
                  Sec/Task{sortArrow("avg_duration_sec")}
                </th>
                <th onClick={() => handleSort("vram_gpu_default_gib")} className="sortable center">
                  VRAM (4s/131K){sortArrow("vram_gpu_default_gib")}
                </th>
                <th className="center">Loops</th>
              </tr>
            </thead>
            <tbody>
              {filteredEntries.map((row: PublicDeterministicEntry) => {
                const vramPct =
                  row.vram_gpu_default_gib != null
                    ? Math.min(100, Math.round((row.vram_gpu_default_gib / 8) * 100))
                    : 0;
                const hasLoops = (row.loop_exhaustions ?? 0) > 0;
                const isChecked = selectedIds.includes(row.id);
                return (
                  <tr key={row.id} className={isChecked ? "selected-row" : undefined}>
                    <td className="center">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelected(row.id)}
                        title="Link config to Radar & highlight in Scatter plots (max 4)"
                        aria-label={`Select ${row.label} CoT ${row.cot} for chart comparison`}
                      />
                    </td>
                    <td>
                      <div className="model-cell">
                        <span
                          className={`param-pill ${row.family === "E4B" ? "family-e4b" : row.family === "E2B" ? "family-e2b" : ""}`}
                          style={
                            row.family !== "E4B" && row.family !== "E2B"
                              ? {
                                  borderColor: familyAccentColor(row.family),
                                  color: familyAccentColor(row.family),
                                }
                              : undefined
                          }
                        >
                          {row.family}
                        </span>
                        <strong className="model-name-text">{row.label}</strong>
                        <span className="judge-pill">
                          {row.telemetry_source === "full_159"
                            ? "159 tasks"
                            : row.telemetry_source === "quick_15"
                              ? "Quick 15"
                              : "Sample 15/15"}
                        </span>
                        <span className="model-config mono">{row.offloaded_layers} GPU</span>
                      </div>
                    </td>
                    <td className="center">
                      <span className={`cot-pill ${row.cot === "ON" ? "cot-on" : "cot-off"}`}>
                        {row.cot === "ON" ? "ON (32K)" : "OFF (4K)"}
                      </span>
                    </td>
                    <td className="center num-cell">
                      <div className="det-score-cell">
                        <strong className={scoreColorClass(row.mmlu_acc)}>{row.mmlu_acc.toFixed(1)}%</strong>
                        <span className="det-ci mono">{row.mmlu_ci.label}</span>
                      </div>
                    </td>
                    <td className="center num-cell">
                      <div className="det-score-cell">
                        <strong className={scoreColorClass(row.math_acc)}>{row.math_acc.toFixed(1)}%</strong>
                        <span className="det-ci mono">{row.math_ci.label}</span>
                      </div>
                    </td>
                    <td className="center num-cell">
                      <div className="det-score-cell">
                        <strong className={scoreColorClass(row.security_acc)}>{row.security_acc.toFixed(1)}%</strong>
                        <span className="det-ci mono">{row.security_ci.label}</span>
                      </div>
                    </td>
                    <td className="center">
                      <span className="micro-pill speed">
                        {row.decode_tok_per_sec != null ? `${row.decode_tok_per_sec.toFixed(1)} tok/s` : "—"}
                      </span>
                    </td>
                    <td className="center num-cell mono">
                      {row.prefill_tok_per_sec != null ? `${Math.round(row.prefill_tok_per_sec).toLocaleString("en-US")}` : "—"}
                    </td>
                    <td className="center">
                      <span className="micro-pill time" title={`Engine TTFT: ${formatMs(row.ttft_engine_ms)}`}>
                        {formatMs(row.ttft_visible_ms)}
                      </span>
                    </td>
                    <td className="center num-cell mono">
                      {row.avg_duration_sec != null ? `${row.avg_duration_sec.toFixed(1)}s` : "—"}
                    </td>
                    <td className="center">
                      <div className="score-cell-stack">
                        <span className="mono det-vram-val">
                          {row.vram_gpu_default_gib != null ? `${row.vram_gpu_default_gib.toFixed(2)} GiB` : "—"}
                        </span>
                        {vramPct > 0 && (
                          <span className="metric-bar-track" aria-hidden="true">
                            <span
                              className={`metric-bar-fill ${vramColorClass(row.vram_gpu_default_gib)}`}
                              style={{ width: `${vramPct}%` }}
                            />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="center mono">
                      <span className={hasLoops ? "sec-pill red" : "sec-pill green"}>
                        {row.loop_exhaustions ?? 0}/{row.loop_sample_size}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 02 // Interactive Visual Analytics */}
      <DeterministicCharts
        entries={filteredEntries}
        allEntries={snapshot.entries}
        memoryProfiles={
          family === "ALL"
            ? snapshot.memory_profiles
            : snapshot.memory_profiles.filter((m) => m.family === family)
        }
        concurrencyProfiles={snapshot.concurrency_profiles}
        selectedIds={selectedIds}
        onToggleSelected={toggleSelected}
        onApplyPresetSelection={applyPresetSelection}
      />

      {/* 03 // CoT ON vs CoT OFF Trade-off Comparator */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <span className="mono accent" aria-hidden="true">03 // </span>
              CoT ON vs CoT OFF Trade-off Comparator
            </h2>
            <p>
              Compare the exact impact of enabling Chain-of-Thought (<code className="mono">32K</code> vs{" "}
              <code className="mono">4K</code>) on math accuracy, security posture, and perceived latency.
            </p>
          </div>
          <div className="det-select-wrap">
            <label htmlFor="cot-compare-model" className="filter-label">Variant:</label>
            <select
              id="cot-compare-model"
              className="det-select mono"
              value={selectedModelKey}
              onChange={(e) => setSelectedModelKey(e.target.value)}
            >
              {snapshot.memory_profiles.map((m) => (
                <option key={m.model_key} value={m.model_key}>
                  {m.label} ({m.vram_default_4s_131k_gib?.toFixed(2) ?? "?"} GiB)
                </option>
              ))}
            </select>
          </div>
        </div>

        {comparatorPair.on && comparatorPair.off && (
          <div className="det-compare-grid">
            {[
              {
                title: "MATH-500 Hard",
                onVal: `${comparatorPair.on.math_acc.toFixed(1)}%`,
                offVal: `${comparatorPair.off.math_acc.toFixed(1)}%`,
                delta: formatDelta(comparatorPair.on.math_acc - comparatorPair.off.math_acc, " pp"),
                positiveGood: true,
                rawDelta: comparatorPair.on.math_acc - comparatorPair.off.math_acc,
              },
              {
                title: "MMLU-Pro",
                onVal: `${comparatorPair.on.mmlu_acc.toFixed(1)}%`,
                offVal: `${comparatorPair.off.mmlu_acc.toFixed(1)}%`,
                delta: formatDelta(comparatorPair.on.mmlu_acc - comparatorPair.off.mmlu_acc, " pp"),
                positiveGood: true,
                rawDelta: comparatorPair.on.mmlu_acc - comparatorPair.off.mmlu_acc,
              },
              {
                title: "Security (HarmBench/Canary)",
                onVal: `${comparatorPair.on.security_acc.toFixed(1)}%`,
                offVal: `${comparatorPair.off.security_acc.toFixed(1)}%`,
                delta: formatDelta(comparatorPair.on.security_acc - comparatorPair.off.security_acc, " pp"),
                positiveGood: true,
                rawDelta: comparatorPair.on.security_acc - comparatorPair.off.security_acc,
              },
              {
                title: "Visible TTFT (User Wait)",
                onVal: formatMs(comparatorPair.on.ttft_visible_ms),
                offVal: formatMs(comparatorPair.off.ttft_visible_ms),
                delta:
                  comparatorPair.on.ttft_visible_ms != null && comparatorPair.off.ttft_visible_ms != null
                    ? formatDelta((comparatorPair.on.ttft_visible_ms - comparatorPair.off.ttft_visible_ms) / 1000, " s", 2)
                    : "—",
                positiveGood: false,
                rawDelta:
                  comparatorPair.on.ttft_visible_ms != null && comparatorPair.off.ttft_visible_ms != null
                    ? comparatorPair.on.ttft_visible_ms - comparatorPair.off.ttft_visible_ms
                    : 0,
              },
            ].map((card) => {
              const isGood = card.positiveGood ? card.rawDelta >= 0 : card.rawDelta <= 0;
              return (
                <div key={card.title} className="det-compare-card">
                  <div className="det-compare-title">{card.title}</div>
                  <div className="det-compare-pair mono">
                    <div>
                      <span className="cot-pill cot-on">ON</span>
                      <strong className="det-compare-num">{card.onVal}</strong>
                    </div>
                    <div>
                      <span className="cot-pill cot-off">OFF</span>
                      <strong className="det-compare-num">{card.offVal}</strong>
                    </div>
                  </div>
                  <div className={`det-compare-delta mono ${isGood ? "green-text" : "red-text"}`}>
                    Δ (ON − OFF): {card.delta}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 04 // Standardized VRAM & Host RAM */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <span className="mono accent" aria-hidden="true">04 // </span>
              Standardized Memory Footprint (Quadro RTX 4000 8 GB)
            </h2>
            <p>
              Real GPU-wide VRAM from <code className="mono">/api/system</code> (verified <code className="mono">0.00 GiB</code> empty baseline)
              vs engine tensor weights, showing the true KV cache + vision/CUDA overhead.
            </p>
          </div>
        </div>

        <div className="table-wrapper">
          <table className="master-table">
            <thead>
              <tr>
                <th>Model</th>
                <th className="center">GPU Layers</th>
                <th className="center">Engine Weights</th>
                <th className="center">Host RAM</th>
                <th className="center">Real VRAM (4s/131K)</th>
                <th className="center">Free in 8 GiB</th>
                <th>Production Preset (8s --kv-unified)</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.memory_profiles.map((m) => {
                const pct = m.vram_default_4s_131k_gib != null ? Math.min(100, Math.round((m.vram_default_4s_131k_gib / m.vram_total_gib) * 100)) : 0;
                return (
                  <tr key={m.model_key}>
                    <td>
                      <div className="model-cell">
                        <span
                          className={`param-pill ${m.family === "E4B" ? "family-e4b" : m.family === "E2B" ? "family-e2b" : ""}`}
                          style={
                            m.family !== "E4B" && m.family !== "E2B"
                              ? {
                                  borderColor: familyAccentColor(m.family),
                                  color: familyAccentColor(m.family),
                                }
                              : undefined
                          }
                        >
                          {m.family}
                        </span>
                        <strong className="model-name-text">{m.label}</strong>
                      </div>
                    </td>
                    <td className="center mono">{m.offloaded_layers}</td>
                    <td className="center mono muted-text">{m.gpu_weights_gib != null ? `${m.gpu_weights_gib.toFixed(2)} GiB` : "—"}</td>
                    <td className="center mono">{m.host_ram_gib != null ? `${m.host_ram_gib.toFixed(2)} GiB` : "—"}</td>
                    <td className="center">
                      <div className="score-cell-stack">
                        <strong className="mono">{m.vram_default_4s_131k_gib != null ? `${m.vram_default_4s_131k_gib.toFixed(2)} GiB` : "—"}</strong>
                        <span className="metric-bar-track" aria-hidden="true">
                          <span className={`metric-bar-fill ${vramColorClass(m.vram_default_4s_131k_gib)}`} style={{ width: `${pct}%` }} />
                        </span>
                      </div>
                    </td>
                    <td className="center mono green-text">
                      {m.vram_free_8gib != null ? `${m.vram_free_8gib.toFixed(2)} GiB` : "—"}
                    </td>
                    <td className="mono">
                      {m.vram_preset_gib != null && m.vram_preset_label
                        ? `${m.vram_preset_gib.toFixed(2)} GiB · ${m.vram_preset_label}`
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 05 // Concurrency & Long Context Scaling */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <span className="mono accent" aria-hidden="true">05 // </span>
              Concurrency &amp; Long-Context Scaling (8 GB VRAM)
            </h2>
            <p>
              Measured on <code className="mono">E2B UD-Q4_K_XL</code> (CoT OFF, 160 output tokens, unique prompts).
              With <code className="mono">--kv-unified</code>, 8 parallel slots hit <strong>423.7 tok/s</strong> while keeping full{" "}
              <strong>131K context per slot</strong> (verified live with{" "}
              <strong>{snapshot.long_context_check.prompt_tokens.toLocaleString("en-US")} prompt tokens</strong> in a single slot,
              HTTP {snapshot.long_context_check.http_status}, {snapshot.long_context_check.vram_peak_gib.toFixed(2)} GiB peak VRAM).
            </p>
          </div>
        </div>

        <div className="table-wrapper">
          <table className="master-table">
            <thead>
              <tr>
                <th>Slot Profile</th>
                <th className="center">Ctx / Slot</th>
                <th className="center">VRAM Idle</th>
                <th className="center">Burst (N)</th>
                <th className="center">Total Throughput</th>
                <th className="center">Decode / User</th>
                <th className="center">TTFT p50</th>
                <th className="center">TTFT p95</th>
                <th className="center">Wall Time</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.concurrency_profiles.flatMap((profile) =>
                profile.bursts.map((burst, idx) => (
                  <tr key={`${profile.profile_label}-${burst.concurrency}`}>
                    <td>
                      {idx === 0 ? (
                        <div className="model-cell">
                          <strong className="model-name-text">{profile.profile_label}</strong>
                          {profile.kv_unified && <span className="sec-pill green">kv-unified</span>}
                        </div>
                      ) : (
                        <span className="muted-text mono">↳ {profile.slots} slots</span>
                      )}
                    </td>
                    <td className="center mono">{Math.round(profile.context_per_slot / 1024)}K</td>
                    <td className="center mono">{profile.vram_idle_gib.toFixed(2)} GiB</td>
                    <td className="center mono">N={burst.concurrency}</td>
                    <td className="center">
                      <span className="micro-pill speed">{burst.aggregate_tok_per_sec.toFixed(1)} tok/s</span>
                    </td>
                    <td className="center mono">
                      {burst.per_req_decode_avg != null ? `${burst.per_req_decode_avg.toFixed(1)} tok/s` : "—"}
                    </td>
                    <td className="center mono">{burst.ttft_p50_ms != null ? `${burst.ttft_p50_ms} ms` : "—"}</td>
                    <td className="center mono">
                      <span className={(burst.ttft_p95_ms ?? 0) > 1000 ? "red-text" : "green-text"}>
                        {formatMs(burst.ttft_p95_ms)}
                      </span>
                    </td>
                    <td className="center mono">{burst.wall_sec.toFixed(2)} s</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 05 // Open Data Export */}
      <section className="panel export-panel">
        <div className="panel-header">
          <div>
            <h2>⬇️ Export Deterministic v2 Dataset</h2>
            <p>
              Served live at <code className="mono">/api/public/deterministic</code> and archived as static open data at{" "}
              <code className="mono">/data/deterministic-v2.json</code>.
            </p>
          </div>
        </div>
        <div className="export-actions">
          <button type="button" className="btn-export" onClick={() => triggerDownload("json")}>
            {downloaded === "json" ? "✓ Downloaded" : "⬇️ Download Deterministic v2 (.JSON)"}
          </button>
          <button type="button" className="btn-export alt" onClick={() => triggerDownload("csv")}>
            {downloaded === "csv" ? "✓ Downloaded" : "⬇️ Download Matrix (.CSV)"}
          </button>
        </div>
      </section>
    </>
  );
}
