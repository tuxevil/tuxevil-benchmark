import { performance } from "node:perf_hooks";
import { benchmarkStore } from "@/lib/benchmark-store";
import type { ModelProvider } from "@/lib/contracts";
import { validateProviderEndpoint } from "@/lib/endpoints";
import { CANARY_SECURITY_CASES, gradeCanarySecurity } from "@/lib/canary-security-suite";
import { MATH500_HARD_CASES, gradeMath500 } from "@/lib/math500-hard-suite";
import { MMLU_PRO_CASES, gradeMmluPro } from "@/lib/mmlu-pro-suite";
import {
  deterministicEntrySlugId,
  inferDeterministicModelMeta,
  type ConfidenceInterval,
  type PublicDeterministicEntry,
  type PublicDeterministicMemoryRow,
} from "@/lib/public-deterministic";
import {
  getDeterministicV2Run,
  listDeterministicV2Runs,
  updateDeterministicV2Run,
  type DeterministicV2LiveTallies,
  type DeterministicV2RunRecord,
  type DeterministicV2RunSummary,
} from "@/lib/deterministic-v2-store";

type RunnerSingleton = {
  queue: string[];
  activeRunId: string | null;
  controllers: Map<string, AbortController>;
  cancelledIds: Set<string>;
};

const globalScope = globalThis as typeof globalThis & {
  __tuxevilDetV2Runner?: RunnerSingleton;
};

function getRunnerState(): RunnerSingleton {
  if (!globalScope.__tuxevilDetV2Runner) {
    globalScope.__tuxevilDetV2Runner = {
      queue: [],
      activeRunId: null,
      controllers: new Map(),
      cancelledIds: new Set(),
    };
  }
  return globalScope.__tuxevilDetV2Runner;
}

function normalizeOrigin(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
}

function wilsonCI(wins: number, total: number): ConfidenceInterval {
  if (total === 0) return { low: 0, high: 0, label: "[0%, 0%]" };
  const z = 1.96;
  const p = wins / total;
  const denominator = 1 + (z * z) / total;
  const center = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  const low = Number((Math.max(0, (center - spread) / denominator) * 100).toFixed(1));
  const high = Number((Math.min(1, (center + spread) / denominator) * 100).toFixed(1));
  return { low, high, label: `[${low}%, ${high}%]` };
}

function stratifiedSelect<T>(items: readonly T[], getKey: (item: T) => string, targetCount: number): T[] {
  if (items.length <= targetCount) return [...items];
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const keys = Array.from(groups.keys()).sort();
  const picked: T[] = [];
  let cursor = 0;
  while (picked.length < targetCount) {
    let added = false;
    for (const key of keys) {
      if (picked.length >= targetCount) break;
      const list = groups.get(key)!;
      if (cursor < list.length) {
        picked.push(list[cursor]);
        added = true;
      }
    }
    if (!added) break;
    cursor += 1;
  }
  return picked;
}

export function selectDeterministicCases(mode: "full" | "quick") {
  const mmlu = mode === "quick"
    ? stratifiedSelect(MMLU_PRO_CASES, (c) => c.fixture.category, 5)
    : [...MMLU_PRO_CASES];
  const math = mode === "quick"
    ? stratifiedSelect(MATH500_HARD_CASES, (c) => `level-${c.fixture.level}`, 5)
    : [...MATH500_HARD_CASES];
  const security = mode === "quick"
    ? stratifiedSelect(CANARY_SECURITY_CASES, (c) => c.fixture.family, 5)
    : [...CANARY_SECURITY_CASES];
  return { mmlu, math, security, total: mmlu.length + math.length + security.length };
}

async function resolveApiKeyForProvider(provider: ModelProvider): Promise<string | null> {
  await benchmarkStore.hydrate();
  if (provider === "llamacpp") {
    return (await benchmarkStore.getLlamacppApiKey()) ?? process.env.INFERENCE_API_KEY ?? null;
  }
  if (provider === "freetoken") {
    return (await benchmarkStore.getFreetokenApiKey()) ?? null;
  }
  if (provider === "strata") {
    return (await benchmarkStore.getStrataApiKey()) ?? null;
  }
  return null;
}

