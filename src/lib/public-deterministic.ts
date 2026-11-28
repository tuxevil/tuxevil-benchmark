/**
 * Public contract and matching helpers for the Deterministic v2 benchmark suite
 * (MMLU-Pro 70, MATH-500 Hard 49, Canary/HarmBench Security 40) + GPU-wide VRAM
 * and concurrency scaling measurements.
 */

export type DeterministicFamily = "E4B" | "E2B";
export type DeterministicCotMode = "ON" | "OFF";
export type TelemetrySourceKind = "full_159" | "stratified_sample_15";

export interface ConfidenceInterval {
  low: number;
  high: number;
  label: string;
}

export interface PublicDeterministicEntry {
  id: string;
  family: DeterministicFamily;
  label: string;
  base_model: string;
  quantization: string;
  model_key: string;
  cot: DeterministicCotMode;
  max_tokens: number;
  mmlu_acc: number;
  mmlu_ci: ConfidenceInterval;
  math_acc: number;
  math_ci: ConfidenceInterval;
  security_acc: number;
  security_ci: ConfidenceInterval;
  decode_tok_per_sec: number | null;
  prefill_tok_per_sec: number | null;
  ttft_engine_ms: number | null;
  ttft_visible_ms: number | null;
  avg_output_tokens: number | null;
  avg_duration_sec: number | null;
  loop_exhaustions: number | null;
  loop_sample_size: number;
  vram_gpu_default_gib: number | null;
  vram_gpu_preset_gib: number | null;
  vram_preset_label: string | null;
  gpu_weights_gib: number | null;
  host_ram_gib: number | null;
  offloaded_layers: string;
  telemetry_source: TelemetrySourceKind;
  telemetry_sample_count: number;
}

export interface PublicDeterministicMemoryRow {
  family: DeterministicFamily;
  label: string;
  base_model: string;
  quantization: string;
  model_key: string;
  offloaded_layers: string;
  gpu_weights_gib: number | null;
  host_ram_gib: number | null;
  vram_default_4s_131k_gib: number | null;
  vram_free_8gib: number | null;
  vram_total_gib: number;
  vram_preset_gib: number | null;
  vram_preset_label: string | null;
}

export interface PublicConcurrencyBurst {
  concurrency: number;
  ok_count: number;
  aggregate_tok_per_sec: number;
  per_req_decode_avg: number | null;
  per_req_decode_min: number | null;
  ttft_p50_ms: number | null;
  ttft_p95_ms: number | null;
  wall_sec: number;
  vram_peak_gib: number | null;
}

export interface PublicConcurrencyProfile {
  profile_label: string;
  model_label: string;
  slots: number;
  context_pool: number;
  context_per_slot: number;
  kv_unified: boolean;
  kv_dtype: string;
  vram_idle_gib: number;
  vram_free_gib: number;
  bursts: PublicConcurrencyBurst[];
}

export interface PublicLongContextCheck {
  model_label: string;
  slots: number;
  context_pool: number;
  context_per_slot: number;
  prompt_tokens: number;
  http_status: number;
  exact_recall_passed: boolean;
  wall_sec: number;
  effective_prefill_tok_per_sec: number;
  vram_peak_gib: number;
}

export interface PublicDeterministicSnapshot {
  schema_version: number;
  generated_at: string;
  hardware_rig: {
    cpu: string;
    ram: string;
    gpu?: string;
    provider: string;
  };
  suite_spec: {
    mmlu_pro_cases: number;
    math500_hard_cases: number;
    security_canary_cases: number;
    total_cases_per_config: number;
    cot_on_max_tokens: number;
    cot_off_max_tokens: number;
    temperature: number;
    judge_free: boolean;
    ci_method: string;
  };
  summary: {
    total_configurations: number;
    total_models: number;
    total_evaluations: number;
    e4b_best_overall: string;
    e4b_best_math: string;
    e2b_best_balanced: string;
    peak_concurrency_tok_per_sec: number;
  };
  entries: PublicDeterministicEntry[];
  memory_profiles: PublicDeterministicMemoryRow[];
  concurrency_profiles: PublicConcurrencyProfile[];
  long_context_check: PublicLongContextCheck;
  live_db_runs_count?: number;
}

