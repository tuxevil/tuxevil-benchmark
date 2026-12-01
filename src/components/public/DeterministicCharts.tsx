"use client";

import { useMemo, useState } from "react";
import {
  computeParetoFrontier,
  deterministicIntelligenceScore,
  familyAccentColor,
  latencyResponsivenessScore,
  type DeterministicIntelligenceMetric,
  type PublicConcurrencyProfile,
  type PublicDeterministicEntry,
  type PublicDeterministicMemoryRow,
} from "@/lib/public-deterministic";

interface DeterministicChartsProps {
  entries: PublicDeterministicEntry[];
  allEntries: PublicDeterministicEntry[];
  memoryProfiles: PublicDeterministicMemoryRow[];
  concurrencyProfiles: PublicConcurrencyProfile[];
  selectedIds: string[];
  onToggleSelected: (id: string) => void;
  onApplyPresetSelection: (ids: string[]) => void;
}

const RADAR_COLORS = ["#a78bfa", "#22d3ee", "#22c55e", "#f5ba64"];
const PROFILE_COLORS = ["#94a3b8", "#22d3ee", "#6366f1", "#a78bfa", "#22c55e"];

const METRIC_OPTIONS: Array<{ key: DeterministicIntelligenceMetric; label: string; short: string }> = [
  { key: "academic", label: "Academic Avg (MMLU + MATH)", short: "Academic %" },
  { key: "overall", label: "Overall Avg (3 Suites)", short: "Overall %" },
  { key: "math_acc", label: "MATH-500 Hard", short: "MATH-500 %" },
  { key: "mmlu_acc", label: "MMLU-Pro", short: "MMLU-Pro %" },
  { key: "security_acc", label: "Security (HarmBench/Canary)", short: "Security %" },
];

type CotChartMetric = "math_acc" | "security_acc" | "mmlu_acc" | "ttft_visible_ms";
type ConcurrencyChartMetric = "aggregate_tok_per_sec" | "per_req_decode_avg" | "ttft_p95_ms";

function formatShortLabel(entry: PublicDeterministicEntry): string {
  return `${entry.label} [${entry.cot}]`;
}

