"use client";

import { LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/AuthContext";

export function Navbar() {
  const pathname = usePathname();
  const { user, isLoading, logout } = useAuth();

  if (pathname?.startsWith("/ide-preview") || pathname?.startsWith("/sessions/")) {
    return null;
  }

  return (
    <header className="sticky top-0 z-40 border-b border-[#202328] bg-[#09090b]/95 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight text-zinc-100">
            <span className="inline-block h-2 w-2 rounded-sm bg-emerald-500" />
            <span>BuildGrid</span>
          </Link>

          <nav className="hidden items-center gap-4 text-xs sm:flex">
            <Link
              href="/assessments"
              className={
                pathname?.startsWith("/assessments")
                  ? "font-medium text-zinc-100"
                  : "text-zinc-400 transition hover:text-zinc-100"
              }
            >
              Assessments
            </Link>
            <Link
              href="/ide-preview"
              className={
                pathname?.startsWith("/ide-preview")
                  ? "font-medium text-zinc-100"
                  : "text-zinc-400 transition hover:text-zinc-100"
              }
            >
              Sandbox
            </Link>
            {user?.role === "ADMIN" ? (
              <Link
                href="/admin"
                className={
                  pathname?.startsWith("/admin")
                    ? "font-medium text-emerald-400"
                    : "text-zinc-400 transition hover:text-zinc-100"
                }
              >
                Admin
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          {isLoading ? (
            <div className="h-6 w-20 animate-pulse rounded bg-[#16181d]" />
          ) : user ? (
            <>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-md border border-[#202328] bg-[#101114] px-2.5 py-1 text-zinc-200 transition hover:border-zinc-700"
              >
                <span className="max-w-[130px] truncate">{user.profile.displayName}</span>
                <span className="font-mono text-[11px] text-zinc-500">@{user.profile.handle}</span>
              </Link>
              <button
                type="button"
                onClick={() => void logout()}
                title="Sign out"
                className="rounded-md border border-[#202328] p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-md px-2.5 py-1 font-medium text-zinc-400 transition hover:text-zinc-100"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-md bg-emerald-500 px-3 py-1 font-medium text-zinc-950 transition hover:bg-emerald-400"
              >
                Sign up
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
