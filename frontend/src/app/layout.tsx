import "@fontsource/anton";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";

import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { AppProviders } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Zepthify — See beyond the surface.",
  description:
    "Local-first AI depth estimation studio powered by Depth Anything 3. Convert images and videos into 16-bit grayscale and colorized depth maps on your own GPU.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} dark h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-z-bg text-z-text-primary">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