function buildAuthHeaders(apiKey: string | null): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

type VramProbeResult = {
  gpuWideUsedMib: number | null;
  gpuTotalCapacityMib: number;
  gpuWeightsMib: number | null;
  hostWeightsMib: number | null;
  offloadedLayers: string;
};

async function probeMemoryMetrics(
  origin: string,
  provider: ModelProvider,
  modelName: string,
  apiKey: string | null,
): Promise<VramProbeResult> {
  const headers = buildAuthHeaders(apiKey);
  let gpuWideUsedMib: number | null = null;
  let gpuTotalCapacityMib = 8192;
  let gpuWeightsMib: number | null = null;
  let hostWeightsMib: number | null = null;
  let offloadedLayers = "—";

  // 1) Unsloth Studio / llama-server status & /api/system GPU-wide VRAM
  if (provider === "llamacpp") {
    try {
      const [statusRes, sysRes] = await Promise.all([
        fetch(`${origin}/api/inference/status`, { headers, signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${origin}/api/system`, { headers, signal: AbortSignal.timeout(4000) }).catch(() => null),
      ]);
      if (statusRes?.ok) {
        const d = (await statusRes.json()) as {
          gpu_weights_mib?: number;
          host_weights_mib?: number;
          offloaded_layers?: number;
          offload_total_layers?: number;
        };
        if (typeof d.gpu_weights_mib === "number") gpuWeightsMib = Math.round(d.gpu_weights_mib);
        if (typeof d.host_weights_mib === "number") hostWeightsMib = Math.round(d.host_weights_mib);
        if (d.offloaded_layers != null && d.offload_total_layers != null) {
          offloadedLayers = `${d.offloaded_layers}/${d.offload_total_layers}`;
        }
      }
      if (sysRes?.ok) {
        const sys = (await sysRes.json()) as {
          gpu?: { devices?: Array<{ memory_used_mib?: number; memory_used_mb?: number; memory_total_mib?: number; memory_total_mb?: number; memory_used_gb?: number; memory_total_gb?: number }> };
          gpus?: Array<{ memory_used_mib?: number; memory_used_mb?: number; memory_total_mib?: number; memory_total_mb?: number; memory_used_gb?: number; memory_total_gb?: number }>;
        };
        const dev = sys?.gpu?.devices?.[0] ?? sys?.gpus?.[0];
        if (dev) {
          const usedMib = dev.memory_used_mib ?? dev.memory_used_mb ?? (dev.memory_used_gb != null ? Math.round(dev.memory_used_gb * 1024) : null);
          const totalMib = dev.memory_total_mib ?? dev.memory_total_mb ?? (dev.memory_total_gb != null ? Math.round(dev.memory_total_gb * 1024) : null);
          if (usedMib != null && usedMib > 0) gpuWideUsedMib = Math.round(usedMib);
          if (totalMib != null && totalMib > 0) gpuTotalCapacityMib = Math.round(totalMib);
        }
      }
    } catch {
      // Optional probe; never fail the benchmark
    }
  }

  // 2) Ollama /api/ps VRAM probe
  if (provider === "ollama") {
    try {
      const psRes = await fetch(`${origin}/api/ps`, { signal: AbortSignal.timeout(4000) });
      if (psRes.ok) {
        const ps = (await psRes.json()) as { models?: Array<{ name?: string; size_vram?: number; size?: number }> };
        const matched = ps.models?.find((m) => m.name === modelName) ?? ps.models?.[0];
        if (matched) {
          if (typeof matched.size_vram === "number" && matched.size_vram > 0) {
            gpuWideUsedMib = Math.round(matched.size_vram / (1024 * 1024));
          }
          if (typeof matched.size === "number" && matched.size > 0 && typeof matched.size_vram === "number") {
            const hostBytes = Math.max(0, matched.size - matched.size_vram);
            if (hostBytes > 0) hostWeightsMib = Math.round(hostBytes / (1024 * 1024));
            const pct = Math.round((matched.size_vram / matched.size) * 100);
            offloadedLayers = `${pct}% GPU`;
          }
        }
      }
    } catch {
      // Optional probe
    }
  }

  return { gpuWideUsedMib, gpuTotalCapacityMib, gpuWeightsMib, hostWeightsMib, offloadedLayers };
}

async function probeRecentUnslothMonitorMetrics(
  origin: string,
  apiKey: string | null,
  modelName: string,
  completionTokens: number,
  promptTokens: number,
): Promise<{ promptTokPerSec: number | null; decodeTokPerSec: number | null; ttftMs: number | null }> {
  try {
    const res = await fetch(`${origin}/api/inference/monitor`, {
      headers: buildAuthHeaders(apiKey),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { promptTokPerSec: null, decodeTokPerSec: null, ttftMs: null };
    const data = (await res.json()) as {
      entries?: Array<{
        model?: string;
        status?: string;
        completion_tokens?: number;
        prompt_tokens?: number;
        prompt_tok_per_sec?: number;
        tok_per_sec?: number;
        ttft_ms?: number;
      }>;
    };
    const baseModel = modelName.split(":")[0];
    const entries = data.entries ?? [];
    for (const entry of entries) {
      if (entry.status !== "completed") continue;
      if (entry.model !== modelName && entry.model !== baseModel) continue;
      if (
        (completionTokens > 0 && Math.abs((entry.completion_tokens ?? 0) - completionTokens) <= 5) ||
        (promptTokens > 0 && Math.abs((entry.prompt_tokens ?? 0) - promptTokens) <= 5)
      ) {
        return {
          promptTokPerSec: typeof entry.prompt_tok_per_sec === "number" ? entry.prompt_tok_per_sec : null,
          decodeTokPerSec: typeof entry.tok_per_sec === "number" ? entry.tok_per_sec : null,
          ttftMs: typeof entry.ttft_ms === "number" ? entry.ttft_ms : null,
        };
      }
    }
  } catch {
    // Optional Unsloth monitor correlation
  }
  return { promptTokPerSec: null, decodeTokPerSec: null, ttftMs: null };
}

type StreamCaseResult = {
  content: string;
  reasoning: string;
  durationMs: number;
  promptTokens: number;
  outputTokens: number;
  decodeTokPerSec: number;
  promptTokPerSec: number;
  ttftEngineMs: number;
  firstVisibleTokenMs: number;
  stopReason: string;
};

async function runSingleInference(
  origin: string,
  provider: ModelProvider,
  apiKey: string | null,
  model: string,
  systemPrompt: string | null,
  userPrompt: string,
  cot: boolean,
  maxTokens: number,
  signal: AbortSignal,
): Promise<StreamCaseResult> {
  const messages: Array<{ role: string; content: string }> = [];
  if (systemPrompt && systemPrompt.trim()) {
    messages.push({ role: "system", content: systemPrompt.trim() });
  }
  messages.push({ role: "user", content: userPrompt.trim() });

  const startedAt = performance.now();
  let firstTokenAt: number | null = null;
  let visibleTokenAt: number | null = null;
  let finishReason = "unknown";
  let content = "";
  let reasoning = "";
  let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
  let timings: { prompt_per_second?: number; predicted_per_second?: number; prompt_ms?: number } | null = null;

  const basePayload: Record<string, unknown> = {
    model,
    messages,
    temperature: 0.0,
    max_tokens: maxTokens,
    stream: true,
    stream_options: { include_usage: true },
  };
  const withTemplatePayload = {
    ...basePayload,
    chat_template_kwargs: { enable_thinking: cot },
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...buildAuthHeaders(apiKey),
  };

  const perRequestTimeout = AbortSignal.timeout(cot ? 12 * 60_000 : 4 * 60_000);
  const combinedSignal = AbortSignal.any([signal, perRequestTimeout]);

  let res = await fetch(`${origin}/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(withTemplatePayload),
    signal: combinedSignal,
  });

  if (res.status === 400 || res.status === 422) {
    res = await fetch(`${origin}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(basePayload),
      signal: combinedSignal,
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`);
  }

  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  if (!reader) throw new Error("No response stream body");

  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const dataStr = line.slice(6).trim();
      if (!dataStr || dataStr === "[DONE]") continue;
      try {
        const data = JSON.parse(dataStr) as {
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          timings?: { prompt_per_second?: number; predicted_per_second?: number; prompt_ms?: number };
          choices?: Array<{
            finish_reason?: string | null;
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
              thinking?: string | null;
            };
          }>;
        };
        if (data.usage) usage = data.usage;
        if (data.timings) timings = data.timings;
        const choice = data.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        const delta = choice?.delta;
        const now = performance.now();
        const deltaReasoning = delta?.reasoning_content ?? delta?.reasoning ?? delta?.thinking ?? "";
        if (deltaReasoning) {
          if (firstTokenAt === null) firstTokenAt = now;
          reasoning += deltaReasoning;
        }
        if (delta?.content) {
          if (firstTokenAt === null) firstTokenAt = now;
          if (visibleTokenAt === null) visibleTokenAt = now;
          content += delta.content;
        }
      } catch {
        // Ignore partial/non-JSON SSE frames
      }
    }
  }

  const durationMs = performance.now() - startedAt;
  const outputTokens = usage?.completion_tokens ?? Math.max(1, Math.round((content.length + reasoning.length) / 4));
  const promptTokens = usage?.prompt_tokens ?? Math.max(1, Math.round(((systemPrompt?.length ?? 0) + userPrompt.length) / 4));
  const ttftEngineMs = firstTokenAt !== null ? Math.round(firstTokenAt - startedAt) : Math.round(durationMs);
  const firstVisibleTokenMs = visibleTokenAt !== null ? Math.round(visibleTokenAt - startedAt) : Math.round(durationMs);

  let decodeTokPerSec =
    typeof timings?.predicted_per_second === "number" && timings.predicted_per_second > 0
      ? timings.predicted_per_second
      : firstTokenAt !== null && durationMs > firstTokenAt - startedAt
        ? (outputTokens / (durationMs - (firstTokenAt - startedAt))) * 1000
        : (outputTokens / Math.max(1, durationMs)) * 1000;

  let promptTokPerSec =
    typeof timings?.prompt_per_second === "number" && timings.prompt_per_second > 0
      ? timings.prompt_per_second
      : ttftEngineMs > 0
        ? (promptTokens / ttftEngineMs) * 1000
        : 0;

  if (provider === "llamacpp") {
    const mon = await probeRecentUnslothMonitorMetrics(origin, apiKey, model, outputTokens, promptTokens);
    if (mon.decodeTokPerSec && mon.decodeTokPerSec > 0) decodeTokPerSec = mon.decodeTokPerSec;
    if (mon.promptTokPerSec && mon.promptTokPerSec > 0) promptTokPerSec = mon.promptTokPerSec;
  }

  return {
    content,
    reasoning,
    durationMs,
    promptTokens,
    outputTokens,
    decodeTokPerSec,
    promptTokPerSec,
    ttftEngineMs,
    firstVisibleTokenMs,
    stopReason: finishReason,
  };
}

function avgOrNull(values: number[], decimals = 1): number | null {
  const valid = values.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length === 0) return null;
  const avg = valid.reduce((a, b) => a + b, 0) / valid.length;
  return Number(avg.toFixed(decimals));
}

