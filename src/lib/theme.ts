import { PROJECT_BRAND } from "./brand";
import { LEGACY_THEME_STORAGE_KEY } from "./legacy-identifiers";

export type Theme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export function parseStoredTheme(value: string | null | undefined, fallback: Theme = "dark"): Theme {
  if (value === "light" || value === "dark" || value === "system") {
    return value;
  }
  return fallback;
}

export function resolveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  if (theme === "system") {
    return prefersDark ? "dark" : "light";
  }
  return theme;
}

/**
 * Generates an inline script executed before hydration to apply the persisted
 * theme (light / dark / system) and prevent a flash of wrong theme (FOUC).
 */
export function buildThemeInitScript(defaultTheme: Theme = "dark"): string {
  return `(function(){try{var raw=localStorage.getItem('${PROJECT_BRAND.themeStorageKey}')||localStorage.getItem('${LEGACY_THEME_STORAGE_KEY}');var saved=(raw==='light'||raw==='dark'||raw==='system')?raw:'${defaultTheme}';var active=saved==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):saved;document.documentElement.setAttribute('data-theme',active);}catch(e){document.documentElement.setAttribute('data-theme','${defaultTheme === "light" ? "light" : "dark"}');}})();`;
}
