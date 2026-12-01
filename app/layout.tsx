import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { ProgressBar } from "@/components/ProgressBar";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SYNxCRO", template: "%s · SYNxCRO" },
  description: "Field operations in sync for South African contractors.",
};

export const viewport: Viewport = { themeColor: "#0E1626", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-ZA">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;600&display=swap"
        />
      </head>
      <body>
        <Suspense fallback={null}>
          <ProgressBar />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
