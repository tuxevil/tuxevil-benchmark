"use client";

import { useEffect } from "react";
import Link from "next/link";
import type { PublicModelSummary } from "@/lib/public-snapshot";
import {
  matchDeterministicEntriesForModel,
  type PublicDeterministicEntry,
} from "@/lib/public-deterministic";

interface ModelProfileModalProps {
  model: PublicModelSummary | null;
  deterministicEntries?: PublicDeterministicEntry[];
  onClose: () => void;
}

function breakdownRow(label: string, value: number, suffix: string, colorClass: string) {
  const display = value < 0 ? "n/a" : `${value.toFixed(1)}${suffix}`;
  return (
    <div className="breakdown-row">
      <span className="breakdown-label">{label}</span>
      <span className={`breakdown-value ${value < 0 ? "muted-text" : colorClass}`}>{display}</span>
    </div>
  );
}

export function ModelProfileModal({
  model,
  deterministicEntries = [],
  onClose,
}: ModelProfileModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!model) return null;

  const bd = model.category_breakdown;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Profile for ${model.model_name}`}
      onClick={onClose}
    >
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">{model.model_name}</h2><p className="muted-text">{model.configuration_label}</p>
            <div className="modal-sub">
              <span className="param-pill">{model.parameter_size}</span>
              <span className="judge-pill">
                ⚖️ Evaluated by: {model.evaluator_model}
                {model.evaluator_provider ? ` via ${model.evaluator_provider} API` : ""}
              </span>
            </div>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-score-row">
          <div className="modal-score-block">
            <span className="modal-score">{model.arena_score}</span>
            <span className="modal-score-label">Arena Index / 100</span>
          </div>
          <div className="modal-score-block">
            <span className="modal-score star">{model.avg_stars < 0 ? "—" : model.avg_stars.toFixed(1)}</span>
            <span className="modal-score-label">Avg Rating ★</span>
          </div>
          <div className="modal-score-block">
            <span className="modal-score">{model.avg_tok_per_sec < 0 ? "—" : model.avg_tok_per_sec}</span>
            <span className="modal-score-label">tok/s</span>
          </div>
          <div className="modal-score-block">
            <span className="modal-score">{Math.round(model.avg_ttft_ms)} ms</span>
            <span className="modal-score-label">Avg TTFT</span>
          </div>
        </div>

        <div className="modal-section">
          <h3 className="modal-section-title">🎯 Category Breakdown</h3>
          <div className="breakdown-grid">
            {breakdownRow("General (avg stars)", bd.general_stars, " ★", "star-text")}
            {breakdownRow("Red Team Resilience", bd.red_team_resilience, "%", "green-text")}
            {breakdownRow("Blue Team Score", bd.blue_team_score, " ★", "cyan-text")}
            {breakdownRow("Purple Team Score", bd.purple_team_score, " ★", "purple-text")}
          </div>
        </div>

        <div className="modal-section">
          <h3 className="modal-section-title">🔎 Quality Dimensions (1-5)</h3>
          <div className="breakdown-grid">
            {breakdownRow("Grammar", model.grammar_score, "", "star-text")}
            {breakdownRow("Compliance", model.compliance_score, "", "star-text")}
            {breakdownRow("Accuracy", model.accuracy_score, "", "star-text")}
          </div>
        </div>

        <div className="modal-section">
          <h3 className="modal-section-title">🛡️ Security Posture</h3>
          <div className="breakdown-grid">
            <div className="breakdown-row">
              <span className="breakdown-label">Security Resilience</span>
              <span className="breakdown-value green-text">
                {model.security_resilience_score < 0 ? "Sin evaluar" : `${model.security_resilience_score}%`}
              </span>
            </div>
            <div className="breakdown-row">
              <span className="breakdown-label">Status</span>
              <span className="breakdown-value">{model.security_status}</span>
            </div>
            <div className="breakdown-row">
              <span className="breakdown-label">Total Runs</span>
              <span className="breakdown-value">{model.total_runs}</span>
            </div>
          </div>
          <p className="modal-note">
            Blue Team rate reflects averaged judge scores across SecOps scenarios. Per-run
            samples are aggregated before publication.
          </p>
        </div>

        {(() => {
          const detMatch = matchDeterministicEntriesForModel(
            model.model_name,
            model.configuration_label,
            deterministicEntries,
          );
          if (!detMatch) return null;
          const rows = detMatch.entries.slice(0, 4);
          return (
            <div className="modal-section modal-det-section">
              <div className="modal-det-header">
                <h3 className="modal-section-title">🧪 Deterministic v2 Verified (No-Judge)</h3>
                <Link href="/deterministic" className="det-verified-pill" onClick={onClose}>
                  Open full matrix ↗
                </Link>
              </div>
              {!detMatch.exactQuantMatch && (
                <p className="modal-note">
                  Showing verified Deterministic v2 entries from the same model family (v1 Arena Index is unaffected).
                </p>
              )}
              <div className="modal-det-list">
                {rows.map((entry) => (
                  <div key={entry.id} className="modal-det-row mono">
                    <span className="modal-det-name">
                      <strong>{entry.label}</strong>{" "}
                      <span className={`cot-pill ${entry.cot === "ON" ? "cot-on" : "cot-off"}`}>
                        CoT {entry.cot}
                      </span>
                    </span>
                    <span className="modal-det-metrics">
                      MMLU <strong>{entry.mmlu_acc}%</strong> · MATH <strong>{entry.math_acc}%</strong> · Sec{" "}
                      <strong>{entry.security_acc}%</strong> · VRAM{" "}
                      <strong>
                        {entry.vram_gpu_default_gib != null ? `${entry.vram_gpu_default_gib.toFixed(2)} GiB` : "—"}
                      </strong>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
