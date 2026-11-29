import { describe, expect, it } from "vitest";
import { buildThemeInitScript, parseStoredTheme, resolveTheme } from "./theme";
import { PROJECT_BRAND } from "./brand";
import { LEGACY_THEME_STORAGE_KEY } from "./legacy-identifiers";

describe("Theme preference helpers", () => {
  it("parses valid themes and falls back safely on invalid/empty values", () => {
    expect(parseStoredTheme("light")).toBe("light");
    expect(parseStoredTheme("dark")).toBe("dark");
    expect(parseStoredTheme("system")).toBe("system");
    expect(parseStoredTheme(null)).toBe("dark");
    expect(parseStoredTheme(undefined, "system")).toBe("system");
    expect(parseStoredTheme("neon-pink", "dark")).toBe("dark");
  });

  it("resolves explicit and system themes accurately", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("builds a FOUC-prevention init script using current and legacy storage keys", () => {
    const script = buildThemeInitScript("dark");
    expect(script).toContain(PROJECT_BRAND.themeStorageKey);
    expect(script).toContain(LEGACY_THEME_STORAGE_KEY);
    expect(script).toContain("prefers-color-scheme: dark");
    expect(script).toContain("data-theme");
  });
});
