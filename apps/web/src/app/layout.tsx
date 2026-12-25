import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { WorkspaceShell } from "../features/shell/shop-workspace";
import { WorkspaceProvider } from "../features/shell/workspace-provider";
import { enMessages } from "../messages/en";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap"
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-mono",
  display: "swap"
});

export const metadata: Metadata = {
  title: "MunimJi · Shop counter",
  description:
    "Voice billing, customer accounts, stock and cash tracking for Indian shops."
};

export const viewport: Viewport = {
  themeColor: "#047857"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body
        className="min-h-screen bg-[#F7F6F2] font-sans text-stone-900 antialiased selection:bg-emerald-100 selection:text-emerald-950"
      >
        <NextIntlClientProvider locale="en" messages={enMessages}>
          <WorkspaceProvider>
            <WorkspaceShell>{children}</WorkspaceShell>
          </WorkspaceProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
