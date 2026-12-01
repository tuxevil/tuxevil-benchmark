"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { DeterministicV2RunRecord } from "@/lib/deterministic-v2-store";

function pct(wins: number, done: number): string {
  if (done <= 0) return "—";
  return `${((wins / done) * 100).toFixed(1)}%`;
}

function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export function DeterministicMonitorSection() {
  const [runs, setRuns] = useState<DeterministicV2RunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchRuns = useCallback(async () => {
    try {
      const res = await fetch("/api/deterministic/runs", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { runs?: DeterministicV2RunRecord[] };
        setRuns(data.runs ?? []);
      }
    } catch (err) {
      console.error("Failed to load deterministic v2 runs:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const hasActive = runs.some((r) => r.status === "RUNNING" || r.status === "PENDING");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/deterministic/runs", { cache: "no-store" });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as { runs?: DeterministicV2RunRecord[] };
          setRuns(data.runs ?? []);
        }
      } catch (err) {
        console.error("Failed to load deterministic v2 runs:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => {
      void load();
    }, hasActive ? 3000 : 12000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActive]);

  const handleCancel = async (id: string) => {
    setBusyId(id);
    try {
      await fetch(`/api/deterministic/runs/${id}/cancel`, { method: "POST" });
      await fetchRuns();
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePublish = async (run: DeterministicV2RunRecord) => {
    setBusyId(run.id);
    try {
      await fetch(`/api/deterministic/runs/${run.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publishToPublic: !run.publishToPublic }),
      });
      await fetchRuns();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("¿Eliminar esta ejecución de Deterministic v2?")) return;
    setBusyId(id);
    try {
      await fetch(`/api/deterministic/runs/${id}`, { method: "DELETE" });
      await fetchRuns();
    } finally {
      setBusyId(null);
    }
  };

  if (loading && runs.length === 0) return null;

  return (
    <div className="monitor-queue-section" style={{ marginBottom: "1.5rem" }}>
      <div className="section-header">
        <div>
          <h3>🧪 Deterministic v2 Runs (No-Judge: MMLU-Pro + MATH-500 + Security)</h3>
          <p className="sub">
            Ejecuciones lanzadas desde la web. Los resultados completados y marcados como públicos aparecen automáticamente en{" "}
            <Link href="/deterministic" style={{ color: "var(--accent)", textDecoration: "underline" }}>
              /deterministic ↗
            </Link>
            .
          </p>
        </div>
        <div className="queue-controls-strip">
          <Link href="/admin/suites" className="btn-control resume" style={{ textDecoration: "none" }}>
            + Nueva prueba Det. v2
          </Link>
        </div>
      </div>

      {runs.length === 0 ? (
        <div className="empty-state-box" style={{ padding: "1.1rem" }}>
          <p className="sub" style={{ margin: 0 }}>
            Aún no hay ejecuciones web de Deterministic v2. Ve a <strong>Test Suites → Det. v2</strong> para probar cualquier modelo local.
          </p>
        </div>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {runs.map((run) => {
            const progress = run.totalCases > 0 ? Math.round((run.completedCases / run.totalCases) * 100) : 0;
            const live = run.summary?.live;
            const entry = run.summary?.entry;
            const isActive = run.status === "RUNNING" || run.status === "PENDING";
            const statusColor =
              run.status === "COMPLETED"
                ? "#22c55e"
                : run.status === "RUNNING"
                  ? "#38bdf8"
                  : run.status === "PENDING"
                    ? "#f5ba64"
                    : "#ef4444";

            return (
              <div
                key={run.id}
                className="active-run-card"
                style={{
                  borderLeft: `3px solid ${statusColor}`,
                  padding: "0.9rem 1rem",
                }}
              >
                <div className="run-info-bar" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
                  <div className="run-main-tag" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
                    {run.status === "RUNNING" && <span className="dot pulse" />}
                    <strong>{run.label}</strong>
                    <span className="run-cat">[{run.family}]</span>
                    <span className="run-cat">CoT {run.cot} ({run.maxTokens})</span>
                    <span className="run-cat">{run.suiteMode === "quick" ? "Rápido · 15" : "Completo · 159"}</span>
                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        color: statusColor,
                        textTransform: "uppercase",
                      }}
                    >
                      {run.status}
                    </span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                    <span className="mono" style={{ fontSize: "0.8rem" }}>
                      <strong>{run.completedCases} / {run.totalCases}</strong> ({progress}%)
                    </span>

                    {isActive && (
                      <button
                        type="button"
                        className="btn-control cancel"
                        disabled={busyId === run.id}
                        onClick={() => void handleCancel(run.id)}
                      >
                        ✕ Cancelar
                      </button>
                    )}

                    {run.status === "COMPLETED" && (
                      <button
                        type="button"
                        className={`btn-control ${run.publishToPublic ? "resume" : "pause"}`}
                        disabled={busyId === run.id}
                        onClick={() => void handleTogglePublish(run)}
                        title="Mostrar u ocultar este resultado en la página pública /deterministic"
                      >
                        {run.publishToPublic ? "🌐 Público en /deterministic" : "🔒 Oculto (Solo admin)"}
                      </button>
                    )}

                    {!isActive && (
                      <button
                        type="button"
                        className="btn-control cancel"
                        disabled={busyId === run.id}
                        onClick={() => void handleDelete(run.id)}
                        title="Eliminar ejecución"
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                </div>

                {isActive && (
                  <>
                    <div className="progress-bar-track" style={{ marginTop: "0.5rem" }}>
                      <div className="progress-bar-fill" style={{ width: `${progress}%` }} />
                    </div>
                    <p className="sub mono" style={{ margin: "0.4rem 0 0", fontSize: "0.75rem" }}>
                      {run.status === "PENDING"
                        ? "En cola serial (esperando turno en GPU)..."
                        : `Ejecutando: ${run.currentSuite ?? "iniciando"}${run.currentCaseId ? ` · ${run.currentCaseId}` : ""}`}
                    </p>
                  </>
                )}

                {run.errorMessage && (
                  <p style={{ color: "#f87171", fontSize: "0.8rem", margin: "0.45rem 0 0" }}>
                    ⚠️ {run.errorMessage}
                  </p>
                )}

                <div
                  className="mono"
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.9rem",
                    marginTop: "0.55rem",
                    fontSize: "0.78rem",
                    opacity: 0.92,
                  }}
                >
                  <span>
                    MMLU-Pro:{" "}
                    <strong>
                      {entry ? `${entry.mmlu_acc.toFixed(1)}%` : live ? pct(live.mmluWins, live.mmluDone) : "—"}
                    </strong>
                    {live && !entry ? ` (${live.mmluDone}/${live.mmluTotal})` : ""}
                  </span>
                  <span>
                    MATH-500:{" "}
                    <strong>
                      {entry ? `${entry.math_acc.toFixed(1)}%` : live ? pct(live.mathWins, live.mathDone) : "—"}
                    </strong>
                    {live && !entry ? ` (${live.mathDone}/${live.mathTotal})` : ""}
                  </span>
                  <span>
                    Seguridad:{" "}
                    <strong>
                      {entry ? `${entry.security_acc.toFixed(1)}%` : live ? pct(live.secWins, live.secDone) : "—"}
                    </strong>
                    {live && !entry ? ` (${live.secDone}/${live.secTotal})` : ""}
                  </span>
                  <span>
                    Decode:{" "}
                    <strong>
                      {entry?.decode_tok_per_sec ?? live?.avgDecodeTokPerSec ?? "—"} tok/s
                    </strong>
                  </span>
                  <span>
                    Prefill:{" "}
                    <strong>
                      {entry?.prefill_tok_per_sec ?? live?.avgPrefillTokPerSec ?? "—"} tok/s
                    </strong>
                  </span>
                  <span>
                    TTFT Vis:{" "}
                    <strong>{formatMs(entry?.ttft_visible_ms ?? live?.avgTtftVisibleMs)}</strong>
                  </span>
                  <span>
                    VRAM:{" "}
                    <strong>
                      {(entry?.vram_gpu_default_gib ?? live?.vramUsedGib) != null
                        ? `${(entry?.vram_gpu_default_gib ?? live?.vramUsedGib)?.toFixed(2)} GiB`
                        : "—"}
                    </strong>
                  </span>
                  <span style={{ opacity: 0.65 }}>
                    {run.provider} · {run.modelName}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
