import { ResultsChat } from "@/components/results-chat";
import { KeyboardShortcuts } from "@/components/layout/keyboard-shortcuts";
import { ThemeProvider } from "@/components/theme-provider";
import type { Metadata } from "next";
import { PROJECT_BRAND } from "@/lib/brand";
import { buildThemeInitScript } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(PROJECT_BRAND.publicUrl),
  title: `${PROJECT_BRAND.displayName} — Public Leaderboard`,
  description:
    "Public leaderboard from tuxevil Benchmark: local small language models benchmarked under adversarial, SecOps and general scenarios.",
};

const themeInitScript = buildThemeInitScript("dark");

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-MR56K3FR" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer = window.dataLayer || [];\nfunction gtag(){dataLayer.push(arguments);}\ngtag('js', new Date());`,
          }}
        />
      </head>
      <body suppressHydrationWarning>
        <ThemeProvider>
          {children}
          <KeyboardShortcuts scope="public" />
          <ResultsChat />
        </ThemeProvider>
      </body>
    </html>
  );
}
