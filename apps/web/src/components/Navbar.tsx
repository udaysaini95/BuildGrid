"use client";

import { ArrowUpRight, LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BuildGridLogo } from "@/components/BuildGridLogo";
import { useAuth } from "@/context/AuthContext";

function getInitials(displayName: string) {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return "U";
  const second = parts[1];
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

interface NavItem {
  href: string;
  label: string;
  active: boolean;
  accent: boolean;
}

function getNavLinkClass(item: NavItem) {
  const base = "text-[13px] font-medium transition-colors whitespace-nowrap";

  if (item.active) {
    return `${base} ${item.accent ? "text-emerald-400" : "text-zinc-50"}`;
  }

  return `${base} ${
    item.accent ? "text-emerald-400/80 hover:text-emerald-300" : "text-zinc-400 hover:text-zinc-100"
  }`;
}

export function Navbar() {
  const pathname = usePathname();
  const { user, isLoading, logout } = useAuth();

  if (pathname?.startsWith("/ide-preview") || pathname?.startsWith("/sessions/")) {
    return null;
  }

  const navItems: NavItem[] = [
    {
      href: "/assessments",
      label: "Assessments",
      active: Boolean(pathname?.startsWith("/assessments")),
      accent: false,
    },
    {
      href: "/ide-preview",
      label: "UI Demo",
      active: Boolean(pathname?.startsWith("/ide-preview")),
      accent: false,
    },
    ...(user?.role === "ADMIN"
      ? [
          {
            href: "/admin",
            label: "Admin",
            active: Boolean(pathname?.startsWith("/admin")),
            accent: true,
          },
        ]
      : []),
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#09090b]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        {/* Left: Brand Logo + Clean Text Links */}
        <div className="flex items-center gap-8">
          <Link href="/" className="group inline-flex items-center focus:outline-none">
            <BuildGridLogo size="md" />
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-6 sm:flex">
            {navItems.map((item) => (
              <Link key={item.href} href={item.href} className={getNavLinkClass(item)}>
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Right: Auth / Profile Controls */}
        <div className="flex items-center gap-2.5 text-xs">
          {isLoading ? (
            <div className="h-7 w-24 animate-pulse rounded-md bg-[#16181d]" />
          ) : user ? (
            <>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-md border border-[#232730] bg-[#101216] py-1 pl-1.5 pr-2.5 transition hover:border-zinc-700"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-emerald-500/15 font-mono text-[10px] font-semibold text-emerald-300">
                  {getInitials(user.profile.displayName)}
                </span>
                <span className="max-w-[120px] truncate font-medium text-zinc-100">
                  {user.profile.displayName}
                </span>
                <span className="hidden font-mono text-[11px] text-zinc-500 md:inline">
                  @{user.profile.handle}
                </span>
              </Link>

              <button
                type="button"
                onClick={() => void logout()}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[#232730] bg-[#101216] text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="px-2 py-1.5 font-medium text-zinc-400 transition hover:text-zinc-100"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-3 py-1.5 font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                <span>Get Started</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Compact Mobile Text Links */}
      <nav
        aria-label="Mobile navigation"
        className="flex items-center gap-5 overflow-x-auto border-t border-white/[0.05] px-4 py-2 sm:hidden"
      >
        {navItems.map((item) => (
          <Link key={`m-${item.href}`} href={item.href} className={getNavLinkClass(item)}>
            {item.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