const QUANT_ALIASES: Array<[RegExp, string]> = [
  [/\bUD[-_]?Q4[-_]?K[-_]?XL\b/i, "UD-Q4_K_XL"],
  [/\bUD[-_]?Q2[-_]?K[-_]?XL\b/i, "UD-Q2_K_XL"],
  [/\bQ4[-_]?K\s*-\s*Medium\b/i, "Q4_K_M"],
  [/\bQ4[-_]?K[-_]?M\b/i, "Q4_K_M"],
  [/\bQ5[-_]?K\s*-\s*Medium\b/i, "Q5_K_M"],
  [/\bQ5[-_]?K[-_]?M\b/i, "Q5_K_M"],
  [/\bQ6[-_]?K\b/i, "Q6_K"],
  [/\bQ8[-_]?0\b/i, "Q8_0"],
];

export function normalizeQuantizationToken(raw: string | undefined | null): string | null {
  if (!raw) return null;
  for (const [pattern, canonical] of QUANT_ALIASES) {
    if (pattern.test(raw)) return canonical;
  }
  return null;
}

export interface DeterministicModelMatch {
  exactQuantMatch: boolean;
  entries: PublicDeterministicEntry[];
}

/**
 * Matches a v1 public leaderboard model row (`model_name` + `configuration_label`)
 * against Deterministic v2 verified entries without altering v1 scores.
 */
export function matchDeterministicEntriesForModel(
  modelName: string,
  configurationLabel: string | undefined,
  entries: readonly PublicDeterministicEntry[],
): DeterministicModelMatch | null {
  const normalizedBase = modelName.trim().toLowerCase().split(":")[0];
  const byBase = entries.filter((entry) => entry.base_model.toLowerCase() === normalizedBase);
  if (byBase.length === 0) return null;

  const quantFromName = normalizeQuantizationToken(modelName);
  const quantFromConfig = normalizeQuantizationToken(configurationLabel);
  const targetQuant = quantFromName ?? quantFromConfig;

  if (targetQuant) {
    const exact = byBase.filter((entry) => entry.quantization.toUpperCase() === targetQuant.toUpperCase());
    if (exact.length > 0) {
      return { exactQuantMatch: true, entries: exact };
    }
  }

  // For QAT repositories where v1 reported quantization as "Q4_0" while GGUF variant is UD-Q4_K_XL
  if (normalizedBase.includes("-qat-") && configurationLabel && /\bQ4/i.test(configurationLabel)) {
    const qat4 = byBase.filter((entry) => entry.quantization === "UD-Q4_K_XL");
    if (qat4.length > 0) {
      return { exactQuantMatch: false, entries: qat4 };
    }
  }

  return { exactQuantMatch: false, entries: byBase };
}

export function deterministicEntriesToCsv(entries: readonly PublicDeterministicEntry[]): string {
  const headers = [
    "family",
    "label",
    "model_key",
    "cot",
    "max_tokens",
    "mmlu_acc",
    "mmlu_ci",
    "math_acc",
    "math_ci",
    "security_acc",
    "security_ci",
    "decode_tok_per_sec",
    "prefill_tok_per_sec",
    "ttft_engine_ms",
    "ttft_visible_ms",
    "avg_output_tokens",
    "avg_duration_sec",
    "loop_exhaustions",
    "loop_sample_size",
    "vram_gpu_default_gib",
    "vram_gpu_preset_gib",
    "gpu_weights_gib",
    "host_ram_gib",
    "offloaded_layers",
    "telemetry_source",
  ];
  const esc = (value: unknown) => {
    const text = value == null ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
  };
  const lines = [headers.join(",")];
  for (const row of entries) {
    lines.push([
      row.family,
      row.label,
      row.model_key,
      row.cot,
      row.max_tokens,
      row.mmlu_acc,
      row.mmlu_ci.label,
      row.math_acc,
      row.math_ci.label,
      row.security_acc,
      row.security_ci.label,
      row.decode_tok_per_sec ?? "",
      row.prefill_tok_per_sec ?? "",
      row.ttft_engine_ms ?? "",
      row.ttft_visible_ms ?? "",
      row.avg_output_tokens ?? "",
      row.avg_duration_sec ?? "",
      row.loop_exhaustions ?? "",
      row.loop_sample_size,
      row.vram_gpu_default_gib ?? "",
      row.vram_gpu_preset_gib ?? "",
      row.gpu_weights_gib ?? "",
      row.host_ram_gib ?? "",
      row.offloaded_layers,
      row.telemetry_source,
    ].map(esc).join(","));
  }
  return `${lines.join("\n")}\n`;
}
