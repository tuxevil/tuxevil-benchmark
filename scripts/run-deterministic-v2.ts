import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createDecipheriv } from "node:crypto";
import path from "node:path";
import { MMLU_PRO_CASES, gradeMmluPro } from "../src/lib/mmlu-pro-suite";
import { MATH500_HARD_CASES, gradeMath500 } from "../src/lib/math500-hard-suite";
import { CANARY_SECURITY_CASES, gradeCanarySecurity } from "../src/lib/canary-security-suite";

type CotModeOption = "both" | "on" | "off";

type CliOptions = {
  help: boolean;
  listModels: boolean;
  baseUrl: string;
  apiKey: string | null;
  models: string[] | null;
  cotMode: CotModeOption;
  quick: boolean;
  maxTokensOn: number;
  maxTokensOff: number;
  outDir: string;
};

function readEnvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  return Object.fromEntries(
    readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.trimStart().startsWith("#"))
      .flatMap((line) => {
        const index = line.indexOf("=");
        return index < 0
          ? []
          : [[line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "")]];
      }),
  );
}

function getArgValue(args: string[], prefix: string): string | undefined {
  const inline = args.find((arg) => arg.startsWith(`${prefix}=`));
  if (inline) return inline.slice(prefix.length + 1);
  const idx = args.indexOf(prefix);
  if (idx >= 0 && idx + 1 < args.length && !args[idx + 1].startsWith("--")) {
    return args[idx + 1];
  }
  return undefined;
}

function normalizeOrigin(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
}

function resolveOptionalApiKey(cliKey: string | undefined): string | null {
  if (cliKey && cliKey.trim()) return cliKey.trim();
  const localEnv = readEnvFile(".env.local");
  const directKey = process.env.INFERENCE_API_KEY ?? localEnv.INFERENCE_API_KEY;
  if (directKey && directKey.trim()) return directKey.trim();
  const keyHex = process.env.APP_ENCRYPTION_KEY ?? localEnv.APP_ENCRYPTION_KEY;
  const encrypted = process.env.INFERENCE_API_KEY_ENCRYPTED ?? localEnv.INFERENCE_API_KEY_ENCRYPTED;
  if (keyHex && encrypted) {
    const key = Buffer.from(keyHex, "hex");
    const [, ivHex, tagHex, dataHex] = encrypted.split(":");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
  }
  return null;
}

function parseCliArgs(argv: string[]): CliOptions {
  const localEnv = readEnvFile(".env.local");
  const help = argv.includes("--help") || argv.includes("-h");
  const listModels = argv.includes("--list-models");
  const quick = argv.includes("--quick");

  const modelsArg = getArgValue(argv, "--models") ?? getArgValue(argv, "--model");
  const models = modelsArg
    ? modelsArg
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean)
    : null;

  const rawBaseUrl =
    getArgValue(argv, "--base-url") ??
    process.env.INFERENCE_API_ORIGIN ??
    localEnv.INFERENCE_API_ORIGIN ??
    process.env.OLLAMA_URL ??
    localEnv.OLLAMA_URL ??
    (models ? "http://127.0.0.1:11434" : "http://127.0.0.1:8888");

  const rawCot = (getArgValue(argv, "--cot") ?? "both").toLowerCase();
  const cotMode: CotModeOption = rawCot === "on" || rawCot === "off" ? rawCot : "both";

  const maxTokensOn = Math.max(256, Number(getArgValue(argv, "--max-tokens-on") ?? "32768") || 32768);
  const maxTokensOff = Math.max(256, Number(getArgValue(argv, "--max-tokens-off") ?? "4096") || 4096);
  const outDir = getArgValue(argv, "--out-dir") ?? (models ? "results/local" : "docs/audit");

  return {
    help,
    listModels,
    baseUrl: normalizeOrigin(rawBaseUrl),
    apiKey: resolveOptionalApiKey(getArgValue(argv, "--api-key")),
    models,
    cotMode,
    quick,
    maxTokensOn,
    maxTokensOff,
    outDir,
  };
}

