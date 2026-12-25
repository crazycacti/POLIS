import type { Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { SiteJsonLd } from "@/components/site-json-ld";
import { PageFooter } from "@/components/page-footer";
import { SiteNav } from "@/components/site-nav";
import { rootMetadata } from "@/lib/site-seo";

import "./globals.css";

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

const siteIcons = {
  icon: [
    { url: "/favicon.png" },
    { url: "/favicon-light.png", media: "(prefers-color-scheme: light)" },
  ],
  apple: [{ url: "/apple-icon.png", type: "image/png" }],
} as const;

export const metadata = {
  ...rootMetadata,
  icons: siteIcons,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <head>
        <SiteJsonLd />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} min-h-dvh font-sans`}>
        <SiteNav />
        {children}
        <PageFooter />
      </body>
    </html>
  );
}