function formatMs(ms: number | null): string {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

function diamondPath(cx: number, cy: number, r: number): string {
  return `M ${cx} ${cy - r} L ${cx + r} ${cy} L ${cx} ${cy + r} L ${cx - r} ${cy} Z`;
}

/* ==========================================================================
   1. Speed vs Intelligence (Pareto Frontier Scatter)
   ========================================================================== */

function SpeedVsIntelligenceChart({
  entries,
  metric,
  selectedIds,
  onToggleSelected,
}: {
  entries: PublicDeterministicEntry[];
  metric: DeterministicIntelligenceMetric;
  selectedIds: string[];
  onToggleSelected: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<PublicDeterministicEntry | null>(null);
  const metricMeta = METRIC_OPTIONS.find((m) => m.key === metric) ?? METRIC_OPTIONS[0];

  const width = 540;
  const height = 320;
  const pad = { left: 48, right: 24, top: 20, bottom: 44 };

  const valid = useMemo(
    () => entries.filter((e) => (e.decode_tok_per_sec ?? 0) > 0),
    [entries],
  );

  const frontier = useMemo(() => {
    const pts = valid.map((item) => ({
      x: item.decode_tok_per_sec ?? 0,
      y: deterministicIntelligenceScore(item, metric),
      item,
    }));
    return computeParetoFrontier(pts, "max");
  }, [valid, metric]);

  const frontierIds = useMemo(() => new Set(frontier.map((p) => p.item.id)), [frontier]);

  if (valid.length === 0) {
    return <div className="chart-empty">No models match the active filters for speed plotting.</div>;
  }

  const minX = Math.max(0, Math.floor((Math.min(...valid.map((e) => e.decode_tok_per_sec ?? 80)) - 10) / 10) * 10);
  const maxX = Math.ceil((Math.max(...valid.map((e) => e.decode_tok_per_sec ?? 180)) + 10) / 10) * 10;
  const spanX = Math.max(20, maxX - minX);

  const getX = (v: number) => pad.left + ((v - minX) / spanX) * (width - pad.left - pad.right);
  const getY = (s: number) => height - pad.bottom - (s / 100) * (height - pad.top - pad.bottom);
  const getR = (vram: number | null) => {
    const g = vram ?? 4.5;
    return Math.max(6, Math.min(13, 3.5 + g * 1.25));
  };

  const xTicks = [minX, Math.round(minX + spanX / 3), Math.round(minX + (spanX * 2) / 3), maxX];

  return (
    <div className="chart-body">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={`Scatter plot: Decode speed vs ${metricMeta.label}`}
      >
        {[0, 25, 50, 75, 100].map((s) => (
          <g key={s}>
            <line x1={pad.left} y1={getY(s)} x2={width - pad.right} y2={getY(s)} className="grid-line" />
            <text x={pad.left - 8} y={getY(s) + 3} className="axis-label" textAnchor="end">
              {s}%
            </text>
          </g>
        ))}

        {xTicks.map((v) => (
          <g key={v}>
            <line x1={getX(v)} y1={pad.top} x2={getX(v)} y2={height - pad.bottom} className="grid-line" />
            <text x={getX(v)} y={height - pad.bottom + 16} className="axis-label" textAnchor="middle">
              {v}
            </text>
          </g>
        ))}

        <text x={width / 2} y={height - 6} className="axis-label" textAnchor="middle">
          Decode Speed (tok/s) — Higher is faster →
        </text>
        <text
          x={14}
          y={height / 2}
          className="axis-label"
          textAnchor="middle"
          transform={`rotate(-90 14 ${height / 2})`}
        >
          {metricMeta.short}
        </text>

        {frontier.length >= 2 && (
          <polyline
            fill="none"
            stroke="#22c55e"
            strokeWidth={1.6}
            strokeDasharray="5 4"
            strokeOpacity={0.75}
            points={frontier.map((p) => `${getX(p.x)},${getY(p.y)}`).join(" ")}
          />
        )}

        {valid.map((m) => {
          const cx = getX(m.decode_tok_per_sec ?? 0);
          const cy = getY(deterministicIntelligenceScore(m, metric));
          const r = getR(m.vram_gpu_default_gib);
          const color = familyAccentColor(m.family);
          const isHovered = hovered?.id === m.id;
          const isSelected = selectedIds.includes(m.id);
          const isFrontier = frontierIds.has(m.id);

          return (
            <g
              key={m.id}
              onMouseEnter={() => setHovered(m)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onToggleSelected(m.id)}
              style={{ cursor: "pointer" }}
            >
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={r + 4.5}
                  fill="none"
                  stroke="#f5ba64"
                  strokeWidth={1.8}
                  strokeDasharray="3 2"
                />
              )}
              {m.cot === "ON" ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHovered ? r + 2.5 : r}
                  fill={color}
                  fillOpacity={isHovered ? 0.92 : isFrontier ? 0.78 : 0.45}
                  stroke={isFrontier ? "#22c55e" : color}
                  strokeWidth={isHovered ? 2.5 : isFrontier ? 2 : 1.3}
                />
              ) : (
                <path
                  d={diamondPath(cx, cy, isHovered ? r + 2.5 : r)}
                  fill={color}
                  fillOpacity={isHovered ? 0.9 : isFrontier ? 0.7 : 0.35}
                  stroke={isFrontier ? "#22c55e" : color}
                  strokeWidth={isHovered ? 2.4 : isFrontier ? 1.9 : 1.3}
                />
              )}
              {(isHovered || isFrontier) && (
                <text
                  x={cx}
                  y={cy - r - 6}
                  className={isHovered ? "bubble-label" : "det-chart-tag"}
                  textAnchor="middle"
                >
                  {m.family} {m.quantization} {m.label.includes("QAT") ? "QAT" : ""} ({m.cot})
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div className="det-chart-legend">
        {Array.from(new Set(valid.map((m) => m.family))).map((fam) => (
          <span key={fam}>
            <i className="det-swatch" style={{ background: familyAccentColor(fam) }} /> {fam}
          </span>
        ))}
        <span>● CoT ON</span>
        <span>◆ CoT OFF</span>
        <span className="green-text">┄ Pareto Frontier</span>
        <span className="muted-text">(click point to link Radar)</span>
      </div>

      {hovered && (
        <div className="chart-tooltip">
          <div className="tooltip-title">{formatShortLabel(hovered)}</div>
          <div>
            {metricMeta.short}:{" "}
            <span className="mono highlight">
              {deterministicIntelligenceScore(hovered, metric).toFixed(1)}%
            </span>
          </div>
          <div>
            MMLU / MATH / Sec:{" "}
            <span className="mono">
              {hovered.mmlu_acc.toFixed(1)}% · {hovered.math_acc.toFixed(1)}% · {hovered.security_acc.toFixed(1)}%
            </span>
          </div>
          <div>
            Decode / Prefill:{" "}
            <span className="mono accent">
              {hovered.decode_tok_per_sec?.toFixed(1)} tok/s · {hovered.prefill_tok_per_sec ? Math.round(hovered.prefill_tok_per_sec) : "—"} tok/s
            </span>
          </div>
          <div>
            TTFT Vis / VRAM:{" "}
            <span className="mono">
              {formatMs(hovered.ttft_visible_ms)} · {hovered.vram_gpu_default_gib?.toFixed(2) ?? "—"} GiB
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   2. VRAM Efficiency (Intelligence vs Real GPU-wide VRAM on 8 GB)
   ========================================================================== */

function VramEfficiencyChart({
  entries,
  metric,
  selectedIds,
  onToggleSelected,
}: {
  entries: PublicDeterministicEntry[];
  metric: DeterministicIntelligenceMetric;
  selectedIds: string[];
  onToggleSelected: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<PublicDeterministicEntry | null>(null);
  const metricMeta = METRIC_OPTIONS.find((m) => m.key === metric) ?? METRIC_OPTIONS[0];

  const width = 540;
  const height = 320;
  const pad = { left: 48, right: 24, top: 20, bottom: 44 };

  const valid = useMemo(
    () => entries.filter((e) => (e.vram_gpu_default_gib ?? 0) > 0),
    [entries],
  );

  const frontier = useMemo(() => {
    const pts = valid.map((item) => ({
      x: item.vram_gpu_default_gib ?? 8,
      y: deterministicIntelligenceScore(item, metric),
      item,
    }));
    return computeParetoFrontier(pts, "min");
  }, [valid, metric]);

  const frontierIds = useMemo(() => new Set(frontier.map((p) => p.item.id)), [frontier]);

  if (valid.length === 0) {
    return <div className="chart-empty">No VRAM measurements available for current filter.</div>;
  }

  const minX = 3;
  const maxX = 8.2;
  const getX = (gib: number) => pad.left + ((gib - minX) / (maxX - minX)) * (width - pad.left - pad.right);
  const getY = (s: number) => height - pad.bottom - (s / 100) * (height - pad.top - pad.bottom);
  const getR = (tok: number | null) => {
    const speed = tok ?? 110;
    return Math.max(6, Math.min(13, 3 + speed / 18));
  };

  return (
    <div className="chart-body">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={`Scatter plot: Real VRAM vs ${metricMeta.label}`}
      >
        {[0, 25, 50, 75, 100].map((s) => (
          <g key={s}>
            <line x1={pad.left} y1={getY(s)} x2={width - pad.right} y2={getY(s)} className="grid-line" />
            <text x={pad.left - 8} y={getY(s) + 3} className="axis-label" textAnchor="end">
              {s}%
            </text>
          </g>
        ))}

        {[3, 4, 5, 6, 7, 8].map((g) => (
          <g key={g}>
            <line
              x1={getX(g)}
              y1={pad.top}
              x2={getX(g)}
              y2={height - pad.bottom}
              className={g === 8 ? "det-limit-line" : "grid-line"}
            />
            <text
              x={getX(g)}
              y={height - pad.bottom + 16}
              className={g === 8 ? "axis-label red-fill" : "axis-label"}
              textAnchor="middle"
            >
              {g} GiB
            </text>
          </g>
        ))}

        <text x={getX(8) - 4} y={pad.top + 12} className="det-limit-tag" textAnchor="end">
          RTX 4000 8 GiB cap
        </text>

        <text x={width / 2} y={height - 6} className="axis-label" textAnchor="middle">
          ← Smaller footprint · Real GPU-wide VRAM (4 slots / 131K / f16)
        </text>
        <text
          x={14}
          y={height / 2}
          className="axis-label"
          textAnchor="middle"
          transform={`rotate(-90 14 ${height / 2})`}
        >
          {metricMeta.short}
        </text>

        {frontier.length >= 2 && (
          <polyline
            fill="none"
            stroke="#22c55e"
            strokeWidth={1.6}
            strokeDasharray="5 4"
            strokeOpacity={0.75}
            points={frontier.map((p) => `${getX(p.x)},${getY(p.y)}`).join(" ")}
          />
        )}

        {valid.map((m) => {
          const cx = getX(m.vram_gpu_default_gib ?? 0);
          const cy = getY(deterministicIntelligenceScore(m, metric));
          const r = getR(m.decode_tok_per_sec);
          const color = familyAccentColor(m.family);
          const isHovered = hovered?.id === m.id;
          const isSelected = selectedIds.includes(m.id);
          const isFrontier = frontierIds.has(m.id);

          return (
            <g
              key={m.id}
              onMouseEnter={() => setHovered(m)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onToggleSelected(m.id)}
              style={{ cursor: "pointer" }}
            >
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={r + 4.5}
                  fill="none"
                  stroke="#f5ba64"
                  strokeWidth={1.8}
                  strokeDasharray="3 2"
                />
              )}
              {m.cot === "ON" ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHovered ? r + 2.5 : r}
                  fill={color}
                  fillOpacity={isHovered ? 0.92 : isFrontier ? 0.78 : 0.45}
                  stroke={isFrontier ? "#22c55e" : color}
                  strokeWidth={isHovered ? 2.5 : isFrontier ? 2 : 1.3}
                />
              ) : (
                <path
                  d={diamondPath(cx, cy, isHovered ? r + 2.5 : r)}
                  fill={color}
                  fillOpacity={isHovered ? 0.9 : isFrontier ? 0.7 : 0.35}
                  stroke={isFrontier ? "#22c55e" : color}
                  strokeWidth={isHovered ? 2.4 : isFrontier ? 1.9 : 1.3}
                />
              )}
              {(isHovered || isFrontier) && (
                <text
                  x={cx}
                  y={cy - r - 6}
                  className={isHovered ? "bubble-label" : "det-chart-tag"}
                  textAnchor="middle"
                >
                  {m.family} {m.quantization} {m.label.includes("QAT") ? "QAT" : ""} ({m.cot})
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div className="det-chart-legend">
        <span>Bubble size = Decode tok/s</span>
        <span className="green-text">┄ Best Score / GiB Frontier</span>
        <span className="red-text">│ 8 GiB Hardware Cap</span>
      </div>

      {hovered && (
        <div className="chart-tooltip">
          <div className="tooltip-title">{formatShortLabel(hovered)}</div>
          <div>
            Real VRAM: <span className="mono highlight">{hovered.vram_gpu_default_gib?.toFixed(2)} GiB</span>{" "}
            (Free: <span className="mono">{(8 - (hovered.vram_gpu_default_gib ?? 0)).toFixed(2)} GiB</span>)
          </div>
          <div>
            {metricMeta.short}:{" "}
            <span className="mono accent">{deterministicIntelligenceScore(hovered, metric).toFixed(1)}%</span>
          </div>
          <div>
            Efficiency:{" "}
            <span className="mono star">
              {hovered.vram_gpu_default_gib
                ? `${(deterministicIntelligenceScore(hovered, metric) / hovered.vram_gpu_default_gib).toFixed(1)} pts/GiB`
                : "—"}
            </span>
          </div>
          <div>
            Decode: <span className="mono">{hovered.decode_tok_per_sec?.toFixed(1) ?? "—"} tok/s</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   3. CoT ON vs CoT OFF Dumbbell Chart (All Variants)
   ========================================================================== */

function CotDeltaDumbbellChart({
  allEntries,
  memoryProfiles,
}: {
  allEntries: PublicDeterministicEntry[];
  memoryProfiles: PublicDeterministicMemoryRow[];
}) {
  const [cotMetric, setCotMetric] = useState<CotChartMetric>("math_acc");
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const pairs = useMemo(() => {
    return memoryProfiles
      .map((profile) => {
        const on = allEntries.find((e) => e.model_key === profile.model_key && e.cot === "ON");
        const off = allEntries.find((e) => e.model_key === profile.model_key && e.cot === "OFF");
        if (!on || !off) return null;
        const onRaw = cotMetric === "ttft_visible_ms" ? (on.ttft_visible_ms ?? 0) / 1000 : on[cotMetric];
        const offRaw = cotMetric === "ttft_visible_ms" ? (off.ttft_visible_ms ?? 0) / 1000 : off[cotMetric];
        return {
          key: profile.model_key,
          label: profile.label,
          family: profile.family,
          onVal: onRaw,
          offVal: offRaw,
          delta: onRaw - offRaw,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [allEntries, memoryProfiles, cotMetric]);

  const isLatency = cotMetric === "ttft_visible_ms";
  const maxDomain = isLatency ? Math.max(12, Math.ceil(Math.max(...pairs.map((p) => Math.max(p.onVal, p.offVal))))) : 100;
  const width = 540;
  const rowH = 26;
  const pad = { left: 162, right: 64, top: 20, bottom: 32 };
  const height = pad.top + pad.bottom + pairs.length * rowH;

  const getX = (v: number) => pad.left + (Math.max(0, Math.min(maxDomain, v)) / maxDomain) * (width - pad.left - pad.right);
  const ticks = isLatency ? [0, 3, 6, 9, 12] : [0, 25, 50, 75, 100];

  return (
    <div className="chart-body">
      <div className="det-mini-pills">
        {(
          [
            { key: "math_acc", label: "MATH-500" },
            { key: "security_acc", label: "Security" },
            { key: "mmlu_acc", label: "MMLU-Pro" },
            { key: "ttft_visible_ms", label: "TTFT Visible (s)" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            className={`filter-btn${cotMetric === opt.key ? " active" : ""}`}
            onClick={() => setCotMetric(opt.key)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={`CoT OFF to ON shift for ${cotMetric}`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={getX(t)} y1={pad.top - 6} x2={getX(t)} y2={height - pad.bottom + 4} className="grid-line" />
            <text x={getX(t)} y={height - 10} className="axis-label" textAnchor="middle">
              {isLatency ? `${t}s` : `${t}%`}
            </text>
          </g>
        ))}

        {pairs.map((p, idx) => {
          const y = pad.top + idx * rowH + rowH / 2;
          const xOff = getX(p.offVal);
          const xOn = getX(p.onVal);
          const good = isLatency ? p.delta <= 0 : p.delta >= 0;
          const lineColor = good ? "#22c55e" : "#ef4444";
          const isHov = hoveredKey === p.key;

          return (
            <g
              key={p.key}
              onMouseEnter={() => setHoveredKey(p.key)}
              onMouseLeave={() => setHoveredKey(null)}
              style={{ cursor: "pointer" }}
            >
              {isHov && (
                <rect
                  x={4}
                  y={y - rowH / 2 + 2}
                  width={width - 8}
                  height={rowH - 4}
                  rx={5}
                  fill="rgb(99 102 241 / 12%)"
                />
              )}
              <text x={pad.left - 10} y={y + 3.5} className="det-row-label" textAnchor="end">
                {p.label}
              </text>
              <line
                x1={xOff}
                y1={y}
                x2={xOn}
                y2={y}
                stroke={lineColor}
                strokeWidth={isHov ? 3.5 : 2.2}
                strokeOpacity={0.85}
              />
              <circle cx={xOff} cy={y} r={isHov ? 5 : 4} fill="#94a3b8" stroke="var(--surface)" strokeWidth={1.2} />
              <circle cx={xOn} cy={y} r={isHov ? 5.5 : 4.5} fill="#a78bfa" stroke="var(--surface)" strokeWidth={1.2} />
              <text
                x={width - 8}
                y={y + 3.5}
                className={`det-delta-label ${good ? "green-fill" : "red-fill"}`}
                textAnchor="end"
              >
                {p.delta >= 0 ? "+" : ""}
                {isLatency ? `${p.delta.toFixed(1)}s` : `${p.delta.toFixed(1)}`}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="det-chart-legend">
        <span><i className="det-swatch" style={{ background: "#94a3b8" }} /> CoT OFF (4K)</span>
        <span><i className="det-swatch" style={{ background: "#a78bfa" }} /> CoT ON (32K)</span>
        <span className="green-text">━ Gain with CoT</span>
        <span className="red-text">━ Cost / Drop with CoT</span>
      </div>
    </div>
  );
}

/* ==========================================================================
   4. Multi-Axis Performance Radar (Linked to [x] selection, up to 4)
   ========================================================================== */

function DeterministicRadarChart({
  allEntries,
  selectedIds,
  onApplyPresetSelection,
}: {
  allEntries: PublicDeterministicEntry[];
  selectedIds: string[];
  onApplyPresetSelection: (ids: string[]) => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const selected = useMemo(() => {
    const byId = new Map(allEntries.map((e) => [e.id, e]));
    return selectedIds
      .map((id) => byId.get(id))
      .filter((x): x is PublicDeterministicEntry => x != null)
      .slice(0, 4);
  }, [allEntries, selectedIds]);

  const maxDecode = useMemo(
    () => Math.max(...allEntries.map((e) => e.decode_tok_per_sec ?? 0), 175),
    [allEntries],
  );

  const width = 440;
  const height = 340;
  const cx = width / 2;
  const cy = height / 2 - 4;
  const radius = 112;

  const axes = [
    { label: "MMLU-Pro", angle: -Math.PI / 2, getVal: (m: PublicDeterministicEntry) => m.mmlu_acc },
    { label: "MATH-500", angle: -Math.PI / 6, getVal: (m: PublicDeterministicEntry) => m.math_acc },
    { label: "Security", angle: Math.PI / 6, getVal: (m: PublicDeterministicEntry) => m.security_acc },
    {
      label: "Decode Speed",
      angle: Math.PI / 2,
      getVal: (m: PublicDeterministicEntry) => Math.min(100, ((m.decode_tok_per_sec ?? 0) / maxDecode) * 100),
    },
    {
      label: "VRAM Free",
      angle: (5 * Math.PI) / 6,
      getVal: (m: PublicDeterministicEntry) =>
        m.vram_gpu_default_gib != null ? Math.max(0, Math.min(100, ((8 - m.vram_gpu_default_gib) / 8) * 100)) : 0,
    },
    {
      label: "Responsiveness",
      angle: (-5 * Math.PI) / 6,
      getVal: (m: PublicDeterministicEntry) => latencyResponsivenessScore(m.ttft_visible_ms),
    },
  ];

  const getPoint = (val: number, angle: number) => {
    const r = (Math.max(0, Math.min(100, val)) / 100) * radius;
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  };

  // Bring hovered polygon to top while preserving each model's original color index
  const indexedModels = useMemo(() => {
    const withIdx = selected.map((m, idx) => ({ m, colorIdx: idx }));
    if (!hoveredId) return withIdx;
    return [
      ...withIdx.filter((item) => item.m.id !== hoveredId),
      ...withIdx.filter((item) => item.m.id === hoveredId),
    ];
  }, [selected, hoveredId]);

  const presets = [
    {
      label: "Top 4 Champions",
      ids: [
        "e4b-ud-q4_k_xl-qat-cot-on",
        "e4b-ud-q4_k_xl-cot-on",
        "e2b-q4_k_m-cot-on",
        "e4b-ud-q4_k_xl-qat-cot-off",
      ],
    },
    {
      label: "E4B QAT: ON vs OFF",
      ids: [
        "e4b-ud-q4_k_xl-qat-cot-on",
        "e4b-ud-q4_k_xl-qat-cot-off",
        "e2b-q4_k_m-cot-on",
        "e2b-q4_k_m-cot-off",
      ],
    },
    {
      label: "E2B Quants (ON)",
      ids: [
        "e2b-q4_k_m-cot-on",
        "e2b-q5_k_m-cot-on",
        "e2b-q6_k-cot-on",
        "e2b-q8_0-cot-on",
      ],
    },
  ];

  return (
    <div className="chart-body radar-body">
      <div className="det-mini-pills">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="filter-btn"
            onClick={() => onApplyPresetSelection(preset.ids)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {selected.length === 0 ? (
        <div className="chart-empty">
          Tick checkboxes [x] in the matrix above (or pick a preset) to compare up to 4 configs.
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label="6-axis radar comparison">
            {[0.25, 0.5, 0.75, 1].map((level) => (
              <polygon
                key={level}
                points={axes
                  .map((a) => {
                    const p = getPoint(level * 100, a.angle);
                    return `${p.x},${p.y}`;
                  })
                  .join(" ")}
                className="radar-grid"
              />
            ))}

            {axes.map((a) => {
              const pt = getPoint(100, a.angle);
              const labelPt = getPoint(126, a.angle);
              return (
                <g key={a.label}>
                  <line x1={cx} y1={cy} x2={pt.x} y2={pt.y} className="radar-axis" />
                  <text
                    x={labelPt.x}
                    y={labelPt.y + 3}
                    className="axis-label"
                    textAnchor={Math.abs(labelPt.x - cx) < 12 ? "middle" : labelPt.x > cx ? "start" : "end"}
                  >
                    {a.label}
                  </text>
                </g>
              );
            })}

            {indexedModels.map(({ m, colorIdx }) => {
              const color = RADAR_COLORS[colorIdx % RADAR_COLORS.length];
              const isHov = hoveredId === m.id;
              const points = axes
                .map((a) => {
                  const p = getPoint(a.getVal(m), a.angle);
                  return `${p.x},${p.y}`;
                })
                .join(" ");
              return (
                <g key={m.id} style={{ cursor: "pointer" }}>
                  <polygon
                    points={points}
                    fill={color}
                    fillOpacity={isHov ? 0.48 : hoveredId ? 0.1 : 0.22}
                    stroke={color}
                    strokeWidth={isHov ? 3 : 2}
                    onMouseEnter={() => setHoveredId(m.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  />
                  {axes.map((a) => {
                    const p = getPoint(a.getVal(m), a.angle);
                    return <circle key={a.label} cx={p.x} cy={p.y} r={isHov ? 4 : 3} fill={color} />;
                  })}
                </g>
              );
            })}
          </svg>

          <div className="chart-legend">
            {selected.map((m, idx) => {
              const color = RADAR_COLORS[idx % RADAR_COLORS.length];
              const isHov = hoveredId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`legend-item${isHov ? " hovered" : ""}`}
                  onMouseEnter={() => setHoveredId(m.id)}
                  onMouseLeave={() => setHoveredId(null)}
                >
                  <span className="legend-dot" style={{ backgroundColor: color }} />
                  <span className="legend-name">{formatShortLabel(m)}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/* ==========================================================================
   5. Real VRAM Breakdown (Engine Weights vs KV/Vision Overhead on 8 GiB)
   ========================================================================== */

function VramBreakdownChart({ memoryProfiles }: { memoryProfiles: PublicDeterministicMemoryRow[] }) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const sorted = useMemo(
    () =>
      [...memoryProfiles].sort(
        (a, b) => (b.vram_default_4s_131k_gib ?? 0) - (a.vram_default_4s_131k_gib ?? 0),
      ),
    [memoryProfiles],
  );

  const width = 540;
  const rowH = 26;
  const pad = { left: 162, right: 66, top: 18, bottom: 32 };
  const height = pad.top + pad.bottom + sorted.length * rowH;
  const cap = 8;

  const getX = (gib: number) => pad.left + (Math.max(0, Math.min(cap, gib)) / cap) * (width - pad.left - pad.right);
  const hoveredRow = sorted.find((m) => m.model_key === hoveredKey) ?? null;

  return (
    <div className="chart-body">
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label="VRAM breakdown over 8 GiB">
        {[0, 2, 4, 6, 8].map((g) => (
          <g key={g}>
            <line
              x1={getX(g)}
              y1={pad.top - 4}
              x2={getX(g)}
              y2={height - pad.bottom + 4}
              className={g === 8 ? "det-limit-line" : "grid-line"}
            />
            <text
              x={getX(g)}
              y={height - 10}
              className={g === 8 ? "axis-label red-fill" : "axis-label"}
              textAnchor="middle"
            >
              {g} GiB
            </text>
          </g>
        ))}

        {sorted.map((m, idx) => {
          const y = pad.top + idx * rowH + 5;
          const barH = rowH - 10;
          const totalUsed = m.vram_default_4s_131k_gib ?? 0;
          const weights = Math.min(totalUsed, m.gpu_weights_gib ?? 0);
          const x0 = getX(0);
          const xWeights = getX(weights);
          const xTotal = getX(totalUsed);
          const xPreset = m.vram_preset_gib != null ? getX(m.vram_preset_gib) : null;
          const isHov = hoveredKey === m.model_key;

          return (
            <g
              key={m.model_key}
              onMouseEnter={() => setHoveredKey(m.model_key)}
              onMouseLeave={() => setHoveredKey(null)}
              style={{ cursor: "pointer" }}
            >
              <text x={pad.left - 10} y={y + barH - 3} className="det-row-label" textAnchor="end">
                {m.label}
              </text>
              {/* Full 8 GiB background track */}
              <rect
                x={x0}
                y={y}
                width={getX(8) - x0}
                height={barH}
                rx={4}
                fill="rgb(148 163 184 / 10%)"
                stroke={isHov ? "var(--line-strong)" : "transparent"}
              />
              {/* Engine Weights */}
              <rect x={x0} y={y} width={Math.max(0, xWeights - x0)} height={barH} rx={3} fill="#6366f1" fillOpacity={0.9} />
              {/* KV + Vision + CUDA overhead */}
              <rect
                x={xWeights}
                y={y}
                width={Math.max(0, xTotal - xWeights)}
                height={barH}
                rx={2}
                fill="#f5ba64"
                fillOpacity={0.8}
              />
              {/* 8-slot preset marker */}
              {xPreset != null && (
                <path d={diamondPath(xPreset, y + barH / 2, 5.2)} fill="#22c55e" stroke="var(--surface)" strokeWidth={1.2} />
              )}
              <text x={width - 8} y={y + barH - 3} className="det-delta-label" textAnchor="end">
                {totalUsed.toFixed(2)}G
              </text>
            </g>
          );
        })}
      </svg>

      <div className="det-chart-legend">
        <span><i className="det-swatch" style={{ background: "#6366f1" }} /> Engine GPU Weights</span>
        <span><i className="det-swatch" style={{ background: "#f5ba64" }} /> KV Cache + Vision + CUDA</span>
        <span><i className="det-swatch" style={{ background: "#22c55e" }} /> 8-Slot Preset</span>
      </div>

      {hoveredRow && (
        <div className="chart-tooltip">
          <div className="tooltip-title">{hoveredRow.label}</div>
          <div>
            Engine Weights: <span className="mono">{hoveredRow.gpu_weights_gib?.toFixed(2) ?? "—"} GiB</span>
          </div>
          <div>
            KV + Vision Overhead:{" "}
            <span className="mono star">
              {hoveredRow.vram_default_4s_131k_gib != null && hoveredRow.gpu_weights_gib != null
                ? `${(hoveredRow.vram_default_4s_131k_gib - hoveredRow.gpu_weights_gib).toFixed(2)} GiB`
                : "—"}
            </span>
          </div>
          <div>
            Real VRAM (4s/131K):{" "}
            <span className="mono highlight">{hoveredRow.vram_default_4s_131k_gib?.toFixed(2)} GiB</span> · Free:{" "}
            <span className="mono">{hoveredRow.vram_free_8gib?.toFixed(2)} GiB</span>
          </div>
          <div>
            Host RAM: <span className="mono">{hoveredRow.host_ram_gib?.toFixed(2) ?? "—"} GiB</span>
          </div>
          {hoveredRow.vram_preset_gib != null && (
            <div>
              Preset: <span className="mono accent">{hoveredRow.vram_preset_gib.toFixed(2)} GiB ({hoveredRow.vram_preset_label})</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   6. Concurrency Scaling Line Chart (Throughput / User Speed / TTFT p95)
   ========================================================================== */

function ConcurrencyScalingChart({ profiles }: { profiles: PublicConcurrencyProfile[] }) {
  const [metric, setMetric] = useState<ConcurrencyChartMetric>("aggregate_tok_per_sec");
  const [hovered, setHovered] = useState<{
    profile: PublicConcurrencyProfile;
    concurrency: number;
    aggregate: number;
    perUser: number | null;
    ttftP95: number | null;
    wallSec: number;
  } | null>(null);

  const width = 540;
  const height = 310;
  const pad = { left: 54, right: 24, top: 20, bottom: 42 };

  const allN = [1, 2, 4, 8, 12, 16];
  const maxY = useMemo(() => {
    const vals = profiles.flatMap((p) =>
      p.bursts.map((b) => (b[metric] ?? 0) as number),
    );
    const top = Math.max(...vals, 100);
    if (metric === "ttft_p95_ms") return Math.ceil(top / 500) * 500;
    if (metric === "per_req_decode_avg") return Math.ceil(top / 20) * 20;
    return Math.ceil(top / 100) * 100;
  }, [profiles, metric]);

  const getX = (n: number) => pad.left + ((n - 1) / (16 - 1)) * (width - pad.left - pad.right);
  const getY = (v: number) => height - pad.bottom - (Math.max(0, v) / maxY) * (height - pad.top - pad.bottom);

  const yTicks = [0, Math.round(maxY * 0.25), Math.round(maxY * 0.5), Math.round(maxY * 0.75), maxY];
  const yLabel =
    metric === "aggregate_tok_per_sec"
      ? "Total Throughput (tok/s)"
      : metric === "per_req_decode_avg"
        ? "Decode / User (tok/s)"
        : "TTFT p95 Latency (ms)";

  return (
    <div className="chart-body">
      <div className="det-mini-pills">
        {(
          [
            { key: "aggregate_tok_per_sec", label: "Total Throughput" },
            { key: "per_req_decode_avg", label: "Speed / User" },
            { key: "ttft_p95_ms", label: "TTFT p95 (Queue Wall)" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            className={`filter-btn${metric === opt.key ? " active" : ""}`}
            onClick={() => setMetric(opt.key)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label={`Concurrency scaling: ${yLabel}`}>
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={pad.left} y1={getY(t)} x2={width - pad.right} y2={getY(t)} className="grid-line" />
            <text x={pad.left - 8} y={getY(t) + 3} className="axis-label" textAnchor="end">
              {t}
            </text>
          </g>
        ))}

        {allN.map((n) => (
          <g key={n}>
            <line x1={getX(n)} y1={pad.top} x2={getX(n)} y2={height - pad.bottom} className="grid-line" />
            <text x={getX(n)} y={height - pad.bottom + 16} className="axis-label" textAnchor="middle">
              N={n}
            </text>
          </g>
        ))}

        <text x={width / 2} y={height - 6} className="axis-label" textAnchor="middle">
          Simultaneous Requests (N)
        </text>
        <text
          x={14}
          y={height / 2}
          className="axis-label"
          textAnchor="middle"
          transform={`rotate(-90 14 ${height / 2})`}
        >
          {yLabel}
        </text>

        {profiles.map((profile, pIdx) => {
          const color = PROFILE_COLORS[pIdx % PROFILE_COLORS.length];
          const pts = profile.bursts
            .filter((b) => b[metric] != null)
            .sort((a, b) => a.concurrency - b.concurrency);
          const isUnified = profile.kv_unified;

          return (
            <g key={profile.profile_label}>
              <polyline
                fill="none"
                stroke={color}
                strokeWidth={isUnified ? 2.8 : 2}
                strokeDasharray={isUnified ? "6 3" : undefined}
                points={pts.map((b) => `${getX(b.concurrency)},${getY(b[metric] as number)}`).join(" ")}
              />
              {pts.map((b) => {
                const cx = getX(b.concurrency);
                const cy = getY(b[metric] as number);
                const isHov =
                  hovered?.profile.profile_label === profile.profile_label &&
                  hovered?.concurrency === b.concurrency;
                return (
                  <circle
                    key={`${profile.profile_label}-${b.concurrency}`}
                    cx={cx}
                    cy={cy}
                    r={isHov ? 6 : 4}
                    fill={color}
                    stroke="var(--surface)"
                    strokeWidth={1.3}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() =>
                      setHovered({
                        profile,
                        concurrency: b.concurrency,
                        aggregate: b.aggregate_tok_per_sec,
                        perUser: b.per_req_decode_avg,
                        ttftP95: b.ttft_p95_ms,
                        wallSec: b.wall_sec,
                      })
                    }
                    onMouseLeave={() => setHovered(null)}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>

      <div className="det-chart-legend">
        {profiles.map((p, idx) => (
          <span key={p.profile_label}>
            <i className="det-swatch" style={{ background: PROFILE_COLORS[idx % PROFILE_COLORS.length] }} />
            {p.slots}s{p.kv_unified ? " 262K unified" : ""}
          </span>
        ))}
      </div>

      {hovered && (
        <div className="chart-tooltip">
          <div className="tooltip-title">
            {hovered.profile.profile_label} · N={hovered.concurrency}
          </div>
          <div>
            Total Throughput: <span className="mono highlight">{hovered.aggregate.toFixed(1)} tok/s</span>
          </div>
          <div>
            Decode / User: <span className="mono accent">{hovered.perUser?.toFixed(1) ?? "—"} tok/s</span>
          </div>
          <div>
            TTFT p95: <span className="mono">{formatMs(hovered.ttftP95)}</span> · Wall:{" "}
            <span className="mono">{hovered.wallSec.toFixed(2)}s</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   Main Visual Analytics Panel
   ========================================================================== */

export function DeterministicCharts({
  entries,
  allEntries,
  memoryProfiles,
  concurrencyProfiles,
  selectedIds,
  onToggleSelected,
  onApplyPresetSelection,
}: DeterministicChartsProps) {
  const [metric, setMetric] = useState<DeterministicIntelligenceMetric>("academic");

  return (
    <section className="panel analytics-panel">
      <div className="panel-header">
        <div>
          <h2>
            <span className="mono accent" aria-hidden="true">02 // </span>
            Interactive Visual Analytics (Speed · Efficiency · CoT · VRAM · Concurrency)
          </h2>
          <p>
            Scatter plots react to your active table filters. Click any bubble or tick{" "}
            <span className="mono">[x]</span> in the matrix above to link up to 4 configs into the Radar.
          </p>
        </div>

        <div className="det-select-wrap">
          <label htmlFor="det-chart-metric" className="filter-label">Intelligence Axis:</label>
          <select
            id="det-chart-metric"
            className="det-select mono"
            value={metric}
            onChange={(e) => setMetric(e.target.value as DeterministicIntelligenceMetric)}
          >
            {METRIC_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="charts-grid">
        <div className="chart-card">
          <div className="chart-card-header">
            <h3>⚡ Speed vs. Intelligence (Pareto Frontier)</h3>
            <p>X: Decode tok/s · Y: Selected Intelligence · Size: Real VRAM (GiB)</p>
          </div>
          <SpeedVsIntelligenceChart
            entries={entries}
            metric={metric}
            selectedIds={selectedIds}
            onToggleSelected={onToggleSelected}
          />
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <h3>💾 VRAM Efficiency on 8 GB (Score vs. Real Footprint)</h3>
            <p>X: Real GPU-wide VRAM (4s/131K) · Y: Selected Intelligence · Size: Decode Speed</p>
          </div>
          <VramEfficiencyChart
            entries={entries}
            metric={metric}
            selectedIds={selectedIds}
            onToggleSelected={onToggleSelected}
          />
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <h3>🧠 CoT ON vs. CoT OFF Impact Across All 12 Variants</h3>
            <p>Exact shift from CoT OFF (4K) → CoT ON (32K) per quantization</p>
          </div>
          <CotDeltaDumbbellChart allEntries={allEntries} memoryProfiles={memoryProfiles} />
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <h3>🎯 6-Axis Performance Radar ({selectedIds.length}/4 linked)</h3>
            <p>MMLU · MATH · Security · Decode Speed · VRAM Free · Responsiveness</p>
          </div>
          <DeterministicRadarChart
            allEntries={allEntries}
            selectedIds={selectedIds}
            onApplyPresetSelection={onApplyPresetSelection}
          />
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <h3>🧱 Real VRAM Anatomy: Engine Weights vs. KV/Vision Overhead</h3>
            <p>Why engine weights alone underreport real RTX 4000 memory by 2.5–3.9 GiB</p>
          </div>
          <VramBreakdownChart memoryProfiles={memoryProfiles} />
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <h3>🚀 Concurrency Scaling (4 → 16 Slots &amp; 8s/262K Unified)</h3>
            <p>Aggregate throughput, per-user speed, and TTFT p95 queue wall on 8 GB VRAM</p>
          </div>
          <ConcurrencyScalingChart profiles={concurrencyProfiles} />
        </div>
      </div>
    </section>
  );
}
