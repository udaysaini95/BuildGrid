"use client";

import { Code2, LayoutGrid, LogOut, ShieldCheck, Terminal, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/AuthContext";

export function Navbar() {
  const pathname = usePathname();
  const { user, isLoading, logout } = useAuth();

  // Full-viewport IDE hides the top site navbar so the workspace owns 100% height
  if (pathname?.startsWith("/ide-preview") || pathname?.startsWith("/sessions/")) {
    return null;
  }

  return (
    <header className="sticky top-0 z-40 border-b border-[#18221D] bg-[#07090B]/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-8">
          <Link href="/" className="group flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 transition group-hover:border-emerald-400/60 group-hover:bg-emerald-500/20">
              <Code2 className="h-4 w-4" />
            </span>
            <span className="text-base font-semibold tracking-tight text-zinc-100">
              Build<span className="text-emerald-400">Grid</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            <Link
              href="/assessments"
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
                pathname?.startsWith("/assessments")
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "text-zinc-400 hover:bg-[#12181D] hover:text-zinc-100"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Assessments
            </Link>
            <Link
              href="/ide-preview"
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
                pathname?.startsWith("/ide-preview")
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "text-zinc-400 hover:bg-[#12181D] hover:text-zinc-100"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              IDE Shell
            </Link>
            {user?.role === "ADMIN" ? (
              <Link
                href="/admin"
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
                  pathname?.startsWith("/admin")
                    ? "bg-emerald-500/10 text-emerald-400"
                    : "text-zinc-400 hover:bg-[#12181D] hover:text-zinc-100"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Admin
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {isLoading ? (
            <div className="h-8 w-28 animate-pulse rounded-md bg-[#12181D]" />
          ) : user ? (
            <>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-lg border border-[#18221D] bg-[#0D1114] px-3 py-1.5 text-sm text-zinc-200 transition hover:border-emerald-500/40 hover:text-emerald-300"
              >
                <User className="h-3.5 w-3.5 text-emerald-400" />
                <span className="max-w-[140px] truncate">{user.profile.displayName}</span>
                <span className="font-mono text-xs text-emerald-500/80">
                  @{user.profile.handle}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => void logout()}
                title="Sign out"
                className="flex items-center gap-1.5 rounded-lg border border-[#18221D] bg-[#0D1114] px-2.5 py-1.5 text-sm text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-400"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-300 transition hover:text-emerald-400"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400"
              >
                Get Started
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
