"use client";

import { Navigation } from "@/components/public/Navigation";
import { DeterministicView } from "@/components/public/DeterministicView";
import { useDeterministicSnapshot } from "@/lib/use-deterministic-snapshot";
import { PROJECT_BRAND } from "@/lib/brand";

export default function DeterministicPage() {
  const { data, error } = useDeterministicSnapshot();

  if (error) {
    return (
      <div className="shell">
        <Navigation />
        <div className="empty-state fatal">
          <p>⚠️ Could not load the Deterministic v2 dataset.</p>
          <p className="muted-text">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="shell">
        <Navigation />
        <div className="loading-state">
          <div className="spinner" aria-hidden="true" />
          <p>Loading {PROJECT_BRAND.displayName} Deterministic v2 matrix...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <Navigation />
      <DeterministicView snapshot={data} />
      <footer className="site-footer">
        <a
          className="footer-link"
          href={PROJECT_BRAND.repositoryUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          github.com/tuxevil/tuxevil-benchmark ↗
        </a>
      </footer>
    </div>
  );
}
