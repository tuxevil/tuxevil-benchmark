import { ResultsChat } from "@/components/results-chat";
import { KeyboardShortcuts } from "@/components/layout/keyboard-shortcuts";
import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";
import { PROJECT_BRAND } from "@/lib/brand";
import { buildThemeInitScript } from "@/lib/theme";
import "../globals.css";

export const metadata: Metadata = {
  title: `${PROJECT_BRAND.displayName} / Local model benchmarking`,
  description: "Benchmark and review local language models side by side with tuxevil Benchmark.",
};

const themeInitScript = buildThemeInitScript("dark");

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <meta name={PROJECT_BRAND.commitMetaName} content={process.env.NEXT_PUBLIC_COMMIT_SHA ?? "unknown"} />
      </head>
      <body suppressHydrationWarning>
        <ThemeProvider>{children}<KeyboardShortcuts scope="admin" /><ResultsChat isPrivate /></ThemeProvider>
      </body>
    </html>
  );
}
