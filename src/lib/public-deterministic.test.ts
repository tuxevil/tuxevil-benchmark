import { describe, expect, it } from "vitest";
import snapshotJson from "@/lib/benchmark-data/deterministic-v2-public.json";
import {
  computeParetoFrontier,
  deterministicEntriesToCsv,
  deterministicIntelligenceScore,
  familyAccentColor,
  inferDeterministicModelMeta,
  latencyResponsivenessScore,
  matchDeterministicEntriesForModel,
  mergeLiveDeterministicSnapshot,
  normalizeQuantizationToken,
  type PublicDeterministicEntry,
  type PublicDeterministicMemoryRow,
  type PublicDeterministicSnapshot,
} from "@/lib/public-deterministic";
import { selectDeterministicCases } from "@/lib/deterministic-v2-runner";

const snapshot = snapshotJson as unknown as PublicDeterministicSnapshot;

describe("Public Deterministic v2 snapshot & helpers", () => {
  it("contains all 24 Gemma 4 configurations and 12 standardized memory profiles", () => {
    expect(snapshot.entries).toHaveLength(24);
    expect(snapshot.memory_profiles).toHaveLength(12);
    expect(snapshot.summary.total_evaluations).toBe(24 * 159);
    expect(snapshot.concurrency_profiles).toHaveLength(4);
    expect(snapshot.long_context_check.exact_recall_passed).toBe(true);
    expect(snapshot.long_context_check.prompt_tokens).toBeGreaterThan(32768);
  });

  it("uses standardized 4s/131K VRAM alongside production 8s presets", () => {
    const e2bUdQ4 = snapshot.memory_profiles.find((m) => m.model_key === "unsloth/gemma-4-E2B-it-GGUF:UD-Q4_K_XL");
    const e4bQat = snapshot.memory_profiles.find((m) => m.model_key === "unsloth/gemma-4-E4B-it-qat-GGUF:UD-Q4_K_XL");
    expect(e2bUdQ4?.vram_default_4s_131k_gib).toBe(3.85);
    expect(e2bUdQ4?.vram_preset_gib).toBe(4.99);
    expect(e4bQat?.vram_default_4s_131k_gib).toBe(6.16);
    expect(e4bQat?.vram_preset_gib).toBe(6.27);
  });

  it("contains no internal IPs, bearer tokens, or encrypted secrets", () => {
    const raw = JSON.stringify(snapshot);
    expect(raw).not.toMatch(/10\.128\.128\.|127\.0\.0\.1|Bearer |APP_ENCRYPTION_KEY|RESOURCE_HA_TOKEN|v1:ae1ac/);
  });

  it("normalizes quantization aliases and matches v1 leaderboard rows cleanly", () => {
    expect(normalizeQuantizationToken("Q4_K - Medium · CoT: default")).toBe("Q4_K_M");
    expect(normalizeQuantizationToken("UD-Q4_K_XL · CoT: off")).toBe("UD-Q4_K_XL");

    const q4mMatch = matchDeterministicEntriesForModel(
      "unsloth/gemma-4-E2B-it-GGUF",
      "Q4_K - Medium · CoT: default",
      snapshot.entries,
    );
    expect(q4mMatch?.exactQuantMatch).toBe(true);
    expect(q4mMatch?.entries.map((e) => `${e.label}:${e.cot}`)).toEqual(["E2B Q4_K_M:ON", "E2B Q4_K_M:OFF"]);

    const qatMatch = matchDeterministicEntriesForModel(
      "unsloth/gemma-4-E4B-it-qat-GGUF",
      "Q4_0 · CoT: default",
      snapshot.entries,
    );
    expect(qatMatch?.exactQuantMatch).toBe(false);
    expect(qatMatch?.entries.every((e) => e.label === "E4B UD-Q4_K_XL QAT")).toBe(true);

    const otherModel = matchDeterministicEntriesForModel("qwen2.5:7b", "Q4_K_M", snapshot.entries);
    expect(otherModel).toBeNull();
  });

  it("exports all 24 entries cleanly to CSV", () => {
    const csv = deterministicEntriesToCsv(snapshot.entries);
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(25);
    expect(lines[0]).toContain("mmlu_acc");
    expect(lines[0]).toContain("vram_gpu_default_gib");
  });

  it("computes intelligence composites, Pareto frontiers (max speed / min VRAM), and log responsiveness", () => {
    const sample = snapshot.entries.find((e) => e.id === "e4b-ud-q4_k_xl-cot-on")!;
    expect(deterministicIntelligenceScore(sample, "academic")).toBe(77.7);
    expect(deterministicIntelligenceScore(sample, "overall")).toBe(70.9);
    expect(deterministicIntelligenceScore(sample, "math_acc")).toBe(79.6);

    const speedFrontier = computeParetoFrontier(
      [
        { x: 100, y: 80, item: "a" },
        { x: 120, y: 70, item: "b" },
        { x: 110, y: 60, item: "dominated" },
        { x: 170, y: 68, item: "c" },
      ],
      "max",
    );
    expect(speedFrontier.map((p) => p.item)).toEqual(["a", "b", "c"]);

    const vramFrontier = computeParetoFrontier(
      [
        { x: 3.8, y: 68, item: "small" },
        { x: 4.9, y: 65, item: "dominated" },
        { x: 6.16, y: 75, item: "qat" },
        { x: 6.85, y: 78, item: "top" },
      ],
      "min",
    );
    expect(vramFrontier.map((p) => p.item)).toEqual(["small", "qat", "top"]);

    expect(latencyResponsivenessScore(65)).toBeGreaterThan(85);
    expect(latencyResponsivenessScore(9000)).toBeLessThan(30);
    expect(latencyResponsivenessScore(65)).toBeGreaterThan(latencyResponsivenessScore(9000));
    expect(latencyResponsivenessScore(null)).toBe(0);
  });

  it("infers multi-family metadata, colors, and merges live DB runs without overwriting baseline models", () => {
    const qwen = inferDeterministicModelMeta("unsloth/Qwen3.6-35B-A3B-MTP-GGUF:UD-IQ4_XS");
    expect(qwen.family).toBe("Qwen 3.6");
    expect(qwen.baseModel).toBe("unsloth/Qwen3.6-35B-A3B-MTP-GGUF");
    expect(qwen.quantization).toBe("UD-IQ4_XS");

    const custom = inferDeterministicModelMeta("llama3.2:3b", "Llama 3");
    expect(custom.family).toBe("Llama 3");

    expect(familyAccentColor("E4B")).toBe("#a78bfa");
    expect(familyAccentColor("E2B")).toBe("#22d3ee");
    expect(familyAccentColor("Qwen 3.6")).toMatch(/^#[0-9a-f]{6}$/i);

    const fullCases = selectDeterministicCases("full");
    expect(fullCases.total).toBe(159);
    const quickCases = selectDeterministicCases("quick");
    expect(quickCases.total).toBe(15);

    const newEntry: PublicDeterministicEntry = {
      ...snapshot.entries[0],
      id: "qwen3-6-35b-cot-on",
      family: "Qwen 3.6",
      label: "Qwen3.6-35B-A3B UD-IQ4_XS",
      base_model: "unsloth/Qwen3.6-35B-A3B-MTP-GGUF",
      quantization: "UD-IQ4_XS",
      model_key: "unsloth/Qwen3.6-35B-A3B-MTP-GGUF:UD-IQ4_XS",
      cot: "ON",
    };
    const newMem: PublicDeterministicMemoryRow = {
      ...snapshot.memory_profiles[0],
      family: "Qwen 3.6",
      label: "Qwen3.6-35B-A3B UD-IQ4_XS",
      base_model: "unsloth/Qwen3.6-35B-A3B-MTP-GGUF",
      quantization: "UD-IQ4_XS",
      model_key: "unsloth/Qwen3.6-35B-A3B-MTP-GGUF:UD-IQ4_XS",
    };
    const merged = mergeLiveDeterministicSnapshot(snapshot, [newEntry], [newMem]);
    expect(merged.entries).toHaveLength(25);
    expect(merged.memory_profiles).toHaveLength(13);
    expect(merged.summary.total_configurations).toBe(25);
    expect(merged.summary.total_models).toBe(13);
  });
});