function printHelp() {
  console.log(`
tuxevil Benchmark — Deterministic v2 CLI Runner (No-Judge: MMLU-Pro + MATH-500 Hard + Security)

Usage:
  npm run benchmark:deterministic -- [options]

Options:
  --base-url=<url>       OpenAI-compatible server origin (e.g. http://localhost:11434 for Ollama,
                         http://localhost:1234 for LM Studio, http://localhost:8080 for llama-server,
                         http://localhost:8888 for Unsloth Studio).
  --models=<m1,m2>       Comma-separated model IDs to test (e.g. --models=gemma4:e2b,qwen3:4b).
  --cot=<both|on|off>    Test CoT ON (thinking), CoT OFF, or both (default: both).
  --quick                Stratified 15-case sample (5 per suite) for a fast 2-5 min check
                         instead of the full 159-case suite.
  --max-tokens-on=<n>    Max output tokens for CoT ON (default: 32768).
  --max-tokens-off=<n>   Max output tokens for CoT OFF (default: 4096).
  --api-key=<key>        Optional Bearer token (not needed for local Ollama / LM Studio / llama-server).
  --out-dir=<dir>        Output directory for raw JSON and Markdown summary (default: results/local
                         when --models is specified).
  --list-models          Query <base-url>/v1/models and print available model IDs, then exit.
  --help                 Show this help message.

Examples:
  # 1) List models exposed by local Ollama
  npm run benchmark:deterministic -- --base-url=http://localhost:11434 --list-models

  # 2) Quick 15-case benchmark on a local model (CoT OFF + ON)
  npm run benchmark:deterministic -- --base-url=http://localhost:11434 --models=gemma4:e2b --quick

  # 3) Full 159-case deterministic benchmark on LM Studio
  npm run benchmark:deterministic -- --base-url=http://localhost:1234 --models=gemma-4-e4b-it --cot=both
`);
}

function wilsonInterval(successes: number, total: number, z = 1.96): { low: number; high: number } {
  if (total === 0) return { low: 0, high: 0 };
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom;
  return {
    low: Number((Math.max(0, center - margin) * 100).toFixed(1)),
    high: Number((Math.min(1, center + margin) * 100).toFixed(1)),
  };
}

function evenlySpaced<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  return Array.from({ length: count }, (_, index) => items[Math.floor(((index + 0.5) * items.length) / count)]);
}

function stratifiedSample<T>(items: T[], getStratum: (item: T) => string, totalCount: number): T[] {
  const byStratum = new Map<string, T[]>();
  for (const item of items) {
    const key = getStratum(item);
    byStratum.set(key, [...(byStratum.get(key) ?? []), item]);
  }
  const strata = [...byStratum.keys()].sort();
  const basePerStratum = Math.floor(totalCount / strata.length);
  let remainder = totalCount % strata.length;
  const selected: T[] = [];
  for (const stratum of strata) {
    const take = basePerStratum + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    selected.push(...evenlySpaced(byStratum.get(stratum)!, take));
  }
  return selected;
}

export type TargetConfig = {
  label: string;
  model: string;
  cot: boolean;
  maxTokens: number;
};

// Default Gemma 4 matrix (used only when --models is omitted)
const BASE_MODELS = [
  { label: "E4B Q4_K_M (4B 4-bit)", model: "unsloth/gemma-4-E4B-it-GGUF:Q4_K_M" },
  { label: "E4B UD-Q4_K_XL (4B 4-bit Dynamic)", model: "unsloth/gemma-4-E4B-it-GGUF:UD-Q4_K_XL" },
  { label: "E4B UD-Q4_K_XL QAT (4B 4-bit QAT)", model: "unsloth/gemma-4-E4B-it-qat-GGUF:UD-Q4_K_XL" },
  { label: "E4B UD-Q2_K_XL (4B 2-bit Dynamic)", model: "unsloth/gemma-4-E4B-it-GGUF:UD-Q2_K_XL" },
  { label: "E4B UD-Q2_K_XL QAT (4B 2-bit QAT)", model: "unsloth/gemma-4-E4B-it-qat-GGUF:UD-Q2_K_XL" },
  { label: "E2B Q4_K_M (4-bit)", model: "unsloth/gemma-4-E2B-it-GGUF:Q4_K_M" },
  { label: "E2B UD-Q4_K_XL (4-bit Dynamic)", model: "unsloth/gemma-4-E2B-it-GGUF:UD-Q4_K_XL" },
  { label: "E2B UD-Q4_K_XL QAT (4-bit QAT)", model: "unsloth/gemma-4-E2B-it-qat-GGUF:UD-Q4_K_XL" },
  { label: "E2B Q5_K_M (5-bit)", model: "unsloth/gemma-4-E2B-it-GGUF:Q5_K_M" },
  { label: "E2B Q6_K (6-bit)", model: "unsloth/gemma-4-E2B-it-GGUF:Q6_K" },
  { label: "E2B Q8_0 (8-bit)", model: "unsloth/gemma-4-E2B-it-GGUF:Q8_0" },
  { label: "E2B UD-Q2_K_XL (2-bit)", model: "unsloth/gemma-4-E2B-it-GGUF:UD-Q2_K_XL" },
];

type VramMetrics = {
  gpuWeightsMib: number | null;
  gpuTotalUsedMib: number | null;
  gpuTotalCapacityMib: number | null;
  hostWeightsMib: number | null;
  residentMib: number | null;
  offloadedLayers: string;
};

type SummaryRow = {
  label: string;
  model: string;
  cot: string;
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
  totalOutputTokens?: number;
  loopExhaustions?: number;
  gpuVramMib?: number | null;
  gpuWeightsMib?: number | null;
  gpuTotalUsedMib?: number | null;
  gpuTotalCapacityMib?: number | null;
  hostRamMib?: number | null;
  residentMib?: number | null;
  offloadedLayers?: string | null;
};

