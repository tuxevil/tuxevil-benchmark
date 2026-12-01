import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createDeterministicV2Run: vi.fn(),
  listDeterministicV2Runs: vi.fn(),
  enqueueDeterministicV2Runs: vi.fn(),
  reconcileStaleDeterministicV2Runs: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock("@/lib/deterministic-v2-store", () => ({
  createDeterministicV2Run: mocks.createDeterministicV2Run,
  listDeterministicV2Runs: mocks.listDeterministicV2Runs,
}));

vi.mock("@/lib/deterministic-v2-runner", async () => {
  const actual = await vi.importActual<typeof import("@/lib/deterministic-v2-runner")>("@/lib/deterministic-v2-runner");
  return {
    ...actual,
    enqueueDeterministicV2Runs: mocks.enqueueDeterministicV2Runs,
    reconcileStaleDeterministicV2Runs: mocks.reconcileStaleDeterministicV2Runs,
  };
});

import { GET, POST } from "@/app/api/deterministic/runs/route";

describe("/api/deterministic/runs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue(null);
    mocks.createDeterministicV2Run.mockImplementation(async (rec) => rec);
    mocks.listDeterministicV2Runs.mockResolvedValue([]);
    mocks.reconcileStaleDeterministicV2Runs.mockResolvedValue(undefined);
  });

  it("blocks unauthenticated requests via requireAdmin", async () => {
    mocks.requireAdmin.mockResolvedValueOnce(new Response("Acceso privado", { status: 401 }));
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("queues CoT ON and OFF runs for each model and returns 202", async () => {
    const req = new Request("http://localhost:3103/api/deterministic/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        models: ["qwen3:4b"],
        provider: "ollama",
        providerUrl: "http://127.0.0.1:11434",
        cotMode: "both",
        suiteMode: "quick",
        publishToPublic: false,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { totalQueued: number; casesPerRun: number; runs: Array<{ cot: string; family: string }> };
    expect(body.totalQueued).toBe(2);
    expect(body.casesPerRun).toBe(15);
    expect(body.runs.map((r) => r.cot)).toEqual(["ON", "OFF"]);
    expect(body.runs[0].family).toBe("Qwen 3");
    expect(mocks.createDeterministicV2Run).toHaveBeenCalledTimes(2);
    expect(mocks.enqueueDeterministicV2Runs).toHaveBeenCalledTimes(1);
  });

  it("rejects empty model list with 400", async () => {
    const req = new Request("http://localhost:3103/api/deterministic/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        models: [],
        provider: "ollama",
        providerUrl: "http://127.0.0.1:11434",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(mocks.enqueueDeterministicV2Runs).not.toHaveBeenCalled();
  });
});
