import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { validateProviderEndpoint } from "@/lib/endpoints";
import { inferDeterministicModelMeta } from "@/lib/public-deterministic";
import {
  createDeterministicV2Run,
  listDeterministicV2Runs,
  type DeterministicV2RunRecord,
} from "@/lib/deterministic-v2-store";
import {
  enqueueDeterministicV2Runs,
  reconcileStaleDeterministicV2Runs,
  selectDeterministicCases,
} from "@/lib/deterministic-v2-runner";

const launchSchema = z.object({
  models: z.array(z.string().trim().min(1).max(240)).min(1).max(20),
  provider: z.enum(["ollama", "freetoken", "llamacpp", "strata"]).default("llamacpp"),
  providerUrl: z.string().trim().min(1).max(500),
  cotMode: z.enum(["both", "on", "off"]).default("both"),
  suiteMode: z.enum(["full", "quick"]).default("full"),
  maxTokensOn: z.number().int().min(256).max(65536).default(32768),
  maxTokensOff: z.number().int().min(256).max(32768).default(4096),
  family: z.string().trim().max(48).optional(),
  label: z.string().trim().max(120).optional(),
  publishToPublic: z.boolean().optional(),
});

async function handleGET() {
  await reconcileStaleDeterministicV2Runs();
  const runs = await listDeterministicV2Runs(60);
  return NextResponse.json({ runs }, { headers: { "Cache-Control": "no-store" } });
}

async function handlePOST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a valid JSON body." }, { status: 400 });
  }

  const parsed = launchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Configuración de Deterministic v2 inválida.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const endpointError = validateProviderEndpoint(data.providerUrl, data.provider);
  if (endpointError) {
    return NextResponse.json({ error: endpointError }, { status: 400 });
  }

  const cotModes: Array<"ON" | "OFF"> =
    data.cotMode === "both" ? ["ON", "OFF"] : data.cotMode === "on" ? ["ON"] : ["OFF"];
  const cases = selectDeterministicCases(data.suiteMode);
  const publishDefault = data.publishToPublic ?? data.suiteMode === "full";
  const createdRuns: DeterministicV2RunRecord[] = [];
  const now = new Date().toISOString();

  for (const modelName of data.models) {
    const meta = inferDeterministicModelMeta(
      modelName,
      data.family,
      data.models.length === 1 ? data.label : undefined,
    );
    for (const cot of cotModes) {
      const record: DeterministicV2RunRecord = {
        id: randomUUID(),
        modelName,
        label: meta.label,
        family: meta.family,
        quantization: meta.quantization,
        provider: data.provider,
        providerUrl: data.providerUrl,
        cot,
        suiteMode: data.suiteMode,
        maxTokens: cot === "ON" ? data.maxTokensOn : data.maxTokensOff,
        status: "PENDING",
        totalCases: cases.total,
        completedCases: 0,
        currentSuite: null,
        currentCaseId: null,
        publishToPublic: publishDefault,
        summary: {
          live: {
            mmluDone: 0,
            mmluTotal: cases.mmlu.length,
            mmluWins: 0,
            mathDone: 0,
            mathTotal: cases.math.length,
            mathWins: 0,
            secDone: 0,
            secTotal: cases.security.length,
            secWins: 0,
            avgDecodeTokPerSec: null,
            avgPrefillTokPerSec: null,
            avgTtftVisibleMs: null,
            vramUsedGib: null,
          },
        },
        errorMessage: null,
        createdAt: now,
        startedAt: null,
        updatedAt: now,
        finishedAt: null,
      };
      await createDeterministicV2Run(record);
      createdRuns.push(record);
    }
  }

  enqueueDeterministicV2Runs(createdRuns.map((r) => r.id));

  return NextResponse.json(
    {
      runs: createdRuns,
      totalQueued: createdRuns.length,
      casesPerRun: cases.total,
    },
    { status: 202 },
  );
}

export async function GET() {
  const denied = await requireAdmin("GET");
  if (denied) return denied;
  return handleGET();
}

export async function POST(request: Request) {
  const denied = await requireAdmin("POST");
  if (denied) return denied;
  return handlePOST(request);
}
