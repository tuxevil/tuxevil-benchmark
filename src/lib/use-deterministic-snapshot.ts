"use client";

import { useEffect, useState } from "react";
import type { PublicDeterministicSnapshot } from "./public-deterministic";

export function useDeterministicSnapshot() {
  const [data, setData] = useState<PublicDeterministicSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/public/deterministic", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const snapshot = (await response.json()) as PublicDeterministicSnapshot;
        if (!cancelled) {
          setData(snapshot);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load Deterministic v2 dataset.");
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return { data, error };
}
