"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useState, useEffect } from "react";

const NAV_ITEMS = [
  { label: "Dashboard", href: "/" },
  { label: "Brokers", href: "/brokers" },
  { label: "Replay", href: "/replay" },
  { label: "Portfolio", href: "#" },
  { label: "Trades", href: "#" },
  { label: "Settings", href: "/settings/risk" },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [userInitials, setUserInitials] = useState("?");

  useEffect(() => {
    fetch("/api/auth/session")
      .then((res) => res.json())
      .then((data) => {
        if (data.user?.email) {
          const email = data.user.email as string;
          setUserInitials(email.slice(0, 2).toUpperCase());
        }
      })
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-dvh bg-gray-950">
      {/* Top bar */}
      <header className="border-b border-amber-500/10 bg-gray-950/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-3 px-6 py-4 md:flex-row md:items-center">
          <Link href="/" className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-lg bg-amber-500 text-xs font-bold text-gray-950">
              21
            </span>
            <span className="text-lg font-semibold tracking-tight">
              2108<span className="text-amber-400">Trade</span>
            </span>
          </Link>
          <nav aria-label="Workspace" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-400">
            {NAV_ITEMS.map((item) => {
              const isActive = pathname === item.href;
              const isDisabled = item.href === "#";

              if (isDisabled) {
                return (
                  <span
                    key={item.label}
                    className="hidden text-gray-500 md:inline"
                  >
                    {item.label}
                  </span>
                );
              }

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`transition-colors hover:text-white ${
                    isActive ? "text-white font-medium" : ""
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}

            <span className="ml-2 flex size-8 items-center justify-center rounded-full bg-amber-500/10 text-xs font-medium text-amber-400 ring-1 ring-inset ring-amber-500/20 cursor-pointer">
              {userInitials}
            </span>
          </nav>
        </div>
      </header>

      {/* Main content */}
      <main className="mx-auto max-w-7xl px-6 py-8">{children}</main>
    </div>
  );
}