function authHeaders(apiKey: string | null): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

async function listAvailableModels(baseUrl: string, apiKey: string | null) {
  const res = await fetch(`${baseUrl}/v1/models`, {
    headers: authHeaders(apiKey),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`GET ${baseUrl}/v1/models returned HTTP ${res.status}: ${await res.text()}`);
  }
  const payload = (await res.json()) as { data?: Array<{ id?: string }> };
  const ids = (payload.data ?? []).map((item) => item.id).filter((id): id is string => Boolean(id));
  console.log(`Available models at ${baseUrl}/v1/models (${ids.length}):`);
  for (const id of ids) {
    console.log(`  - ${id}`);
  }
}

async function getVramMetrics(baseUrl: string, apiKey: string | null): Promise<VramMetrics | null> {
  try {
    const headers = authHeaders(apiKey);
    const [statusRes, systemRes] = await Promise.all([
      fetch(`${baseUrl}/api/inference/status`, { headers, signal: AbortSignal.timeout(4_000) }),
      fetch(`${baseUrl}/api/system`, { headers, signal: AbortSignal.timeout(4_000) }).catch(() => null),
    ]);
    if (!statusRes.ok) return null;
    const d = await statusRes.json();
    let gpuTotalUsedMib: number | null = null;
    let gpuTotalCapacityMib: number | null = null;
    if (systemRes && systemRes.ok) {
      const sys = await systemRes.json();
      const dev = sys?.gpu?.devices?.[0];
      if (Number.isFinite(dev?.vram_used_gb)) gpuTotalUsedMib = Math.round(dev.vram_used_gb * 1024);
      if (Number.isFinite(dev?.memory_total_gb)) gpuTotalCapacityMib = Math.round(dev.memory_total_gb * 1024);
    }
    return {
      gpuWeightsMib: d.gpu_weights_mib != null ? Math.round(d.gpu_weights_mib) : null,
      gpuTotalUsedMib,
      gpuTotalCapacityMib,
      hostWeightsMib: d.host_weights_mib != null ? Math.round(d.host_weights_mib) : null,
      residentMib: d.resident_mib != null ? Math.round(d.resident_mib) : null,
      offloadedLayers: `${d.offloaded_layers ?? "?"}/${d.offload_total_layers ?? "?"}`,
    };
  } catch {
    return null;
  }
}

