import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Neha Admin | Dashboard",
  description: "Neha Admin — your marketplace, at a glance.",
  icons: { icon: "/neha-logo.png" },
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