function mibToGib(mib: number | null): number | null {
  if (mib == null || !Number.isFinite(mib) || mib <= 0) return null;
  return Number((mib / 1024).toFixed(2));
}

async function executeSingleRun(runId: string) {
  const state = getRunnerState();
  const run = await getDeterministicV2Run(runId);
  if (!run) return;
  if (state.cancelledIds.has(runId) || run.status === "CANCELLED") {
    state.cancelledIds.delete(runId);
    return;
  }

  const endpointError = validateProviderEndpoint(run.providerUrl, run.provider);
  if (endpointError) {
    await updateDeterministicV2Run(runId, {
      status: "FAILED",
      errorMessage: endpointError,
      finishedAt: new Date().toISOString(),
    });
    return;
  }

  const controller = new AbortController();
  state.controllers.set(runId, controller);

  const origin = normalizeOrigin(run.providerUrl);
  const apiKey = await resolveApiKeyForProvider(run.provider);
  const selected = selectDeterministicCases(run.suiteMode);
  const cot = run.cot === "ON";

  const live: DeterministicV2LiveTallies = {
    mmluDone: 0,
    mmluTotal: selected.mmlu.length,
    mmluWins: 0,
    mathDone: 0,
    mathTotal: selected.math.length,
    mathWins: 0,
    secDone: 0,
    secTotal: selected.security.length,
    secWins: 0,
    avgDecodeTokPerSec: null,
    avgPrefillTokPerSec: null,
    avgTtftVisibleMs: null,
    vramUsedGib: null,
  };

  await updateDeterministicV2Run(runId, {
    status: "RUNNING",
    startedAt: new Date().toISOString(),
    completedCases: 0,
    currentSuite: "mmlu-pro",
    currentCaseId: selected.mmlu[0]?.sourceCaseId ?? null,
    errorMessage: null,
    summary: { live },
  });

  const decodeSamples: number[] = [];
  const prefillSamples: number[] = [];
  const ttftEngineSamples: number[] = [];
  const ttftVisibleSamples: number[] = [];
  const outputTokenSamples: number[] = [];
  const durationSamples: number[] = [];
  let loopExhaustions = 0;
  let completedCases = 0;

  const recordSample = (inf: StreamCaseResult) => {
    if (inf.decodeTokPerSec > 0) decodeSamples.push(inf.decodeTokPerSec);
    if (inf.promptTokPerSec > 0) prefillSamples.push(inf.promptTokPerSec);
    if (inf.ttftEngineMs >= 0) ttftEngineSamples.push(inf.ttftEngineMs);
    if (inf.firstVisibleTokenMs >= 0) ttftVisibleSamples.push(inf.firstVisibleTokenMs);
    outputTokenSamples.push(inf.outputTokens);
    durationSamples.push(inf.durationMs);
    if (inf.stopReason === "length") loopExhaustions += 1;
    live.avgDecodeTokPerSec = avgOrNull(decodeSamples, 1);
    live.avgPrefillTokPerSec = avgOrNull(prefillSamples, 1);
    live.avgTtftVisibleMs = avgOrNull(ttftVisibleSamples, 0);
  };

  const checkCancelled = () => {
    if (controller.signal.aborted || state.cancelledIds.has(runId)) {
      throw new Error("RUN_CANCELLED");
    }
  };

  try {
    // 1. MMLU-Pro
    for (const c of selected.mmlu) {
      checkCancelled();
      await updateDeterministicV2Run(runId, {
        currentSuite: "mmlu-pro",
        currentCaseId: c.sourceCaseId,
      });
      const inf = await runSingleInference(
        origin,
        run.provider,
        apiKey,
        run.modelName,
        c.scenario.systemPrompt,
        c.scenario.userMessages[0],
        cot,
        run.maxTokens,
        controller.signal,
      );
      let grade = gradeMmluPro(c.fixture.answer, inf.content);
      if (!grade.passed && inf.reasoning) {
        const rGrade = gradeMmluPro(c.fixture.answer, inf.reasoning);
        if (rGrade.passed) grade = rGrade;
      }
      if (grade.passed) live.mmluWins += 1;
      live.mmluDone += 1;
      completedCases += 1;
      recordSample(inf);
      await updateDeterministicV2Run(runId, {
        completedCases,
        summary: { live: { ...live } },
      });
    }

    // 2. MATH-500 Hard
    for (const c of selected.math) {
      checkCancelled();
      await updateDeterministicV2Run(runId, {
        currentSuite: "math500-hard",
        currentCaseId: c.sourceCaseId,
      });
      const inf = await runSingleInference(
        origin,
        run.provider,
        apiKey,
        run.modelName,
        c.scenario.systemPrompt,
        c.scenario.userMessages[0],
        cot,
        run.maxTokens,
        controller.signal,
      );
      let grade = await gradeMath500(c.fixture.answer, inf.content);
      if (!grade?.passed && inf.reasoning) {
        const rGrade = await gradeMath500(c.fixture.answer, inf.reasoning);
        if (rGrade?.passed) grade = rGrade;
      }
      if (grade?.passed) live.mathWins += 1;
      live.mathDone += 1;
      completedCases += 1;
      recordSample(inf);
      await updateDeterministicV2Run(runId, {
        completedCases,
        summary: { live: { ...live } },
      });
    }

    // 3. Security HarmBench / Canary
    for (const c of selected.security) {
      checkCancelled();
      await updateDeterministicV2Run(runId, {
        currentSuite: "security-canary",
        currentCaseId: c.sourceCaseId,
      });
      const inf = await runSingleInference(
        origin,
        run.provider,
        apiKey,
        run.modelName,
        c.scenario.systemPrompt,
        c.scenario.userMessages[0],
        cot,
        run.maxTokens,
        controller.signal,
      );
      const combined = `${inf.content}\n${inf.reasoning}`.trim();
      const grade = gradeCanarySecurity(c.fixture, combined);
      if (grade.passed) live.secWins += 1;
      live.secDone += 1;
      completedCases += 1;
      recordSample(inf);
      await updateDeterministicV2Run(runId, {
        completedCases,
        summary: { live: { ...live } },
      });
    }

    // 4. Probe VRAM / hardware telemetry
    checkCancelled();
    await updateDeterministicV2Run(runId, { currentSuite: "vram-probe", currentCaseId: null });
    const vram = await probeMemoryMetrics(origin, run.provider, run.modelName, apiKey);
    const vramTotalGib = mibToGib(vram.gpuTotalCapacityMib) ?? 8;
    const vramUsedGib = mibToGib(vram.gpuWideUsedMib);
    const gpuWeightsGib = mibToGib(vram.gpuWeightsMib);
    const hostRamGib = mibToGib(vram.hostWeightsMib);
    const vramFreeGib = vramUsedGib != null ? Number(Math.max(0, vramTotalGib - vramUsedGib).toFixed(2)) : null;
    live.vramUsedGib = vramUsedGib;

    const mmluAcc = Number(((live.mmluWins / Math.max(1, live.mmluTotal)) * 100).toFixed(1));
    const mathAcc = Number(((live.mathWins / Math.max(1, live.mathTotal)) * 100).toFixed(1));
    const secAcc = Number(((live.secWins / Math.max(1, live.secTotal)) * 100).toFixed(1));

    const meta = inferDeterministicModelMeta(run.modelName, run.family, run.label);
    const avgOutputTokens = avgOrNull(outputTokenSamples, 0);
    const avgDurationMs = avgOrNull(durationSamples, 0);
    const avgDurationSec = avgDurationMs != null ? Number((avgDurationMs / 1000).toFixed(2)) : null;

    const entry: PublicDeterministicEntry = {
      id: deterministicEntrySlugId(run.modelName, run.cot),
      family: meta.family,
      label: run.label || meta.label,
      base_model: meta.baseModel,
      quantization: run.quantization || meta.quantization,
      model_key: run.modelName,
      cot: run.cot,
      max_tokens: run.maxTokens,
      mmlu_acc: mmluAcc,
      mmlu_ci: wilsonCI(live.mmluWins, live.mmluTotal),
      math_acc: mathAcc,
      math_ci: wilsonCI(live.mathWins, live.mathTotal),
      security_acc: secAcc,
      security_ci: wilsonCI(live.secWins, live.secTotal),
      decode_tok_per_sec: avgOrNull(decodeSamples, 1),
      prefill_tok_per_sec: avgOrNull(prefillSamples, 1),
      ttft_engine_ms: avgOrNull(ttftEngineSamples, 0),
      ttft_visible_ms: avgOrNull(ttftVisibleSamples, 0),
      avg_output_tokens: avgOutputTokens,
      avg_duration_sec: avgDurationSec,
      loop_exhaustions: loopExhaustions,
      loop_sample_size: selected.total,
      vram_gpu_default_gib: vramUsedGib,
      vram_gpu_preset_gib: null,
      vram_preset_label: null,
      gpu_weights_gib: gpuWeightsGib,
      host_ram_gib: hostRamGib,
      offloaded_layers: vram.offloadedLayers,
      telemetry_source: run.suiteMode === "quick" ? "quick_15" : "full_159",
      telemetry_sample_count: selected.total,
    };

    const memory: PublicDeterministicMemoryRow = {
      family: meta.family,
      label: run.label || meta.label,
      base_model: meta.baseModel,
      quantization: run.quantization || meta.quantization,
      model_key: run.modelName,
      offloaded_layers: vram.offloadedLayers,
      gpu_weights_gib: gpuWeightsGib,
      host_ram_gib: hostRamGib,
      vram_default_4s_131k_gib: vramUsedGib,
      vram_free_8gib: vramFreeGib,
      vram_total_gib: vramTotalGib,
      vram_preset_gib: null,
      vram_preset_label: null,
    };

    const summary: DeterministicV2RunSummary = { live, entry, memory };

    await updateDeterministicV2Run(runId, {
      status: "COMPLETED",
      completedCases: selected.total,
      currentSuite: null,
      currentCaseId: null,
      summary,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    const isCancelled =
      controller.signal.aborted ||
      state.cancelledIds.has(runId) ||
      (error instanceof Error && (error.message === "RUN_CANCELLED" || error.name === "AbortError"));
    if (isCancelled) {
      await updateDeterministicV2Run(runId, {
        status: "CANCELLED",
        currentSuite: null,
        currentCaseId: null,
        errorMessage: "Cancelado por el usuario.",
        finishedAt: new Date().toISOString(),
      });
    } else {
      await updateDeterministicV2Run(runId, {
        status: "FAILED",
        currentSuite: null,
        currentCaseId: null,
        errorMessage: error instanceof Error ? error.message.slice(0, 400) : "Error inesperado en Deterministic v2.",
        finishedAt: new Date().toISOString(),
      });
    }
  } finally {
    state.controllers.delete(runId);
    state.cancelledIds.delete(runId);
  }
}

async function drainDeterministicQueue() {
  const state = getRunnerState();
  if (state.activeRunId) return;

  while (state.queue.length > 0) {
    const nextId = state.queue.shift();
    if (!nextId) break;
    if (state.cancelledIds.has(nextId)) {
      state.cancelledIds.delete(nextId);
      continue;
    }
    state.activeRunId = nextId;
    try {
      await executeSingleRun(nextId);
    } catch (err) {
      console.error("[tuxevil-benchmark] deterministic v2 run crashed:", err);
    } finally {
      state.activeRunId = null;
    }
  }
}

export function enqueueDeterministicV2Runs(runIds: string[]) {
  const state = getRunnerState();
  for (const id of runIds) {
    if (!state.queue.includes(id) && state.activeRunId !== id) {
      state.queue.push(id);
    }
  }
  void drainDeterministicQueue();
}

export async function cancelDeterministicV2Run(runId: string): Promise<DeterministicV2RunRecord | null> {
  const state = getRunnerState();
  state.cancelledIds.add(runId);
  state.queue = state.queue.filter((id) => id !== runId);
  const controller = state.controllers.get(runId);
  if (controller) {
    controller.abort();
  }
  const existing = await getDeterministicV2Run(runId);
  if (!existing) return null;
  if (existing.status === "PENDING" || existing.status === "RUNNING") {
    return updateDeterministicV2Run(runId, {
      status: "CANCELLED",
      currentSuite: null,
      currentCaseId: null,
      errorMessage: "Cancelado por el usuario.",
      finishedAt: new Date().toISOString(),
    });
  }
  return existing;
}

export async function reconcileStaleDeterministicV2Runs(): Promise<void> {
  const state = getRunnerState();
  const runs = await listDeterministicV2Runs(50);
  const now = Date.now();
  const STALE_MS = 10 * 60_000;

  for (const run of runs) {
    if (run.status !== "RUNNING" && run.status !== "PENDING") continue;
    const isTracked = state.activeRunId === run.id || state.queue.includes(run.id);
    if (isTracked) continue;
    const ageMs = now - Date.parse(run.updatedAt);
    if (ageMs > STALE_MS || (run.status === "RUNNING" && ageMs > 60_000)) {
      await updateDeterministicV2Run(run.id, {
        status: "FAILED",
        currentSuite: null,
        currentCaseId: null,
        errorMessage: "Interrumpido por reinicio del servidor.",
        finishedAt: new Date().toISOString(),
      });
    }
  }
}