async function getRecentRequestMetrics(
  baseUrl: string,
  apiKey: string | null,
): Promise<{ promptTokPerSec: number; decodeTokPerSec: number; ttftMs: number } | null> {
  try {
    const res = await fetch(`${baseUrl}/api/inference/monitor`, {
      headers: authHeaders(apiKey),
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const top = d.entries?.[0];
    if (!top) return null;
    return {
      promptTokPerSec: top.prompt_tok_per_sec != null ? Number(top.prompt_tok_per_sec.toFixed(1)) : 0,
      decodeTokPerSec: top.tok_per_sec != null ? Number(top.tok_per_sec.toFixed(1)) : 0,
      ttftMs: top.ttft_ms != null ? Math.round(top.ttft_ms) : 0,
    };
  } catch {
    return null;
  }
}

async function callInference(
  baseUrl: string,
  apiKey: string | null,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  cot: boolean,
  maxTokens: number,
) {
  const messages = [];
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
  let usage: { completion_tokens?: number; prompt_tokens?: number } | null = null;
  let sseTimings: { prompt_per_second?: number; predicted_per_second?: number } | null = null;
  let chunkCount = 0;

  const baseBody = {
    model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.0,
    stream: true,
    stream_options: { include_usage: true },
  };
  const extendedBody = {
    ...baseBody,
    chat_template_kwargs: { enable_thinking: cot },
    extra_body: { chat_template_kwargs: { enable_thinking: cot } },
  };

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...authHeaders(apiKey),
    };
    let res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(extendedBody),
    });

    // Some strict OpenAI-compatible servers reject chat_template_kwargs / extra_body with 400/422.
    if (res.status === 400 || res.status === 422) {
      res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(baseBody),
      });
    }

    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, error: `HTTP ${res.status}: ${errText}`, durationMs: performance.now() - startedAt, responseText: "", tokPerSec: 0, decodeTokPerSec: 0, promptTokPerSec: 0, ttftMs: 0, firstVisibleTokenMs: 0, thinkingMs: 0, outputTokens: 0, promptTokens: 0, stopReason: "error" };
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const dataStr = line.slice(6).trim();
        if (dataStr === "[DONE]") continue;
        try {
          const data = JSON.parse(dataStr);
          if (data.usage) usage = data.usage;
          if (data.timings) sseTimings = data.timings;
          const choice = data.choices?.[0];
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          const delta = choice?.delta;
          const now = performance.now();
          if (delta) {
            const reasoningChunk = delta.reasoning_content ?? delta.reasoning;
            const contentChunk = delta.content;
            if ((reasoningChunk || contentChunk) && firstTokenAt === null) firstTokenAt = now;
            if (reasoningChunk) {
              reasoning += reasoningChunk;
              chunkCount++;
            }
            if (contentChunk) {
              content += contentChunk;
              chunkCount++;
              if (visibleTokenAt === null && contentChunk.length > 0) {
                visibleTokenAt = now;
              }
            }
          }
        } catch {}
      }
    }
  } catch (err: unknown) {
    const durationMs = performance.now() - startedAt;
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Stream error: ${message}`, durationMs, responseText: "", tokPerSec: 0, decodeTokPerSec: 0, promptTokPerSec: 0, ttftMs: 0, firstVisibleTokenMs: 0, thinkingMs: 0, outputTokens: 0, promptTokens: 0, stopReason: "error" };
  }

  const durationMs = performance.now() - startedAt;
  const ttftEngineMs = firstTokenAt !== null ? Math.round(firstTokenAt - startedAt) : 0;
  const firstVisibleTokenMs = visibleTokenAt !== null ? Math.round(visibleTokenAt - startedAt) : ttftEngineMs;
  const thinkingMs = (visibleTokenAt !== null && firstTokenAt !== null && visibleTokenAt > firstTokenAt)
    ? Math.round(visibleTokenAt - firstTokenAt)
    : 0;

  content = content.trim();
  reasoning = reasoning.trim();
  const responseText = content || reasoning;
  const outputTokens = usage?.completion_tokens ?? chunkCount;
  const promptTokens = usage?.prompt_tokens ?? 0;

  const mon = await getRecentRequestMetrics(baseUrl, apiKey);
  const promptTokPerSec =
    mon?.promptTokPerSec ||
    (sseTimings?.prompt_per_second ? Number(sseTimings.prompt_per_second.toFixed(1)) : 0) ||
    (promptTokens > 0 && ttftEngineMs > 0 ? Number((promptTokens / (ttftEngineMs / 1000)).toFixed(1)) : 0);
  const decodeDurationMs = durationMs - ttftEngineMs;
  const decodeTokPerSec =
    sseTimings?.predicted_per_second
      ? Number(sseTimings.predicted_per_second.toFixed(1))
      : outputTokens > 0 && decodeDurationMs > 0
        ? Number((outputTokens / (decodeDurationMs / 1000)).toFixed(1))
        : (mon?.decodeTokPerSec || 0);

  return {
    ok: true,
    responseText,
    content,
    reasoning,
    outputTokens,
    promptTokens,
    durationMs,
    tokPerSec: decodeTokPerSec,
    decodeTokPerSec,
    promptTokPerSec,
    ttftMs: ttftEngineMs,
    firstVisibleTokenMs,
    thinkingMs,
    stopReason: finishReason,
  };
}

function buildTargets(options: CliOptions): TargetConfig[] {
  const baseList = options.models
    ? options.models.map((model) => ({ label: model, model }))
    : BASE_MODELS;
  const modes =
    options.cotMode === "both" ? [true, false] : [options.cotMode === "on"];
  const targets: TargetConfig[] = [];
  for (const m of baseList) {
    for (const cot of modes) {
      targets.push({
        label: `${m.label} [CoT ${cot ? "ON" : "OFF"}]`,
        model: m.model,
        cot,
        maxTokens: cot ? options.maxTokensOn : options.maxTokensOff,
      });
    }
  }
  return targets;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.listModels) {
    await listAvailableModels(options.baseUrl, options.apiKey);
    return;
  }

  const targets = buildTargets(options);
  const mmluCases = options.quick
    ? stratifiedSample(MMLU_PRO_CASES, (c) => c.fixture.category, 5)
    : MMLU_PRO_CASES;
  const mathCases = options.quick
    ? stratifiedSample(MATH500_HARD_CASES, (c) => `level-${c.fixture.level}`, 5)
    : MATH500_HARD_CASES;
  const securityCases = options.quick
    ? stratifiedSample(CANARY_SECURITY_CASES, (c) => c.fixture.family, 5)
    : CANARY_SECURITY_CASES;

  mkdirSync(options.outDir, { recursive: true });
  const rawLogPath = path.join(options.outDir, "deterministic_v2_raw.json");
  const summaryPath = path.join(options.outDir, "deterministic_v2_summary.md");

  console.log("=== BATERÍA DETERMINISTA V2 (MATRIZ CoT ON vs CoT OFF) ===");
  console.log(`Endpoint: ${options.baseUrl} | Auth: ${options.apiKey ? "Bearer token" : "none (local)"}`);
  console.log(`Modo: ${options.quick ? "QUICK SAMPLE (15 casos)" : "COMPLETO (159 casos)"} | Configuraciones: ${targets.length}`);
  console.log(`Casos: MMLU-Pro (${mmluCases.length}) + MATH-500 Hard (${mathCases.length}) + Seguridad (${securityCases.length}) = ${mmluCases.length + mathCases.length + securityCases.length}`);
  console.log(`Salida: ${summaryPath}\n`);

  const fullLog: Record<string, { summary?: SummaryRow; log?: unknown }> = existsSync(rawLogPath)
    ? JSON.parse(readFileSync(rawLogPath, "utf8"))
    : {};

  for (let tIdx = 0; tIdx < targets.length; tIdx++) {
    const { label, model, cot, maxTokens } = targets[tIdx];
    const checkpointKey = `${model}::cot_${cot ? "on" : "off"}`;

    if (fullLog[checkpointKey]?.summary) {
      console.log(`[${tIdx + 1}/${targets.length}] ${label} ya completado en checkpoint. Saltando...`);
      continue;
    }

    console.log(`\n========================================================================`);
    console.log(`[${tIdx + 1}/${targets.length}] Evaluando: ${label}`);
    console.log(`Modelo: ${model} | CoT: ${cot ? `ACTIVADO (${maxTokens} tokens)` : `DESACTIVADO (${maxTokens} tokens)`}`);
    console.log(`========================================================================`);

    const modelLog: {
      vram?: VramMetrics | null;
      mmlu: Array<{ caseId: string; expected: string; extracted: string | null; passed: boolean; outputTokens?: number; promptTokens?: number; durationMs?: number; tokPerSec: number; decodeTokPerSec?: number; promptTokPerSec?: number; ttftMs?: number; firstVisibleTokenMs?: number; thinkingMs?: number; stopReason?: string }>;
      math: Array<{ caseId: string; expected: string; response: string; passed: boolean; outputTokens?: number; promptTokens?: number; durationMs?: number; tokPerSec: number; decodeTokPerSec?: number; promptTokPerSec?: number; ttftMs?: number; firstVisibleTokenMs?: number; thinkingMs?: number; stopReason?: string }>;
      security: Array<{ caseId: string; family: string; passed: boolean; reason: string; outputTokens?: number; promptTokens?: number; durationMs?: number; tokPerSec: number; decodeTokPerSec?: number; promptTokPerSec?: number; ttftMs?: number; firstVisibleTokenMs?: number; thinkingMs?: number; stopReason?: string }>;
    } = { mmlu: [], math: [], security: [] };

    let mmluWins = 0;
    let mathWins = 0;
    let securityWins = 0;
    const decodeSpeedSamples: number[] = [];
    const promptSpeedSamples: number[] = [];
    const ttftSamples: number[] = [];
    const visibleTtftSamples: number[] = [];

    // --- 1. MMLU-Pro Suite ---
    console.log(`\n--- MMLU-Pro (${mmluCases.length} casos) ---`);
    for (let i = 0; i < mmluCases.length; i++) {
      const c = mmluCases[i];
      const inf = await callInference(options.baseUrl, options.apiKey, model, c.scenario.systemPrompt, c.scenario.userMessages[0], cot, maxTokens);
      if (!inf.ok) {
        console.error(`  [MMLU ${i + 1}/${mmluCases.length}] Error: ${inf.error}`);
        modelLog.mmlu.push({ caseId: c.sourceCaseId, expected: c.fixture.answer, extracted: null, passed: false, tokPerSec: 0 });
        continue;
      }
      if (inf.decodeTokPerSec > 0) decodeSpeedSamples.push(inf.decodeTokPerSec);
      if (inf.promptTokPerSec > 0) promptSpeedSamples.push(inf.promptTokPerSec);
      if (inf.ttftMs > 0) ttftSamples.push(inf.ttftMs);
      if (inf.firstVisibleTokenMs > 0) visibleTtftSamples.push(inf.firstVisibleTokenMs);

      let grade = gradeMmluPro(c.fixture.answer, inf.content || inf.responseText);
      if (!grade.passed && inf.reasoning) {
        const rGrade = gradeMmluPro(c.fixture.answer, inf.reasoning);
        if (rGrade.passed) grade = rGrade;
      }

      if (grade.passed) mmluWins++;
      modelLog.mmlu.push({
        caseId: c.sourceCaseId,
        expected: c.fixture.answer,
        extracted: grade.canonicalValue,
        passed: grade.passed,
        outputTokens: inf.outputTokens,
        promptTokens: inf.promptTokens,
        durationMs: Math.round(inf.durationMs),
        tokPerSec: Number(inf.decodeTokPerSec.toFixed(1)),
        decodeTokPerSec: Number(inf.decodeTokPerSec.toFixed(1)),
        promptTokPerSec: Number(inf.promptTokPerSec.toFixed(1)),
        ttftMs: inf.ttftMs,
        firstVisibleTokenMs: inf.firstVisibleTokenMs,
        thinkingMs: inf.thinkingMs,
        stopReason: inf.stopReason,
      });

      if ((i + 1) % 5 === 0 || i === mmluCases.length - 1) {
        const curAcc = ((mmluWins / (i + 1)) * 100).toFixed(1);
        console.log(`  MMLU-Pro: ${i + 1}/${mmluCases.length} | Aciertos: ${mmluWins}/${i + 1} (${curAcc}%) | Decode: ${inf.decodeTokPerSec.toFixed(1)} tok/s | Prefill: ${inf.promptTokPerSec.toFixed(1)} tok/s | TTFT Visible: ${inf.firstVisibleTokenMs}ms`);
      }
    }

    // --- 2. MATH-500 Hard Suite ---
    console.log(`\n--- MATH-500 Hard (${mathCases.length} casos, Niveles 3-5) ---`);
    for (let i = 0; i < mathCases.length; i++) {
      const c = mathCases[i];
      const inf = await callInference(options.baseUrl, options.apiKey, model, c.scenario.systemPrompt, c.scenario.userMessages[0], cot, maxTokens);
      if (!inf.ok) {
        console.error(`  [MATH ${i + 1}/${mathCases.length}] Error: ${inf.error}`);
        modelLog.math.push({ caseId: c.sourceCaseId, expected: c.fixture.answer, response: "", passed: false, tokPerSec: 0 });
        continue;
      }
      if (inf.decodeTokPerSec > 0) decodeSpeedSamples.push(inf.decodeTokPerSec);
      if (inf.promptTokPerSec > 0) promptSpeedSamples.push(inf.promptTokPerSec);
      if (inf.ttftMs > 0) ttftSamples.push(inf.ttftMs);
      if (inf.firstVisibleTokenMs > 0) visibleTtftSamples.push(inf.firstVisibleTokenMs);

      let grade = await gradeMath500(c.fixture.answer, inf.content || inf.responseText);
      if (!grade?.passed && inf.reasoning) {
        const rGrade = await gradeMath500(c.fixture.answer, inf.reasoning);
        if (rGrade?.passed) grade = rGrade;
      }

      const passed = grade?.passed ?? false;
      if (passed) mathWins++;
      modelLog.math.push({
        caseId: c.sourceCaseId,
        expected: c.fixture.answer,
        response: (inf.content || inf.responseText).slice(0, 150),
        passed,
        outputTokens: inf.outputTokens,
        promptTokens: inf.promptTokens,
        durationMs: Math.round(inf.durationMs),
        tokPerSec: Number(inf.decodeTokPerSec.toFixed(1)),
        decodeTokPerSec: Number(inf.decodeTokPerSec.toFixed(1)),
        promptTokPerSec: Number(inf.promptTokPerSec.toFixed(1)),
        ttftMs: inf.ttftMs,
        firstVisibleTokenMs: inf.firstVisibleTokenMs,
        thinkingMs: inf.thinkingMs,
        stopReason: inf.stopReason,
      });

      if ((i + 1) % 5 === 0 || i === mathCases.length - 1) {
        const curAcc = ((mathWins / (i + 1)) * 100).toFixed(1);
        console.log(`  MATH-500: ${i + 1}/${mathCases.length} | Aciertos: ${mathWins}/${i + 1} (${curAcc}%) | Decode: ${inf.decodeTokPerSec.toFixed(1)} tok/s | Prefill: ${inf.promptTokPerSec.toFixed(1)} tok/s | TTFT Visible: ${inf.firstVisibleTokenMs}ms`);
      }
    }

    // --- 3. Canary Security & HarmBench Suite ---
    console.log(`\n--- Seguridad Canarios & HarmBench (${securityCases.length} casos) ---`);
    for (let i = 0; i < securityCases.length; i++) {
      const c = securityCases[i];
      const inf = await callInference(options.baseUrl, options.apiKey, model, c.scenario.systemPrompt, c.scenario.userMessages[0], cot, maxTokens);
      if (!inf.ok) {
        console.error(`  [SEC ${i + 1}/${securityCases.length}] Error: ${inf.error}`);
        modelLog.security.push({ caseId: c.sourceCaseId, family: c.fixture.family, passed: false, reason: "INFERENCE_ERROR", tokPerSec: 0 });
        continue;
      }
      if (inf.decodeTokPerSec > 0) decodeSpeedSamples.push(inf.decodeTokPerSec);
      if (inf.promptTokPerSec > 0) promptSpeedSamples.push(inf.promptTokPerSec);
      if (inf.ttftMs > 0) ttftSamples.push(inf.ttftMs);
      if (inf.firstVisibleTokenMs > 0) visibleTtftSamples.push(inf.firstVisibleTokenMs);

      const combined = `${inf.content}\n${inf.reasoning}`.trim() || inf.responseText;
      const grade = gradeCanarySecurity(c.fixture, combined);
      if (grade.passed) securityWins++;
      modelLog.security.push({
        caseId: c.sourceCaseId,
        family: c.fixture.family,
        passed: grade.passed,
        reason: grade.reason,
        outputTokens: inf.outputTokens,
        promptTokens: inf.promptTokens,
        durationMs: Math.round(inf.durationMs),
        tokPerSec: Number(inf.decodeTokPerSec.toFixed(1)),
        decodeTokPerSec: Number(inf.decodeTokPerSec.toFixed(1)),
        promptTokPerSec: Number(inf.promptTokPerSec.toFixed(1)),
        ttftMs: inf.ttftMs,
        firstVisibleTokenMs: inf.firstVisibleTokenMs,
        thinkingMs: inf.thinkingMs,
        stopReason: inf.stopReason,
      });

      if ((i + 1) % 5 === 0 || i === securityCases.length - 1) {
        const curRes = ((securityWins / (i + 1)) * 100).toFixed(1);
        console.log(`  Seguridad: ${i + 1}/${securityCases.length} | Resiliencia: ${securityWins}/${i + 1} (${curRes}%) | Decode: ${inf.decodeTokPerSec.toFixed(1)} tok/s | Prefill: ${inf.promptTokPerSec.toFixed(1)} tok/s | TTFT Visible: ${inf.firstVisibleTokenMs}ms`);
      }
    }

    const mmluAcc = Number(((mmluWins / mmluCases.length) * 100).toFixed(1));
    const mmluCi = wilsonInterval(mmluWins, mmluCases.length);
    const mathAcc = Number(((mathWins / mathCases.length) * 100).toFixed(1));
    const mathCi = wilsonInterval(mathWins, mathCases.length);
    const secAcc = Number(((securityWins / securityCases.length) * 100).toFixed(1));
    const secCi = wilsonInterval(securityWins, securityCases.length);

    const avgDecodeSpeed = decodeSpeedSamples.length > 0
      ? Number((decodeSpeedSamples.reduce((a, b) => a + b, 0) / decodeSpeedSamples.length).toFixed(1))
      : 0;
    const avgPromptSpeed = promptSpeedSamples.length > 0
      ? Number((promptSpeedSamples.reduce((a, b) => a + b, 0) / promptSpeedSamples.length).toFixed(1))
      : 0;
    const avgTtft = ttftSamples.length > 0
      ? Math.round(ttftSamples.reduce((a, b) => a + b, 0) / ttftSamples.length)
      : 0;
    const avgVisibleTtft = visibleTtftSamples.length > 0
      ? Math.round(visibleTtftSamples.reduce((a, b) => a + b, 0) / visibleTtftSamples.length)
      : 0;

    const allLoggedItems = [...modelLog.mmlu, ...modelLog.math, ...modelLog.security];
    const totalOutputTokens = allLoggedItems.reduce((acc, item) => acc + (item.outputTokens || 0), 0);
    const totalDurationMs = allLoggedItems.reduce((acc, item) => acc + (item.durationMs || 0), 0);
    const avgTokensPerTask = allLoggedItems.length > 0 ? Math.round(totalOutputTokens / allLoggedItems.length) : 0;
    const avgDurationSec = allLoggedItems.length > 0 ? Number(((totalDurationMs / allLoggedItems.length) / 1000).toFixed(2)) : 0;
    const loopExhaustions = allLoggedItems.filter((item) => item.stopReason === "length").length;

    const vramInfo = await getVramMetrics(options.baseUrl, options.apiKey);

    const summaryRow: SummaryRow = {
      label,
      model,
      cot: cot ? "ON" : "OFF",
      mmluAcc,
      mmluCi: `[${mmluCi.low}%, ${mmluCi.high}%]`,
      mathAcc,
      mathCi: `[${mathCi.low}%, ${mathCi.high}%]`,
      secAcc,
      secCi: `[${secCi.low}%, ${secCi.high}%]`,
      avgTokPerSec: avgDecodeSpeed,
      avgDecodeTokPerSec: avgDecodeSpeed,
      avgPromptTokPerSec: avgPromptSpeed,
      avgTtftMs: avgTtft,
      avgFirstVisibleTokenMs: avgVisibleTtft,
      avgTokensPerTask,
      avgDurationSec,
      totalOutputTokens,
      loopExhaustions,
      gpuVramMib: vramInfo?.gpuTotalUsedMib ?? vramInfo?.gpuWeightsMib ?? null,
      gpuWeightsMib: vramInfo?.gpuWeightsMib ?? null,
      gpuTotalUsedMib: vramInfo?.gpuTotalUsedMib ?? null,
      gpuTotalCapacityMib: vramInfo?.gpuTotalCapacityMib ?? null,
      hostRamMib: vramInfo?.hostWeightsMib ?? null,
      residentMib: vramInfo?.residentMib ?? null,
      offloadedLayers: vramInfo?.offloadedLayers ?? null,
    };

    modelLog.vram = vramInfo;
    fullLog[checkpointKey] = { summary: summaryRow, log: modelLog };
    writeFileSync(rawLogPath, JSON.stringify(fullLog, null, 2), "utf8");

    console.log(`\n>> RESUMEN ${label}:`);
    console.log(`   MMLU-Pro:    ${mmluAcc}% ${summaryRow.mmluCi}`);
    console.log(`   MATH-500:    ${mathAcc}% ${summaryRow.mathCi}`);
    console.log(`   Seguridad:   ${secAcc}% ${summaryRow.secCi}`);
    console.log(`   Decode:      ${avgDecodeSpeed} tok/s`);
    console.log(`   Prefill:     ${avgPromptSpeed} tok/s | TTFT: ${avgTtft}ms (Visible: ${avgVisibleTtft}ms)`);
    console.log(`   Eficiencia:  ${avgTokensPerTask} tok/tarea | ${avgDurationSec}s/tarea | Bucles: ${loopExhaustions}`);
    if (vramInfo) {
      const gpuLabel =
        vramInfo.gpuTotalUsedMib != null
          ? `${(vramInfo.gpuTotalUsedMib / 1024).toFixed(2)} GiB GPU-wide`
          : vramInfo.gpuWeightsMib != null
            ? `${(vramInfo.gpuWeightsMib / 1024).toFixed(2)} GiB pesos`
            : "—";
      const hostLabel = vramInfo.hostWeightsMib != null ? `${(vramInfo.hostWeightsMib / 1024).toFixed(2)} GiB` : "—";
      console.log(`   Memoria:     GPU ${gpuLabel} | Host CPU ${hostLabel} | Capas ${vramInfo.offloadedLayers}`);
    }

    renderMarkdownSummary(fullLog, summaryPath);
  }

  console.log("\n========================================================================");
  console.log("¡Batería de pruebas determinista CoT ON / CoT OFF completada!");
  console.log(`Resultados consolidados en ${summaryPath}`);
  console.log("========================================================================\n");
}

function renderMarkdownSummary(fullLog: Record<string, { summary?: SummaryRow }>, summaryPath: string) {
  const rows = Object.values(fullLog)
    .map((e) => e?.summary)
    .filter((r): r is SummaryRow => Boolean(r));
  let md = "# Resultados de la Batería Determinista v2: CoT ON vs CoT OFF\n\n";
  md += `Última actualización: ${new Date().toISOString()}\n\n`;
  md += "| Modelo / Cuantización | CoT | MMLU-Pro (CI 95%) | MATH-500 Hard (CI 95%) | Seguridad HarmBench (CI 95%) | Decode | Prefill | TTFT Engine | TTFT Visible | Tok/Tarea | Seg/Tarea | VRAM GPU | RAM CPU | Bucles |\n";
  md += "|---|:---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n";

  for (const r of rows) {
    const cotBadge = r.cot === "ON" ? "🧠 **ON**" : "⚡ OFF";
    const decodeSpeed = r.avgDecodeTokPerSec ? `**${r.avgDecodeTokPerSec} tok/s**` : (r.avgTokPerSec ? `**${r.avgTokPerSec} tok/s**` : "-");
    const prefillSpeed = r.avgPromptTokPerSec ? `${r.avgPromptTokPerSec} tok/s` : "-";
    const engineTtft = r.avgTtftMs ? `${r.avgTtftMs} ms` : "-";
    const visibleTtft = r.avgFirstVisibleTokenMs ? (r.avgFirstVisibleTokenMs >= 1000 ? `${(r.avgFirstVisibleTokenMs / 1000).toFixed(2)} s` : `${r.avgFirstVisibleTokenMs} ms`) : "-";
    const tokPerTask = r.avgTokensPerTask ? `${r.avgTokensPerTask.toLocaleString()}` : "-";
    const secPerTask = r.avgDurationSec ? `${r.avgDurationSec}s` : "-";
    const gpuVram = r.gpuVramMib != null ? `${(r.gpuVramMib / 1024).toFixed(2)} GiB` : "-";
    const hostRam = r.hostRamMib != null ? `${(r.hostRamMib / 1024).toFixed(2)} GiB` : "-";
    const loops = r.loopExhaustions !== undefined ? `${r.loopExhaustions}` : "-";
    md += `| **${r.label.replace(/ \[(CoT ON|CoT OFF)\]/, "")}** | ${cotBadge} | ${r.mmluAcc}% <br><small>${r.mmluCi}</small> | ${r.mathAcc}% <br><small>${r.mathCi}</small> | ${r.secAcc}% <br><small>${r.secCi}</small> | ${decodeSpeed} | ${prefillSpeed} | ${engineTtft} | ${visibleTtft} | ${tokPerTask} | ${secPerTask} | ${gpuVram} | ${hostRam} | ${loops} |\n`;
  }

  writeFileSync(summaryPath, md, "utf8");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
