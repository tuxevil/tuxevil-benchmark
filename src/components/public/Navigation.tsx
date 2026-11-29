"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PROJECT_BRAND } from "@/lib/brand";
import { useTheme } from "@/components/theme-provider";

const TABS = [
  { href: "/", code: "01", label: "Leaderboard" },
  { href: "/scenarios", code: "02", label: "Public Scenarios" },
  { href: "/deterministic", code: "03", label: "Deterministic v2" },
] as const;

export function Navigation() {
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" || pathname === "/index.html" : pathname.startsWith(href);

  return (
    <nav className="nav-tabs" aria-label="Main navigation">
      <div className="nav-tabs-primary">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className={`nav-tab${isActive(tab.href) ? " active" : ""}`}
          >
            <span className="nav-tab-code" aria-hidden="true">{tab.code}</span>
            <span>{tab.label}</span>
          </Link>
        ))}
      </div>
      <div className="nav-tabs-secondary">
        <div
          className="theme-switcher-pill"
          role="group"
          aria-label="Color theme"
          suppressHydrationWarning
        >
          <button
            type="button"
            className={`theme-btn${theme === "light" ? " active" : ""}`}
            onClick={() => setTheme("light")}
            title="Light Mode"
            aria-label="Light Mode"
            aria-pressed={theme === "light"}
          >
            ☀️
          </button>
          <button
            type="button"
            className={`theme-btn${theme === "dark" ? " active" : ""}`}
            onClick={() => setTheme("dark")}
            title="Dark Mode"
            aria-label="Dark Mode"
            aria-pressed={theme === "dark"}
          >
            🌙
          </button>
          <button
            type="button"
            className={`theme-btn${theme === "system" ? " active" : ""}`}
            onClick={() => setTheme("system")}
            title="System Theme"
            aria-label="System Theme"
            aria-pressed={theme === "system"}
          >
            💻
          </button>
        </div>
        <button
          type="button"
          className="nav-tab nav-kbd-trigger"
          onClick={() => window.dispatchEvent(new Event("txb:toggle-shortcuts"))}
          title="Keyboard shortcuts (?)"
        >
          <span className="mono">[?]</span>
        </button>
        <a href={PROJECT_BRAND.repositoryUrl} className="nav-tab" target="_blank" rel="noopener noreferrer">
          GitHub Repo ↗
        </a>
        <a href="/admin" className="nav-tab nav-tab-admin">
          Admin ↗
        </a>
      </div>
    </nav>
  );
}
