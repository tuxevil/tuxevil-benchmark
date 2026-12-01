import deterministicData from "@/lib/benchmark-data/deterministic-v2-public.json";
import { publicHardwareRig } from "@/lib/public-hardware";
import { loadPersistedState } from "@/lib/database";
import { listPublishedDeterministicV2Payload } from "@/lib/deterministic-v2-store";
import {
  mergeLiveDeterministicSnapshot,
  type PublicDeterministicSnapshot,
} from "@/lib/public-deterministic";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const base = deterministicData as unknown as PublicDeterministicSnapshot;
    let merged = base;
    let liveDbRunsCount = 0;

    try {
      const published = await listPublishedDeterministicV2Payload();
      if (published.entries.length > 0 || published.memory.length > 0) {
        merged = mergeLiveDeterministicSnapshot(base, published.entries, published.memory);
        liveDbRunsCount += published.completedCount;
      }
    } catch {
      // Fall back cleanly to the versioned snapshot when DB is unreachable
    }

    try {
      const state = await loadPersistedState();
      if (state?.runs?.length) {
        liveDbRunsCount += state.runs.filter((entry) => {
          const suite = entry.run?.scenarioId ?? "";
          return /mmlu-pro|math500|harmbench|canary/i.test(suite);
        }).length;
      }
    } catch {
      // Ignore legacy state error
    }

    const payload: PublicDeterministicSnapshot = {
      ...merged,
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
