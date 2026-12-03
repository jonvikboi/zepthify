import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { AppProviders } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Zepthify — AI Depth Estimation Studio",
  description:
    "Local-first grayscale and colorized depth map studio powered by Depth Anything 3 and CUDA.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} dark h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#0B0D11] text-slate-100 selection:bg-sky-500/30">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
