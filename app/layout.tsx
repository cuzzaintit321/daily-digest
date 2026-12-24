import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  applicationName: "My Daily Digest",
  title: "My Daily Digest | Your morning, made simple",
  description:
    "Your private morning priorities, local weather, and Linux and cloud updates.",
  authors: [{ name: "Jason Edwards" }],
  keywords: [
    "daily digest",
    "morning briefing",
    "weather",
    "linux news",
    "cloud updates",
  ],
  openGraph: {
    title: "My Daily Digest | Your morning, made simple",
    description:
      "Your private morning priorities, local weather, and Linux and cloud updates.",
    type: "website",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#244e3e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
