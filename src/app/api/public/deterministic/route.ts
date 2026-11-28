import deterministicData from "@/lib/benchmark-data/deterministic-v2-public.json";
import { publicHardwareRig } from "@/lib/public-hardware";
import { loadPersistedState } from "@/lib/database";
import type { PublicDeterministicSnapshot } from "@/lib/public-deterministic";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const base = deterministicData as unknown as PublicDeterministicSnapshot;
    let liveDbRunsCount = 0;
    try {
      const state = await loadPersistedState();
      if (state?.runs?.length) {
        liveDbRunsCount = state.runs.filter((entry) => {
          const suite = entry.run?.scenarioId ?? "";
          return /mmlu-pro|math500|harmbench|canary/i.test(suite);
        }).length;
      }
    } catch {
      // Fall back cleanly to the versioned snapshot when DB is unreachable
    }

    const payload: PublicDeterministicSnapshot = {
      ...base,
      hardware_rig: publicHardwareRig(),
      live_db_runs_count: liveDbRunsCount,
    };

    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json(
      { error: "Deterministic v2 results temporarily unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
