/**
 * export-deterministic-v2-snapshot.ts
 *
 * Builds the sanitized public Deterministic v2 snapshot from verified audit artifacts:
 * - docs/audit/deterministic_v2_raw.json (24 historical configurations × 159 tasks)
 * - docs/audit/deterministic_v2_telemetry_backfill.json (E2B 15/15 telemetry + standardized 4s/131K GPU-wide VRAM)
 * - docs/audit/concurrency_test_latest.json (8s/262K unified concurrency + sweep benchmarks)
 *
 * Outputs:
 * - src/lib/benchmark-data/deterministic-v2-public.json (bundled by Next.js / API route)
 * - public/data/deterministic-v2.json (static download)
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { publicHardwareRig } from "../src/lib/public-hardware";
import type {
  ConfidenceInterval,
  DeterministicFamily,
  PublicConcurrencyProfile,
  PublicDeterministicEntry,
  PublicDeterministicMemoryRow,
  PublicDeterministicSnapshot,
} from "../src/lib/public-deterministic";

const RAW_PATH = "docs/audit/deterministic_v2_raw.json";
const BACKFILL_PATH = "docs/audit/deterministic_v2_telemetry_backfill.json";
const CONCURRENCY_PATH = "docs/audit/concurrency_test_latest.json";

const BUNDLED_OUT_PATH = "src/lib/benchmark-data/deterministic-v2-public.json";
const PUBLIC_OUT_PATH = "public/data/deterministic-v2.json";

const LEAK_MARKERS = [
  "10.128.128.",
  "127.0.0.1",
  "api_key",
  "apiKey",
  "APP_ENCRYPTION_KEY",
  "RESOURCE_HA_TOKEN",
  "v1:ae1ac",
  "Bearer ",
];

const MODEL_ORDER: Array<{ family: DeterministicFamily; label: string; model: string }> = [
  { family: "E4B", label: "E4B Q4_K_M", model: "unsloth/gemma-4-E4B-it-GGUF:Q4_K_M" },
  { family: "E4B", label: "E4B UD-Q4_K_XL", model: "unsloth/gemma-4-E4B-it-GGUF:UD-Q4_K_XL" },
  { family: "E4B", label: "E4B UD-Q4_K_XL QAT", model: "unsloth/gemma-4-E4B-it-qat-GGUF:UD-Q4_K_XL" },
  { family: "E4B", label: "E4B UD-Q2_K_XL", model: "unsloth/gemma-4-E4B-it-GGUF:UD-Q2_K_XL" },
  { family: "E4B", label: "E4B UD-Q2_K_XL QAT", model: "unsloth/gemma-4-E4B-it-qat-GGUF:UD-Q2_K_XL" },
  { family: "E2B", label: "E2B Q4_K_M", model: "unsloth/gemma-4-E2B-it-GGUF:Q4_K_M" },
  { family: "E2B", label: "E2B UD-Q4_K_XL", model: "unsloth/gemma-4-E2B-it-GGUF:UD-Q4_K_XL" },
  { family: "E2B", label: "E2B UD-Q4_K_XL QAT", model: "unsloth/gemma-4-E2B-it-qat-GGUF:UD-Q4_K_XL" },
  { family: "E2B", label: "E2B Q5_K_M", model: "unsloth/gemma-4-E2B-it-GGUF:Q5_K_M" },
  { family: "E2B", label: "E2B Q6_K", model: "unsloth/gemma-4-E2B-it-GGUF:Q6_K" },
  { family: "E2B", label: "E2B Q8_0", model: "unsloth/gemma-4-E2B-it-GGUF:Q8_0" },
  { family: "E2B", label: "E2B UD-Q2_K_XL", model: "unsloth/gemma-4-E2B-it-GGUF:UD-Q2_K_XL" },
];

type RawSummary = {
  label: string;
  model: string;
  cot: "ON" | "OFF";
  mmluAcc: number;
  mmluCi: string;
  mathAcc: number;
  mathCi: string;
  secAcc: number;
  secCi: string;
  avgTokPerSec?: number;
  avgDecodeTokPerSec?: number;
  avgPromptTokPerSec?: number;
  avgTtftMs?: number;
  avgFirstVisibleTokenMs?: number;
  avgTokensPerTask?: number;
  avgDurationSec?: number;
  loopExhaustions?: number;
  gpuVramMib?: number | null;
  hostRamMib?: number | null;
  offloadedLayers?: string | null;
};

type BackfillSample = {
  suite: string;
  caseId: string;
  outputTokens?: number | null;
  decodeTokPerSec?: number | null;
  prefillTokPerSec?: number | null;
  ttftEngineMs?: number | null;
  ttftVisibleMs?: number | null;
  durationMs?: number | null;
  stopReason?: string | null;
  accepted?: boolean;
  coldStart?: boolean;
  quality?: string;
};

type BackfillModel = {
  gpu?: {
    vramTotalMib?: number | null;
    loadedIdleMedianMib?: number | null;
  };
  defaultConfigMemory?: {
    vramUsedMib?: number | null;
    vramTotalMib?: number | null;
    gpuWeightsMib?: number | null;
    hostWeightsMib?: number | null;
    offloadedLayers?: number | null;
    offloadTotalLayers?: number | null;
  };
};

type ConcurrencyFile = {
  profiles?: Array<{
    actualSlots?: number | null;
    contextLength?: number | null;
    vramIdleGib?: number | null;
    vramFreeIdleGib?: number | null;
    bursts?: Array<{
      concurrency: number;
      okCount: number;
      aggregateTokPerSec: number;
      perReqDecodeAvgTokPerSec: number | null;
      perReqDecodeMinTokPerSec: number | null;
      ttftP50Ms: number | null;
      ttftP95Ms: number | null;
      wallMs: number;
      vramPeakGib: number | null;
    }>;
  }>;
};

function parseCi(label: string): ConfidenceInterval {
  const match = label.match(/\[([\d.]+)%\s*,\s*([\d.]+)%\]/);
  return {
    low: match ? Number(match[1]) : 0,
    high: match ? Number(match[2]) : 0,
    label,
  };
}

function round(value: number | null | undefined, digits = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function mibToGib(mib: number | null | undefined): number | null {
  if (mib == null || !Number.isFinite(mib)) return null;
  return Number((mib / 1024).toFixed(2));
}

function mean(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function cleanSamples(samples: BackfillSample[] = []): BackfillSample[] {
  const seen = new Set<string>();
  const out: BackfillSample[] = [];
  for (const row of samples) {
    const ok = (row.accepted === true || row.quality === "uncontended" || row.quality === "matched_uncontended") && !row.coldStart;
    if (!ok) continue;
    const key = `${row.suite}:${row.caseId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function main() {
  const raw = JSON.parse(readFileSync(RAW_PATH, "utf8")) as Record<string, { summary?: RawSummary }>;
  const bf = JSON.parse(readFileSync(BACKFILL_PATH, "utf8")) as {
    updatedAt: string;
    models: Record<string, BackfillModel>;
    configurations: Record<string, { status?: string; samples?: BackfillSample[] }>;
  };
  const conc = JSON.parse(readFileSync(CONCURRENCY_PATH, "utf8")) as ConcurrencyFile;

  const memoryProfiles: PublicDeterministicMemoryRow[] = [];
  const entries: PublicDeterministicEntry[] = [];

  for (const item of MODEL_ORDER) {
    const [baseModel, quantization] = item.model.split(":");
    const m = bf.models[item.model];
    const rOn = raw[`${item.model}::cot_on`]?.summary;
    const rOff = raw[`${item.model}::cot_off`]?.summary;
    const def = m?.defaultConfigMemory;

    const defaultVramMib = def?.vramUsedMib ?? m?.gpu?.loadedIdleMedianMib ?? null;
    const vramDefaultGib = mibToGib(defaultVramMib);
    const vramTotalGib = mibToGib(def?.vramTotalMib ?? m?.gpu?.vramTotalMib ?? 8192) ?? 8;
    const vramFreeGib = vramDefaultGib != null ? round(Math.max(0, vramTotalGib - vramDefaultGib), 2) : null;
    const gpuWeightsGib = mibToGib(def?.gpuWeightsMib ?? rOn?.gpuVramMib ?? rOff?.gpuVramMib ?? null);
    const hostRamGib = mibToGib(def?.hostWeightsMib ?? rOn?.hostRamMib ?? rOff?.hostRamMib ?? null);
    const layers = def?.offloadedLayers != null && def?.offloadTotalLayers != null
      ? `${def.offloadedLayers}/${def.offloadTotalLayers}`
      : (rOn?.offloadedLayers ?? rOff?.offloadedLayers ?? "—");

    const presetVramGib = def?.vramUsedMib != null && m?.gpu?.loadedIdleMedianMib != null && Math.abs(m.gpu.loadedIdleMedianMib - def.vramUsedMib) > 32
      ? mibToGib(m.gpu.loadedIdleMedianMib)
      : null;
    const presetLabel = item.model === "unsloth/gemma-4-E2B-it-GGUF:UD-Q4_K_XL"
      ? "8 slots / 262K (--kv-unified 131K/slot)"
      : item.model === "unsloth/gemma-4-E4B-it-qat-GGUF:UD-Q4_K_XL"
        ? "8 slots / 131K (--kv-unified 131K/slot)"
        : null;

    memoryProfiles.push({
      family: item.family,
      label: item.label,
      base_model: baseModel,
      quantization,
      model_key: item.model,
      offloaded_layers: layers,
      gpu_weights_gib: gpuWeightsGib,
      host_ram_gib: hostRamGib,
      vram_default_4s_131k_gib: vramDefaultGib,
      vram_free_8gib: vramFreeGib,
      vram_total_gib: vramTotalGib,
      vram_preset_gib: presetVramGib,
      vram_preset_label: presetLabel,
    });

    for (const mode of ["on", "off"] as const) {
      const key = `${item.model}::cot_${mode}`;
      const r = raw[key]?.summary;
      if (!r) continue;
      const bfConfig = bf.configurations[key];
      const useBackfill = item.family === "E2B" && bfConfig?.status === "complete";
      const clean = useBackfill ? cleanSamples(bfConfig.samples) : [];

      entries.push({
        id: `${item.family.toLowerCase()}-${quantization.toLowerCase()}-${baseModel.includes("-qat-") ? "qat-" : ""}cot-${mode}`,
        family: item.family,
        label: item.label,
        base_model: baseModel,
        quantization,
        model_key: item.model,
        cot: mode === "on" ? "ON" : "OFF",
        max_tokens: mode === "on" ? 32768 : 4096,
        mmlu_acc: r.mmluAcc,
        mmlu_ci: parseCi(r.mmluCi),
        math_acc: r.mathAcc,
        math_ci: parseCi(r.mathCi),
        security_acc: r.secAcc,
        security_ci: parseCi(r.secCi),
        decode_tok_per_sec: round(useBackfill ? mean(clean.map((s) => s.decodeTokPerSec)) : (r.avgDecodeTokPerSec ?? r.avgTokPerSec), 1),
        prefill_tok_per_sec: round(useBackfill ? mean(clean.map((s) => s.prefillTokPerSec)) : r.avgPromptTokPerSec, 1),
        ttft_engine_ms: round(useBackfill ? mean(clean.map((s) => s.ttftEngineMs)) : r.avgTtftMs, 0),
        ttft_visible_ms: round(useBackfill ? mean(clean.map((s) => s.ttftVisibleMs)) : r.avgFirstVisibleTokenMs, 0),
        avg_output_tokens: round(useBackfill ? mean(clean.map((s) => s.outputTokens)) : r.avgTokensPerTask, 0),
        avg_duration_sec: round(
          useBackfill
            ? (() => { const d = mean(clean.map((s) => s.durationMs)); return d != null ? d / 1000 : null; })()
            : r.avgDurationSec,
          2,
        ),
        loop_exhaustions: useBackfill ? clean.filter((s) => s.stopReason === "length").length : (r.loopExhaustions ?? null),
        loop_sample_size: useBackfill ? clean.length : 159,
        vram_gpu_default_gib: vramDefaultGib,
        vram_gpu_preset_gib: presetVramGib,
        vram_preset_label: presetLabel,
        gpu_weights_gib: gpuWeightsGib,
        host_ram_gib: hostRamGib,
        offloaded_layers: layers,
        telemetry_source: useBackfill ? "stratified_sample_15" : "full_159",
        telemetry_sample_count: useBackfill ? clean.length : 159,
      });
    }
  }

  // Concurrency sweep (verified on Quadro RTX 4000 8 GB with E2B UD-Q4_K_XL)
  const latestUnifiedProfile = conc.profiles?.[0];
  const concurrencyProfiles: PublicConcurrencyProfile[] = [
    {
      profile_label: "4 slots (default 131K split)",
      model_label: "E2B UD-Q4_K_XL",
      slots: 4,
      context_pool: 131072,
      context_per_slot: 32768,
      kv_unified: false,
      kv_dtype: "f16",
      vram_idle_gib: 4.04,
      vram_free_gib: 3.96,
      bursts: [
        { concurrency: 1, ok_count: 1, aggregate_tok_per_sec: 120.7, per_req_decode_avg: 132.9, per_req_decode_min: 132.9, ttft_p50_ms: 122, ttft_p95_ms: 122, wall_sec: 1.33, vram_peak_gib: 4.04 },
        { concurrency: 4, ok_count: 4, aggregate_tok_per_sec: 331.8, per_req_decode_avg: 88.3, per_req_decode_min: 87.7, ttft_p50_ms: 102, ttft_p95_ms: 106, wall_sec: 1.93, vram_peak_gib: 4.04 },
        { concurrency: 8, ok_count: 8, aggregate_tok_per_sec: 320.4, per_req_decode_avg: 89.4, per_req_decode_min: 81.3, ttft_p50_ms: 147, ttft_p95_ms: 2108, wall_sec: 4.00, vram_peak_gib: 4.04 },
      ],
    },
    {
      profile_label: "8 slots (262K --kv-unified, 131K/slot)",
      model_label: "E2B UD-Q4_K_XL",
      slots: latestUnifiedProfile?.actualSlots ?? 8,
      context_pool: 262144,
      context_per_slot: 131072,
      kv_unified: true,
      kv_dtype: "f16",
      vram_idle_gib: latestUnifiedProfile?.vramIdleGib ?? 4.90,
      vram_free_gib: latestUnifiedProfile?.vramFreeIdleGib ?? 3.10,
      bursts: (latestUnifiedProfile?.bursts ?? []).map((b) => ({
        concurrency: b.concurrency,
        ok_count: b.okCount,
        aggregate_tok_per_sec: Number(b.aggregateTokPerSec.toFixed(1)),
        per_req_decode_avg: round(b.perReqDecodeAvgTokPerSec, 1),
        per_req_decode_min: round(b.perReqDecodeMinTokPerSec, 1),
        ttft_p50_ms: b.ttftP50Ms,
        ttft_p95_ms: b.ttftP95Ms,
        wall_sec: Number((b.wallMs / 1000).toFixed(2)),
        vram_peak_gib: b.vramPeakGib,
      })),
    },
    {
      profile_label: "12 slots (131K split)",
      model_label: "E2B UD-Q4_K_XL",
      slots: 12,
      context_pool: 131072,
      context_per_slot: 10922,
      kv_unified: false,
      kv_dtype: "f16",
      vram_idle_gib: 3.92,
      vram_free_gib: 4.08,
      bursts: [
        { concurrency: 1, ok_count: 1, aggregate_tok_per_sec: 130.2, per_req_decode_avg: 136.8, per_req_decode_min: 136.8, ttft_p50_ms: 59, ttft_p95_ms: 59, wall_sec: 1.23, vram_peak_gib: 3.92 },
        { concurrency: 8, ok_count: 8, aggregate_tok_per_sec: 436.4, per_req_decode_avg: 61.0, per_req_decode_min: 56.9, ttft_p50_ms: 187, ttft_p95_ms: 248, wall_sec: 2.93, vram_peak_gib: 3.92 },
        { concurrency: 12, ok_count: 12, aggregate_tok_per_sec: 497.3, per_req_decode_avg: 46.2, per_req_decode_min: 44.3, ttft_p50_ms: 243, ttft_p95_ms: 257, wall_sec: 3.86, vram_peak_gib: 3.92 },
      ],
    },
    {
      profile_label: "16 slots (131K split)",
      model_label: "E2B UD-Q4_K_XL",
      slots: 16,
      context_pool: 131072,
      context_per_slot: 8192,
      kv_unified: false,
      kv_dtype: "f16",
      vram_idle_gib: 3.96,
      vram_free_gib: 4.04,
      bursts: [
        { concurrency: 1, ok_count: 1, aggregate_tok_per_sec: 129.1, per_req_decode_avg: 134.7, per_req_decode_min: 134.7, ttft_p50_ms: 51, ttft_p95_ms: 51, wall_sec: 1.24, vram_peak_gib: 3.96 },
        { concurrency: 8, ok_count: 8, aggregate_tok_per_sec: 435.5, per_req_decode_avg: 60.8, per_req_decode_min: 57.5, ttft_p50_ms: 156, ttft_p95_ms: 252, wall_sec: 2.94, vram_peak_gib: 3.96 },
        { concurrency: 16, ok_count: 16, aggregate_tok_per_sec: 537.9, per_req_decode_avg: 37.4, per_req_decode_min: 35.6, ttft_p50_ms: 279, ttft_p95_ms: 501, wall_sec: 4.76, vram_peak_gib: 3.96 },
      ],
    },
  ];

  const snapshot: PublicDeterministicSnapshot = {
    schema_version: 1,
    generated_at: bf.updatedAt ?? new Date().toISOString(),
    hardware_rig: publicHardwareRig(),
    suite_spec: {
      mmlu_pro_cases: 70,
      math500_hard_cases: 49,
      security_canary_cases: 40,
      total_cases_per_config: 159,
      cot_on_max_tokens: 32768,
      cot_off_max_tokens: 4096,
      temperature: 0,
      judge_free: true,
      ci_method: "Wilson 95%",
    },
    summary: {
      total_configurations: entries.length,
      total_models: memoryProfiles.length,
      total_evaluations: entries.length * 159,
      e4b_best_overall: "E4B UD-Q4_K_XL QAT",
      e4b_best_math: "E4B UD-Q4_K_XL",
      e2b_best_balanced: "E2B Q4_K_M",
      peak_concurrency_tok_per_sec: 537.9,
    },
    entries,
    memory_profiles: memoryProfiles,
    concurrency_profiles: concurrencyProfiles,
    long_context_check: {
      model_label: "E2B UD-Q4_K_XL",
      slots: 8,
      context_pool: 262144,
      context_per_slot: 131072,
      prompt_tokens: 37440,
      http_status: 200,
      exact_recall_passed: true,
      wall_sec: 7.34,
      effective_prefill_tok_per_sec: 5100,
      vram_peak_gib: 5.05,
    },
  };

  const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
  for (const marker of LEAK_MARKERS) {
    if (serialized.includes(marker)) {
      throw new Error(`Sanitization check failed: found forbidden marker "${marker}" in public deterministic snapshot.`);
    }
  }

  for (const target of [BUNDLED_OUT_PATH, PUBLIC_OUT_PATH]) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, serialized, "utf8");
  }

  console.log(`Exported sanitized Deterministic v2 public snapshot (${entries.length} configs, ${memoryProfiles.length} models):`);
  console.log(`  - ${BUNDLED_OUT_PATH}`);
  console.log(`  - ${PUBLIC_OUT_PATH}`);
}

main();
