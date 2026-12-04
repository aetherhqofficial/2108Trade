import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "2108Trade — Private Forex Desk",
  description: "A private EUR/JPY and USD/JPY workspace for Interactive Brokers.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="min-h-dvh bg-gray-950 text-gray-100 antialiased selection:bg-amber-500/30">
        {children}
      </body>
    </html>
  );
}
