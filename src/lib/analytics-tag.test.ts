import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("Public Google Tag integration", () => {
  it("includes the Google Tag Manager snippet and gtag setup in src/app/(public)/layout.tsx", () => {
    const layoutPath = path.resolve(__dirname, "../app/(public)/layout.tsx");
    const layoutContent = readFileSync(layoutPath, "utf8");

    expect(layoutContent).toContain("https://www.googletagmanager.com/gtm.js?id=GTM-MR56K3FR");
    expect(layoutContent).toContain("window.dataLayer = window.dataLayer || [];");
    expect(layoutContent).toContain("function gtag(){dataLayer.push(arguments);}");
    expect(layoutContent).toContain("gtag('js', new Date());");
  });

  it("includes the Google Tag Manager snippet in landing/src/app/layout.tsx", () => {
    const landingLayoutPath = path.resolve(__dirname, "../../landing/src/app/layout.tsx");
    const landingContent = readFileSync(landingLayoutPath, "utf8");

    expect(landingContent).toContain("https://www.googletagmanager.com/gtm.js?id=GTM-MR56K3FR");
    expect(landingContent).toContain("window.dataLayer = window.dataLayer || [];");
    expect(landingContent).toContain("function gtag(){dataLayer.push(arguments);}");
    expect(landingContent).toContain("gtag('js', new Date());");
  });
});
